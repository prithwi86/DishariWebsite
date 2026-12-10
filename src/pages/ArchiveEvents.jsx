import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { PAST_EVENTS_FOLDER } from '../utils/cloudinary'
import {
  usDateToIso, isEnded, isValidEventId, buildArchiveEntry, isSupportedPhoto, pastEventFolderName,
} from '../utils/archiveEvents'
import { UPCOMING_ID, PAST_INDEX_ID, MAX_FILE_MB, fetchRaw, saveRaw, uploadImage } from '../utils/adminCloudinary'
import { useAdminAccessDenied } from '../utils/useAdminAccess'

const DEPLOY_URL = 'https://github.com/prithwi86/DishariWebsite/actions'

/**
 * Photo chooser with thumbnails and a banner selector.
 * `keepOption` shows a "Keep current banner" choice (value 'current'); otherwise one of the photos must be picked.
 */
function PhotoPicker({ files, setFiles, bannerChoice, setBannerChoice, keepOption, currentBanner, busy, onReject }) {
  const filesRef = useRef(files)
  filesRef.current = files
  useEffect(() => () => filesRef.current.forEach((f) => URL.revokeObjectURL(f.preview)), [])

  function addFiles(fileList) {
    const picked = Array.from(fileList)
    const rejected = picked.filter((f) => !isSupportedPhoto(f.name))
    onReject(rejected.length
      ? `Skipped ${rejected.length} unsupported file(s) (${rejected.slice(0, 3).map((f) => f.name).join(', ')}${rejected.length > 3 ? ', …' : ''}). Use JPG, PNG, WebP, GIF or AVIF — iPhone HEIC photos must be converted first.`
      : '')
    const added = picked.filter((f) => isSupportedPhoto(f.name)).map((file) => ({
      key: `${file.name}-${file.size}-${file.lastModified}`,
      file,
      preview: URL.createObjectURL(file),
      uploaded: false,
    }))
    setFiles((prev) => {
      const known = new Set(prev.map((f) => f.key))
      return [...prev, ...added.filter((f) => !known.has(f.key))]
    })
  }

  function removeFile(key) {
    setFiles((prev) => prev.filter((f) => f.key !== key))
    if (bannerChoice === key) setBannerChoice(keepOption ? 'current' : '')
  }

  return (
    <>
      <div className="arch-field">
        <span>Photos <small>(max {MAX_FILE_MB} MB each; JPG, PNG, WebP, GIF, AVIF)</small></span>
        <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.avif,image/jpeg,image/png,image/webp,image/gif,image/avif" multiple disabled={busy}
          onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
      </div>

      <div className="arch-field">
        <span>Banner</span>
        <div className="arch-thumbs">
          {keepOption && (
            <label className={`arch-thumb ${bannerChoice === 'current' ? 'arch-thumb-selected' : ''}`}>
              {currentBanner && <img src={currentBanner} alt="Current banner" />}
              <span><input type="radio" name="banner" checked={bannerChoice === 'current'} onChange={() => setBannerChoice('current')} disabled={busy} /> Keep current banner</span>
            </label>
          )}
          {files.map((f) => (
            <label key={f.key} className={`arch-thumb ${bannerChoice === f.key ? 'arch-thumb-selected' : ''}`}>
              <img src={f.preview} alt={f.file.name} />
              <span>
                <input type="radio" name="banner" checked={bannerChoice === f.key} onChange={() => setBannerChoice(f.key)} disabled={busy} /> Use as banner
                {f.uploaded && <i className="fas fa-check arch-uploaded" title="Uploaded"></i>}
              </span>
              {!busy && !f.uploaded && (
                <button type="button" className="arch-thumb-remove" onClick={(e) => { e.preventDefault(); removeFile(f.key) }} title="Remove">×</button>
              )}
            </label>
          ))}
        </div>
      </div>
    </>
  )
}

