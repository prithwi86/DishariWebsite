/** Pure helpers for archiving upcoming events into the past-events index. */

/** "10/10/2026" (MM/DD/YYYY) -> "2026-10-10"; returns '' when it can't be parsed. */
export function usDateToIso(value) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((value || '').trim())
  if (!m) return ''
  const [, month, day, year] = m
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
}

/** True when an ISO date (YYYY-MM-DD) is before today. */
export function isEnded(isoDate, today = new Date()) {
  if (!isoDate) return false
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return isoDate < todayIso
}

/** Event ids become Cloudinary folder names, so keep them folder-safe. */
export function isValidEventId(id) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(id || '')
}

export const SUPPORTED_PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']

/** The site only shows these formats (e.g. HEIC from iPhones is ignored), so reject others up front. */
export function isSupportedPhoto(filename) {
  const ext = (filename || '').split('.').pop().toLowerCase()
  return SUPPORTED_PHOTO_EXTENSIONS.includes(ext)
}

/**
 * The sub-folder (under the past-events folder) that holds an index entry's photos.
 * Entries without an explicit `folder` use <base>/<id>. Returns null for folders outside the base.
 */
export function pastEventFolderName(entry, baseFolder) {
  if (!entry.folder) return entry.id
  const prefix = `${baseFolder}/`
  if (!entry.folder.startsWith(prefix)) return null
  const name = entry.folder.slice(prefix.length)
  return name && !name.includes('/') ? name : null
}

/** Drop details that only matter before the event (donation tiers, registrations, promo gallery). */
function stripDetails(details = {}) {
  const { donation, registrations, img_urls, ...rest } = details
  return rest
}

/**
 * Build the past-events-index entry for an event being archived.
 * Photos live in the default folder (<past events folder>/<id>), so `folder` is omitted.
 */
export function buildArchiveEntry({ event, title, date, bannerUrl, now = new Date() }) {
  const entry = {
    id: event.id,
    title,
    date,
    hidden: false,
    archivedAt: now.toISOString(),
  }
  if (bannerUrl) entry.banner_url = bannerUrl
  if (event.details) entry.details = stripDetails(event.details)
  if (Array.isArray(event.sub_events) && event.sub_events.length > 0) {
    entry.sub_events = event.sub_events.map((sub) => ({ ...sub, details: stripDetails(sub.details) }))
  }
  return entry
}
