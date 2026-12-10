import { useState, useEffect, useRef } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { isSupportedPhoto } from '../utils/archiveEvents'
import { UPCOMING_ID, PAST_INDEX_ID, MAX_FILE_MB, fetchRaw, saveRaw, uploadImage } from '../utils/adminCloudinary'
import { useAdminAccessDenied } from '../utils/useAdminAccess'
import {
  emptyForm, emptyDetails, emptyLink, slugifyId, validateUpcomingForm, buildUpcomingEvent, carouselOrder,
} from '../utils/upcomingEvents'

let keyCounter = 0
const nextKey = () => `k${++keyCounter}`
const makeItem = (file) => ({ key: nextKey(), file, preview: URL.createObjectURL(file) })
const revoke = (item) => item && URL.revokeObjectURL(item.preview)

function Field({ label, hint, children }) {
  return (
    <label className="arch-field">
      <span>{label}{hint && <small> {hint}</small>}</span>
      {children}
    </label>
  )
}

/** One registration / donation button: label plus the three ways the site can open it. */
function LinkEditor({ value, onChange, busy }) {
  const set = (key) => (e) => onChange({ ...value, [key]: e.target.value })
  return (
    <div className="up-grid">
      <Field label="Button text"><input type="text" value={value.button_text} onChange={set('button_text')} disabled={busy} placeholder="Register Here" /></Field>
      <Field label="External URL" hint="(opens in a popup)"><input type="text" value={value.external_url} onChange={set('external_url')} disabled={busy} placeholder="https://www.zeffy.com/…" /></Field>
      <Field label="Internal path" hint="(optional)"><input type="text" value={value.internal_url} onChange={set('internal_url')} disabled={busy} placeholder="/donate" /></Field>
      <Field label="Embedded form" hint="(URL or <iframe>, optional)"><input type="text" value={value.embeded_form} onChange={set('embeded_form')} disabled={busy} /></Field>
    </div>
  )
}