function ArchiveModal({ event, resolvedEvent, credential, onClose, onDone }) {
  const source = resolvedEvent || event
  const currentBanner = resolvedEvent?.banner || event.banner || ''

  const [title, setTitle] = useState(source.title || event.id)
  const [date, setDate] = useState(usDateToIso(source.details?.date))
  const [files, setFiles] = useState([])
  const [bannerChoice, setBannerChoice] = useState(currentBanner ? 'current' : '')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  async function submit() {
    setError('')
    if (!title.trim()) return setError('Title is required.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Pick the event date.')
    if (!isValidEventId(event.id)) return setError(`Event id "${event.id}" can only contain letters, numbers, "-" and "_".`)
    if (!bannerChoice) return setError('Choose a banner: keep the current one or pick one of the photos.')
    const tooBig = files.find((f) => f.file.size > MAX_FILE_MB * 1024 * 1024)
    if (tooBig) return setError(`"${tooBig.file.name}" is larger than ${MAX_FILE_MB} MB.`)
    if (!credential && !import.meta.env.DEV) return setError('Your sign-in has expired. Sign out and sign in again.')

    setBusy(true)
    try {
      // Always work from the latest saved copies so concurrent edits are not overwritten
      const index = await fetchRaw(PAST_INDEX_ID)
      if (!index) throw new Error('Past-events index not found.')
      const alreadyIndexed = (index.events || []).some((e) => e.id === event.id)

      if (!alreadyIndexed) {
        for (const [i, item] of files.entries()) {
          if (item.uploaded) continue
          setProgress(`Uploading photo ${i + 1} of ${files.length}…`)
          await uploadImage({ file: item.file, scope: 'past', folderName: event.id, banner: bannerChoice === item.key, credential })
          setFiles((prev) => prev.map((f) => (f.key === item.key ? { ...f, uploaded: true } : f)))
        }

        setProgress('Saving past-events index…')
        const entry = buildArchiveEntry({
          event: source,
          title: title.trim(),
          date,
          bannerUrl: bannerChoice === 'current' ? currentBanner : '',
        })
        await saveRaw(PAST_INDEX_ID, { ...index, events: [...(index.events || []), entry] })
      }

      setProgress('Removing from upcoming events…')
      const master = (await fetchRaw(UPCOMING_ID)) || { events: [] }
      await saveRaw(UPCOMING_ID, { ...master, events: (master.events || []).filter((e) => e.id !== event.id) })

      onDone(`Archived "${title.trim()}". Publish the site to make it live.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <div className="arch-modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="arch-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Archive “{event.title || event.id}”</h2>

        <label className="arch-field">
          <span>Title</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
        </label>
        <label className="arch-field">
          <span>Event date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} />
        </label>

        <PhotoPicker
          files={files} setFiles={setFiles} bannerChoice={bannerChoice} setBannerChoice={setBannerChoice}
          keepOption={!!currentBanner} currentBanner={currentBanner} busy={busy} onReject={setError}
        />

        <p className="arch-hint">
          Description, venue, date and sub-events are kept with the archived event. Donation tiers and registration links are dropped.
        </p>

        {progress && <div className="admin-status admin-status-info">{progress}</div>}
        {error && <div className="admin-status admin-status-error">{error}</div>}

        <div className="arch-modal-actions">
          <button className="admin-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="admin-btn admin-btn-save" onClick={submit} disabled={busy}>
            <i className="fas fa-box-archive"></i> {busy ? 'Archiving…' : 'Archive event'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Adds photos (and optionally a new banner) to an event that is already in the past-events index. */
function AddPhotosModal({ row, currentBanner, credential, onClose, onDone }) {
  const folderName = pastEventFolderName(row, PAST_EVENTS_FOLDER)
  const [files, setFiles] = useState([])
  const [bannerChoice, setBannerChoice] = useState('current')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState(folderName ? '' : `This event's photo folder (${row.folder}) is outside "${PAST_EVENTS_FOLDER}", so photos can't be added here.`)

  async function submit() {
    setError('')
    if (files.length === 0) return setError('Choose at least one photo.')
    const tooBig = files.find((f) => f.file.size > MAX_FILE_MB * 1024 * 1024)
    if (tooBig) return setError(`"${tooBig.file.name}" is larger than ${MAX_FILE_MB} MB.`)
    if (!credential && !import.meta.env.DEV) return setError('Your sign-in has expired. Sign out and sign in again.')

    setBusy(true)
    try {
      const pending = files.filter((f) => !f.uploaded)
      for (const [i, item] of pending.entries()) {
        setProgress(`Uploading photo ${i + 1} of ${pending.length}…`)
        await uploadImage({ file: item.file, scope: 'past', folderName, banner: bannerChoice === item.key, credential })
        setFiles((prev) => prev.map((f) => (f.key === item.key ? { ...f, uploaded: true } : f)))
      }

      if (bannerChoice !== 'current') {
        // An explicit banner_url would override the newly tagged banner photo
        setProgress('Updating banner…')
        const index = await fetchRaw(PAST_INDEX_ID)
        if (!index) throw new Error('Past-events index not found.')
        const events = (index.events || []).map((e) => {
          if (e.id !== row.id) return e
          const { banner_url: _removed, ...rest } = e
          return rest
        })
        await saveRaw(PAST_INDEX_ID, { ...index, events })
      }

      onDone(`Added ${files.length} photo(s) to "${row.title}". Publish the site to make them live.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <div className="arch-modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="arch-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Add photos to “{row.title}”</h2>

        <PhotoPicker
          files={files} setFiles={setFiles} bannerChoice={bannerChoice} setBannerChoice={setBannerChoice}
          keepOption currentBanner={currentBanner} busy={busy} onReject={setError}
        />

        {progress && <div className="admin-status admin-status-info">{progress}</div>}
        {error && <div className="admin-status admin-status-error">{error}</div>}

        <div className="arch-modal-actions">
          <button className="admin-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="admin-btn admin-btn-save" onClick={submit} disabled={busy || !folderName}>
            <i className="fas fa-cloud-arrow-up"></i> {busy ? 'Uploading…' : 'Upload photos'}
          </button>
        </div>
      </div>
    </div>
  )
}

function ArchiveEvents() {
  const { user, credential } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const accessDenied = useAdminAccessDenied(user)
  const [data, setData] = useState(null)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(location.state?.notice || '')
  const [target, setTarget] = useState(null)
  const [photoTarget, setPhotoTarget] = useState(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [master, resolved, index, pastResolved] = await Promise.all([
        fetchRaw(UPCOMING_ID),
        fetch('/data/upcoming-events.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { events: [] })),
        fetchRaw(PAST_INDEX_ID),
        fetch('/data/past-events.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { events: [] })).catch(() => ({ events: [] })),
      ])
      setData({
        master: master || { events: [] },
        resolved: resolved.events || [],
        index,
        pastBanners: Object.fromEntries((pastResolved.events || []).map((e) => [e.id, e.banner])),
      })
      setRows(index?.events || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { if (user) load() }, [user, load])

  const resolvedById = useMemo(
    () => Object.fromEntries((data?.resolved || []).map((e) => [e.id, e])),
    [data],
  )

  const dirty = data?.index && JSON.stringify(rows) !== JSON.stringify(data.index.events || [])

  function updateRow(id, patch) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  async function savePast() {
    setSaving(true)
    setError('')
    try {
      const fresh = await fetchRaw(PAST_INDEX_ID)
      const edits = Object.fromEntries(rows.map((r) => [r.id, r]))
      const events = (fresh.events || []).map((e) => (edits[e.id] ? { ...e, date: edits[e.id].date, hidden: !!edits[e.id].hidden } : e))
      await saveRaw(PAST_INDEX_ID, { ...fresh, events })
      setNotice('Past events saved. Publish the site to make the changes live.')
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  if (!user) return <Navigate to="/dashboard" replace />

  if (accessDenied) {
    return (
      <div className="admin-page">
        <div className="admin-login">
          <i className="fas fa-ban admin-login-icon" style={{ color: '#dc2626' }}></i>
          <h2>Access Denied</h2>
          <p>Your account ({user.email}) does not have access to this page.</p>
          <button className="admin-btn" onClick={() => navigate('/dashboard')}><i className="fas fa-arrow-left"></i> Dashboard</button>
        </div>
      </div>
    )
  }

  const upcoming = (data?.master.events || []).filter((e) => e.id)
  const indexMissing = data && !data.index

  return (
    <div className="admin-page">
      <div className="admin-header">
        <button className="admin-btn dash-back-btn" onClick={() => navigate('/dashboard')}><i className="fas fa-arrow-left"></i> Dashboard</button>
        <h1><i className="fas fa-box-archive"></i> Archive Events</h1>
      </div>

      {notice && (
        <div className="admin-status admin-status-success">
          {notice} <a href={DEPLOY_URL} target="_blank" rel="noreferrer">Open GitHub Actions →</a>
        </div>
      )}
      {error && <div className="admin-status admin-status-error">{error}</div>}
      {indexMissing && (
        <div className="admin-status admin-status-error">
          <strong>Past-events index ({PAST_INDEX_ID}) not found.</strong> Run <code>node scripts/seed-past-events-index.js --upload</code> once to create it from the existing past events, then reload.
        </div>
      )}
      {loading && <div className="admin-status admin-status-info">Loading…</div>}

      {data && (
        <>
          <div className="arch-section-head">
            <h2 className="arch-section-title">Upcoming events</h2>
            <button className="admin-btn admin-btn-save" onClick={() => navigate('/admin/upcoming-events/new')}>
              <i className="fas fa-plus"></i> Add upcoming event
            </button>
          </div>
          {upcoming.length === 0 && <p className="arch-empty">No upcoming events.</p>}
          <div className="arch-list">
            {upcoming.map((ev) => {
              const resolved = resolvedById[ev.id]
              const dateText = resolved?.details?.date || ev.details?.date || ''
              const ended = isEnded(usDateToIso(dateText))
              return (
                <div key={ev.id} className="arch-row">
                  <div className="arch-row-main">
                    <strong>{resolved?.title || ev.title || ev.id}</strong>
                    <span>{dateText || 'No date'}{resolved?.details?.venue ? ` · ${resolved.details.venue}` : ''}</span>
                  </div>
                  {ended && <span className="arch-badge">Ready to archive</span>}
                  <button className="admin-btn" disabled={indexMissing} onClick={() => { setNotice(''); setTarget(ev) }}>
                    <i className="fas fa-box-archive"></i> Archive
                  </button>
                </div>
              )
            })}
          </div>

          {data.index && (
            <>
              <h2 className="arch-section-title">Past events</h2>
              <div className="arch-list">
                {rows.map((row) => (
                  <div key={row.id} className="arch-row">
                    <div className="arch-row-main">
                      <strong>{row.title}</strong>
                      <span>{row.id}</span>
                    </div>
                    <input type="date" value={row.date || ''} onChange={(e) => updateRow(row.id, { date: e.target.value })} />
                    <label className="arch-hide">
                      <input type="checkbox" checked={!!row.hidden} onChange={(e) => updateRow(row.id, { hidden: e.target.checked })} /> Hidden
                    </label>
                    <button className="admin-btn" onClick={() => { setNotice(''); setPhotoTarget(row) }}>
                      <i className="fas fa-images"></i> Add photos
                    </button>
                  </div>
                ))}
              </div>
              <div className="arch-actions">
                <button className="admin-btn admin-btn-save" onClick={savePast} disabled={!dirty || saving}>
                  <i className="fas fa-cloud-arrow-up"></i> {saving ? 'Saving…' : 'Save changes'}
                </button>
                <span className="arch-hint">Events are shown newest date first; undated events come last.</span>
              </div>
            </>
          )}
        </>
      )}

      {target && (
        <ArchiveModal
          event={target}
          resolvedEvent={resolvedById[target.id]}
          credential={credential}
          onClose={() => setTarget(null)}
          onDone={(msg) => { setTarget(null); setNotice(msg); load() }}
        />
      )}

      {photoTarget && (
        <AddPhotosModal
          row={photoTarget}
          currentBanner={photoTarget.banner_url || data?.pastBanners?.[photoTarget.id] || ''}
          credential={credential}
          onClose={() => setPhotoTarget(null)}
          onDone={(msg) => { setPhotoTarget(null); setNotice(msg); load() }}
        />
      )}
    </div>
  )
}

export default ArchiveEvents
