import { isValidEventId } from './archiveEvents'

/** Pure helpers for the "Add upcoming event" form: form state <-> upcoming-events.json shape. */

export function slugifyId(title) {
  return (title || '').split(/[^A-Za-z0-9]+/).filter(Boolean).join('_').slice(0, 100)
}

/** "2026-10-10" -> "10/10/2026" (the format the site's JSON uses); '' when invalid. */
export function isoToUsDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '')
  return m ? `${m[2]}/${m[3]}/${m[1]}` : ''
}

export const lines = (text) => (text || '').split('\n').map((s) => s.trim()).filter(Boolean)

export const emptyLink = () => ({ button_text: '', external_url: '', internal_url: '', embeded_form: '' })

const linkHasAny = (l) => Object.values(l).some((v) => v.trim() !== '')
const trimLink = (l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.trim()]))

/** Fields shared by an event and its sub-events. */
export const emptyDetails = () => ({
  date: '', time: '', venue: '', address: '', description: '', video_urls: '', registrations: [],
  banner: null, images: [], carousel: true,
})

export const emptyDonation = () => ({
  button_text: '', external_url: '', internal_url: '', embeded_form: '', table: [],
})

export const emptyForm = (order = 1) => ({
  title: '', id: '', order, ...emptyDetails(), donation: emptyDonation(), subEvents: [],
})

function buildDetails(f, donation) {
  const details = {
    description: lines(f.description),
    date: isoToUsDate(f.date),
    time: f.time.trim(),
    venue: f.venue.trim(),
    address: f.address.trim(),
    img_urls: [],
    video_urls: lines(f.video_urls),
  }
  if (donation) details.donation = donation
  details.registrations = f.registrations.filter(linkHasAny).map(trimLink)
  return details
}

function buildDonation(d) {
  const rows = d.table
    .filter((r) => r.category.trim() || r.amount.trim() || lines(r.perks).length)
    .map((r, i) => ({ order: i + 1, category: r.category.trim(), amount: r.amount.trim(), perks: lines(r.perks) }))
  const link = trimLink({ button_text: d.button_text, external_url: d.external_url, internal_url: d.internal_url, embeded_form: d.embeded_form })
  if (!linkHasAny(link) && rows.length === 0) return null
  return { ...link, donation_table: rows }
}

/** Banner and img_urls stay empty: the sync fills them from the event's Cloudinary folder. */
export function buildUpcomingEvent(form) {
  const event = {
    id: form.id.trim(),
    order: Number(form.order) || 1,
    title: form.title.trim(),
    banner: '',
    details: buildDetails(form, buildDonation(form.donation)),
  }
  if (form.subEvents.length > 0) {
    event.sub_events = form.subEvents.map((s, i) => ({
      id: s.id.trim(),
      order: i + 1,
      title: s.title.trim(),
      banner: '',
      details: buildDetails(s, null),
    }))
  }
  return event
}

const isHttp = (v) => /^https?:\/\/\S+$/i.test(v)

function linkErrors(link, label) {
  const l = trimLink(link)
  const errors = []
  if (!linkHasAny(l)) return errors
  if (!l.external_url && !l.internal_url && !l.embeded_form) errors.push(`${label}: add a link (external URL, internal path or embedded form).`)
  if (l.external_url && !isHttp(l.external_url)) errors.push(`${label}: external URL must start with http:// or https://.`)
  if (l.internal_url && !l.internal_url.startsWith('/') && !isHttp(l.internal_url)) errors.push(`${label}: internal URL must start with "/" or http(s)://.`)
  if (l.embeded_form && !isHttp(l.embeded_form) && !/<iframe/i.test(l.embeded_form)) errors.push(`${label}: embedded form must be a URL or an <iframe> snippet.`)
  return errors
}

function detailsErrors(f, label, { requireDate }) {
  const errors = []
  if (requireDate && !isoToUsDate(f.date)) errors.push(`${label}: pick the date.`)
  if (!requireDate && f.date && !isoToUsDate(f.date)) errors.push(`${label}: date is invalid.`)
  lines(f.video_urls).filter((u) => !isHttp(u)).forEach((u) => errors.push(`${label}: video link "${u}" must start with http:// or https://.`))
  f.registrations.forEach((r, i) => errors.push(...linkErrors(r, `${label} registration ${i + 1}`)))
  return errors
}

/** Returns a list of human-readable problems (empty when the form is valid). */
export function validateUpcomingForm(form, { takenIds = [] } = {}) {
  const errors = []
  const taken = new Set(takenIds.map((id) => id.toLowerCase()))
  const id = form.id.trim()

  if (!form.title.trim()) errors.push('Title is required.')
  if (!isValidEventId(id)) errors.push('Event ID is required and can only contain letters, numbers, "-" and "_".')
  else if (taken.has(id.toLowerCase())) errors.push(`An event with ID "${id}" already exists (upcoming or past). Choose another ID.`)
  if (!(Number(form.order) >= 1)) errors.push('Display order must be a number, 1 or higher.')
  errors.push(...detailsErrors(form, 'Event', { requireDate: true }))

  const d = form.donation
  errors.push(...linkErrors({ button_text: d.button_text, external_url: d.external_url, internal_url: d.internal_url, embeded_form: d.embeded_form }, 'Donation button'))
  d.table.forEach((r, i) => {
    const used = r.category.trim() || r.amount.trim() || r.perks.trim()
    if (used && (!r.category.trim() || !r.amount.trim())) errors.push(`Donation tier ${i + 1}: category and amount are required.`)
  })

  const subIds = new Set()
  form.subEvents.forEach((s, i) => {
    const label = `Sub-event ${i + 1}`
    const sid = s.id.trim()
    if (!s.title.trim()) errors.push(`${label}: title is required.`)
    if (!isValidEventId(sid)) errors.push(`${label}: ID is required and can only contain letters, numbers, "-" and "_".`)
    else if (subIds.has(sid.toLowerCase())) errors.push(`${label}: ID "${sid}" is used twice.`)
    subIds.add(sid.toLowerCase())
    errors.push(...detailsErrors(s, label, { requireDate: false }))
  })

  return errors
}

/** Home-carousel sort key: groups an event's images together; blockIndex 0 = event, 1.. = sub-events. */
export function carouselOrder(eventOrder, blockIndex, position) {
  return (Number(eventOrder) || 1) * 1000 + blockIndex * 100 + position
}