/** Banner + extra images with previews. Files are only uploaded when the event is saved. */
function ImageSlots({ value, onChange, uploaded, busy, onReject }) {
  const latest = useRef(value)
  latest.current = value
  useEffect(() => () => [latest.current.banner, ...latest.current.images].forEach(revoke), [])

  function accept(fileList) {
    const picked = Array.from(fileList)
    const rejected = picked.filter((f) => !isSupportedPhoto(f.name))
    onReject(rejected.length
      ? `Skipped ${rejected.length} unsupported file(s) (${rejected.slice(0, 3).map((f) => f.name).join(', ')}). Use JPG, PNG, WebP, GIF or AVIF — iPhone HEIC photos must be converted first.`
      : '')
    return picked.filter((f) => isSupportedPhoto(f.name))
  }

  function pickBanner(fileList) {
    const [file] = accept(fileList)
    if (!file) return
    revoke(value.banner)
    onChange({ banner: makeItem(file) })
  }

  function addImages(fileList) {
    onChange({ images: [...value.images, ...accept(fileList).map(makeItem)] })
  }

  function removeImage(item) {
    revoke(item)
    onChange({ images: value.images.filter((i) => i.key !== item.key) })
  }

  return (
    <>
      <div className="arch-field">
        <span>Banner image <small>(max {MAX_FILE_MB} MB; JPG, PNG, WebP, GIF, AVIF)</small></span>
        <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.avif" disabled={busy}
          onChange={(e) => { pickBanner(e.target.files); e.target.value = '' }} />
        {value.banner && (
          <div className="arch-thumbs">
            <div className="arch-thumb">
              <img src={value.banner.preview} alt="Banner preview" />
              <span>{value.banner.file.name}{uploaded.has(value.banner.key) && <i className="fas fa-check arch-uploaded"></i>}</span>
              {!busy && !uploaded.has(value.banner.key) && (
                <button type="button" className="arch-thumb-remove" onClick={() => { revoke(value.banner); onChange({ banner: null }) }} title="Remove">×</button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="arch-field">
        <span>Other images <small>(flyers, schedule, menu… shown on the event page)</small></span>
        <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.avif" multiple disabled={busy}
          onChange={(e) => { addImages(e.target.files); e.target.value = '' }} />
        {value.images.length > 0 && (
          <div className="arch-thumbs">
            {value.images.map((item) => (
              <div key={item.key} className="arch-thumb">
                <img src={item.preview} alt={item.file.name} />
                <span>{item.file.name}{uploaded.has(item.key) && <i className="fas fa-check arch-uploaded"></i>}</span>
                {!busy && !uploaded.has(item.key) && (
                  <button type="button" className="arch-thumb-remove" onClick={() => removeImage(item)} title="Remove">×</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <label className="arch-hide">
        <input type="checkbox" checked={value.carousel} onChange={(e) => onChange({ carousel: e.target.checked })} disabled={busy} />
        Show these images in the home-page carousel
      </label>
    </>
  )
}

/** Fields shared by an event and each sub-event. */
function DetailsFields({ value, onChange, uploaded, busy, onReject }) {
  const set = (key) => (e) => onChange({ [key]: e.target.value })
  const setReg = (i, link) => onChange({ registrations: value.registrations.map((r, j) => (j === i ? link : r)) })

  return (
    <>
      <div className="up-grid">
        <Field label="Date *"><input type="date" value={value.date} onChange={set('date')} disabled={busy} /></Field>
        <Field label="Time"><input type="text" value={value.time} onChange={set('time')} disabled={busy} placeholder="5:00 PM onwards" /></Field>
        <Field label="Venue"><input type="text" value={value.venue} onChange={set('venue')} disabled={busy} /></Field>
        <Field label="Address"><input type="text" value={value.address} onChange={set('address')} disabled={busy} /></Field>
      </div>

      <Field label="Description" hint="(one paragraph per line)">
        <textarea rows={6} value={value.description} onChange={set('description')} disabled={busy} />
      </Field>
      <Field label="Video links" hint="(one per line: YouTube, Instagram, Facebook)">
        <textarea rows={3} value={value.video_urls} onChange={set('video_urls')} disabled={busy} />
      </Field>

      <h4 className="up-subtitle">Registration buttons</h4>
      {value.registrations.map((reg, i) => (
        <div key={i} className="up-card">
          <LinkEditor value={reg} onChange={(link) => setReg(i, link)} busy={busy} />
          <button type="button" className="admin-btn" disabled={busy}
            onClick={() => onChange({ registrations: value.registrations.filter((_, j) => j !== i) })}>
            <i className="fas fa-trash"></i> Remove button
          </button>
        </div>
      ))}
      <button type="button" className="admin-btn" disabled={busy}
        onClick={() => onChange({ registrations: [...value.registrations, emptyLink()] })}>
        <i className="fas fa-plus"></i> Add registration button
      </button>

      <h4 className="up-subtitle">Images</h4>
      <ImageSlots value={value} onChange={onChange} uploaded={uploaded} busy={busy} onReject={onReject} />
    </>
  )
}

function DonationFields({ value, onChange, busy }) {
  const setRow = (i, patch) => onChange({ table: value.table.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  return (
    <>
      <LinkEditor value={value} onChange={(link) => onChange(link)} busy={busy} />
      <h4 className="up-subtitle">Donation tiers</h4>
      {value.table.map((row, i) => (
        <div key={i} className="up-card">
          <div className="up-grid">
            <Field label="Category"><input type="text" value={row.category} onChange={(e) => setRow(i, { category: e.target.value })} disabled={busy} placeholder="Gold" /></Field>
            <Field label="Amount"><input type="text" value={row.amount} onChange={(e) => setRow(i, { amount: e.target.value })} disabled={busy} placeholder="$500" /></Field>
          </div>
          <Field label="Perks" hint="(one per line)">
            <textarea rows={4} value={row.perks} onChange={(e) => setRow(i, { perks: e.target.value })} disabled={busy} />
          </Field>
          <button type="button" className="admin-btn" disabled={busy} onClick={() => onChange({ table: value.table.filter((_, j) => j !== i) })}>
            <i className="fas fa-trash"></i> Remove tier
          </button>
        </div>
      ))}
      <button type="button" className="admin-btn" disabled={busy}
        onClick={() => onChange({ table: [...value.table, { category: '', amount: '', perks: '' }] })}>
        <i className="fas fa-plus"></i> Add tier
      </button>
    </>
  )
}

function collectUploads(form) {
  const eventOrder = Number(form.order) || 1
  const id = form.id.trim()
  const blocks = [
    { block: form, folderName: id, index: 0 },
    ...form.subEvents.map((s, i) => ({ block: s, folderName: `${id}/${s.id.trim()}`, index: i + 1 })),
  ]
  const tasks = []
  for (const { block, folderName, index } of blocks) {
    let position = 1
    if (block.banner) tasks.push({ item: block.banner, folderName, banner: true, carousel: block.carousel, order: carouselOrder(eventOrder, index, position++) })
    for (const item of block.images) tasks.push({ item, folderName, banner: false, carousel: block.carousel, order: carouselOrder(eventOrder, index, position++) })
  }
  return tasks
}

function UpcomingEventEditor() {
  const { user, credential } = useAuth()
  const navigate = useNavigate()
  const accessDenied = useAdminAccessDenied(user)

  const [form, setForm] = useState(() => emptyForm(1))
  const [idTouched, setIdTouched] = useState(false)
  const [takenIds, setTakenIds] = useState(null)
  const [uploaded, setUploaded] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [errors, setErrors] = useState([])
  const [donationOpen, setDonationOpen] = useState(false)

  const update = (patch) => setForm((f) => ({ ...f, ...patch }))
  const updateSub = (uid, patch) => setForm((f) => ({ ...f, subEvents: f.subEvents.map((s) => (s.uid === uid ? { ...s, ...patch } : s)) }))

  useEffect(() => {
    if (!user) return
    Promise.all([fetchRaw(UPCOMING_ID), fetchRaw(PAST_INDEX_ID)])
      .then(([master, index]) => {
        const events = master?.events || []
        setTakenIds([...events, ...(index?.events || [])].map((e) => e.id).filter(Boolean))
        const maxOrder = Math.max(0, ...events.map((e) => (typeof e.order === 'number' ? e.order : 0)))
        setForm((f) => ({ ...f, order: maxOrder + 1 }))
      })
      .catch((err) => setErrors([err.message]))
  }, [user])

  function onTitle(e) {
    const title = e.target.value
    update(idTouched ? { title } : { title, id: slugifyId(title) })
  }

  function onSubTitle(sub, title) {
    updateSub(sub.uid, sub.idTouched ? { title } : { title, id: slugifyId(title) })
  }

  async function submit() {
    const problems = validateUpcomingForm(form, { takenIds: takenIds || [] })
    const tasks = collectUploads(form)
    const tooBig = tasks.find((t) => t.item.file.size > MAX_FILE_MB * 1024 * 1024)
    if (tooBig) problems.push(`"${tooBig.item.file.name}" is larger than ${MAX_FILE_MB} MB.`)
    if (tasks.length > 0 && !credential && !import.meta.env.DEV) problems.push('Your sign-in has expired. Sign out and sign in again.')
    setErrors(problems)
    if (problems.length > 0) return

    setBusy(true)
    try {
      // Re-check against the latest saved data so two admins cannot create the same ID
      const [master, index] = await Promise.all([fetchRaw(UPCOMING_ID), fetchRaw(PAST_INDEX_ID)])
      const existing = [...(master?.events || []), ...(index?.events || [])].map((e) => (e.id || '').toLowerCase())
      if (existing.includes(form.id.trim().toLowerCase())) throw new Error(`An event with ID "${form.id.trim()}" already exists.`)

      const pending = tasks.filter((t) => !uploaded.has(t.item.key))
      for (const [i, task] of pending.entries()) {
        setProgress(`Uploading image ${i + 1} of ${pending.length}…`)
        await uploadImage({
          file: task.item.file, scope: 'upcoming', folderName: task.folderName,
          banner: task.banner, carousel: task.carousel, order: task.order, credential,
        })
        setUploaded((prev) => new Set(prev).add(task.item.key))
      }

      setProgress('Saving event…')
      const fresh = (await fetchRaw(UPCOMING_ID)) || { events: [] }
      await saveRaw(UPCOMING_ID, { ...fresh, events: [...(fresh.events || []), buildUpcomingEvent(form)] })

      navigate('/admin/archive-events', { state: { notice: `Added upcoming event "${form.title.trim()}". Publish the site to make it live.` } })
    } catch (err) {
      setErrors([err.message])
    } finally {
      setBusy(false)
      setProgress('')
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

  return (
    <div className="admin-page up-form">
      <div className="admin-header">
        <button className="admin-btn dash-back-btn" onClick={() => navigate('/admin/archive-events')} disabled={busy}><i className="fas fa-arrow-left"></i> Events</button>
        <h1><i className="fas fa-calendar-plus"></i> Add Upcoming Event</h1>
      </div>

      <section className="up-section">
        <h2>Basics</h2>
        <div className="up-grid">
          <Field label="Title *"><input type="text" value={form.title} onChange={onTitle} disabled={busy} placeholder="Dishari Poush Utsav 2027" /></Field>
          <Field label="Event ID *" hint="(letters, numbers, - and _; also the Cloudinary folder name)">
            <input type="text" value={form.id} onChange={(e) => { setIdTouched(true); update({ id: e.target.value }) }} disabled={busy} />
          </Field>
          <Field label="Display order" hint="(lower shows first)">
            <input type="number" min="1" value={form.order} onChange={(e) => update({ order: e.target.value })} disabled={busy} />
          </Field>
        </div>
        <DetailsFields value={form} onChange={update} uploaded={uploaded} busy={busy} onReject={(m) => setErrors(m ? [m] : [])} />
      </section>

      <section className="up-section">
        <h2>Donations</h2>
        <label className="arch-hide">
          <input type="checkbox" checked={donationOpen} onChange={(e) => setDonationOpen(e.target.checked)} disabled={busy} />
          This event has a donation button / sponsorship tiers
        </label>
        {donationOpen && <DonationFields value={form.donation} onChange={(patch) => update({ donation: { ...form.donation, ...patch } })} busy={busy} />}
      </section>

      <section className="up-section">
        <h2>Sub-events</h2>
        <p className="arch-hint">Workshops, shows or sessions that belong to this event. Each gets its own card on the event page.</p>
        {form.subEvents.map((sub, i) => (
          <div key={sub.uid} className="up-card">
            <h3>Sub-event {i + 1}</h3>
            <div className="up-grid">
              <Field label="Title *"><input type="text" value={sub.title} onChange={(e) => onSubTitle(sub, e.target.value)} disabled={busy} /></Field>
              <Field label="ID *" hint="(also its folder name)">
                <input type="text" value={sub.id} onChange={(e) => updateSub(sub.uid, { id: e.target.value, idTouched: true })} disabled={busy} />
              </Field>
            </div>
            <DetailsFields value={sub} onChange={(patch) => updateSub(sub.uid, patch)} uploaded={uploaded} busy={busy} onReject={(m) => setErrors(m ? [m] : [])} />
            <button type="button" className="admin-btn" disabled={busy}
              onClick={() => {
                [sub.banner, ...sub.images].forEach(revoke)
                setForm((f) => ({ ...f, subEvents: f.subEvents.filter((s) => s.uid !== sub.uid) }))
              }}>
              <i className="fas fa-trash"></i> Remove sub-event
            </button>
          </div>
        ))}
        <button type="button" className="admin-btn" disabled={busy}
          onClick={() => setForm((f) => ({ ...f, subEvents: [...f.subEvents, { uid: nextKey(), id: '', idTouched: false, title: '', ...emptyDetails(), date: '' }] }))}>
          <i className="fas fa-plus"></i> Add sub-event
        </button>
      </section>

      {progress && <div className="admin-status admin-status-info">{progress}</div>}
      {errors.length > 0 && (
        <div className="admin-status admin-status-error">
          {errors.length === 1 ? errors[0] : <ul>{errors.map((m, i) => <li key={i}>{m}</li>)}</ul>}
        </div>
      )}

      <div className="arch-actions">
        <button className="admin-btn admin-btn-save" onClick={submit} disabled={busy || takenIds === null}>
          <i className="fas fa-cloud-arrow-up"></i> {busy ? 'Saving…' : 'Save event'}
        </button>
        <span className="arch-hint">Saved to Cloudinary only — publish the site to make it live.</span>
      </div>
    </div>
  )
}

export default UpcomingEventEditor
