import { CLOUD_NAME } from './cloudinary'

const SAVE_URL = import.meta.env.DEV ? '/api/cloudinary/upload' : '/api/cloudinary-upload.php'
const SIGN_URL = import.meta.env.DEV ? '/api/cloudinary/sign' : '/api/cloudinary-sign.php'

export const UPCOMING_ID = import.meta.env.VITE_UPCOMING_EVENTS_ID || 'upcoming-events.json'
export const PAST_INDEX_ID = import.meta.env.VITE_PAST_EVENTS_INDEX_ID || 'past-events-index.json'
export const MAX_FILE_MB = 10

/** Fetch a raw JSON file from Cloudinary; null when it does not exist. */
export async function fetchRaw(id) {
  const res = await fetch(`https://res.cloudinary.com/${CLOUD_NAME}/raw/upload/${encodeURIComponent(id)}?_=${Date.now()}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Failed to load ${id} (HTTP ${res.status})`)
  return res.json()
}

export async function saveRaw(id, data) {
  const res = await fetch(SAVE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publicId: id, content: JSON.stringify(data, null, 2) }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || `Failed to save ${id}`)
}

/**
 * Upload one photo straight to Cloudinary using a server-signed request.
 *   scope 'past'     -> <past events folder>/<folderName>; banner => tagged "banner"
 *   scope 'upcoming' -> <upcoming folder>/<folderName> ("<id>" or "<id>/<subId>");
 *                       banner => named "Banner_…" (how the sync finds it);
 *                       carousel + order => tagged for the home-page carousel
 */
export async function uploadImage({ file, scope = 'past', folderName, banner = false, carousel = false, order, credential }) {
  const signRes = await fetch(SIGN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: credential, scope, folderName, banner, carousel, order }),
  })
  const signed = await signRes.json().catch(() => ({}))
  if (!signRes.ok) throw new Error(signed.error || 'Could not get upload signature')

  const form = new FormData()
  form.append('file', file)
  form.append('api_key', signed.apiKey)
  form.append('signature', signed.signature)
  Object.entries(signed.params).forEach(([key, value]) => form.append(key, value))

  const res = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`, { method: 'POST', body: form })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error?.message || 'Upload failed')
}
