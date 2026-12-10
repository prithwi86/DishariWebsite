/**
 * Copies the event-related Cloudinary content from the Dishari account into a
 * separate (personal/test) Cloudinary account, so the Archive Events flow can be
 * tested without touching production data.
 *
 *   node scripts/copy-cloudinary-test-account.js           # dry run: lists what would be copied
 *   node scripts/copy-cloudinary-test-account.js --copy    # performs the copy
 *   ... --copy --overwrite-json                            # also replaces JSON files that already exist in the target
 *
 * Source: credentials from .env.local (the Dishari account) — only ever read.
 * Target: credentials from .env.personal.local (CLOUDINARY_CLOUD_NAME / _API_KEY / _API_SECRET).
 *
 * Copies: the JSON files listed in public/data/admin-files.json (+ web-admin.json),
 * and every asset folder under "Dishari" (recursively, same public_ids, asset folders
 * and tags; the Cloudinary "samples" demo folder is skipped). Images are uploaded to
 * the target by URL, so nothing is downloaded locally. Re-running skips what already exists.
 */
import { v2 as cloudinary } from 'cloudinary'
import dotenv from 'dotenv'
import { existsSync, readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const doCopy = process.argv.includes('--copy')
const overwriteJson = process.argv.includes('--overwrite-json')
const ROOT_FOLDER = 'Dishari'
const CONCURRENCY = 4

function readEnvFile(name) {
  const path = resolve(ROOT, name)
  if (!existsSync(path)) {
    console.error(`Missing ${name}. Create it with CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.`)
    process.exit(1)
  }
  return dotenv.parse(readFileSync(path))
}

function credentials(env, name) {
  const { CLOUDINARY_CLOUD_NAME: cloud_name, CLOUDINARY_API_KEY: api_key, CLOUDINARY_API_SECRET: api_secret } = env
  if (!cloud_name || !api_key || !api_secret) {
    console.error(`${name} must define CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.`)
    process.exit(1)
  }
  return { cloud_name, api_key, api_secret, secure: true }
}

const sourceEnv = readEnvFile('.env.local')
const targetEnv = readEnvFile('.env.personal.local')
const src = credentials(sourceEnv, '.env.local')
const dst = credentials(targetEnv, '.env.personal.local')

if (src.cloud_name === dst.cloud_name) {
  console.error('Source and target are the same Cloudinary account. Refusing to continue.')
  process.exit(1)
}

if (sourceEnv.CLOUDINARY_ALLOW_SELF_SIGNED_CERTS === 'true' || targetEnv.CLOUDINARY_ALLOW_SELF_SIGNED_CERTS === 'true') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
}

console.log(`Source: ${src.cloud_name} (read-only)  ->  Target: ${dst.cloud_name}  [${doCopy ? 'COPY' : 'dry run'}]\n`)

async function listFolders(root) {
  const all = [root]
  const { folders } = await cloudinary.api.sub_folders(root, src)
  for (const f of folders) all.push(...(await listFolders(f.path)))
  return all
}

async function listAssets(folder) {
  const found = []
  let cursor
  do {
    const res = await cloudinary.search
      .expression(`asset_folder="${folder}"`)
      .with_field('tags')
      .max_results(500)
      .next_cursor(cursor || undefined)
      .execute(src)
    found.push(...(res.resources || []))
    cursor = res.next_cursor
  } while (cursor)
  return found
}

async function pool(items, worker) {
  let next = 0
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < items.length) await worker(items[next++])
  }))
}

// 1. JSON files
const adminFiles = JSON.parse(readFileSync(resolve(ROOT, 'public/data/admin-files.json'), 'utf-8')).files.map((f) => f.id)
const jsonIds = [...new Set([...adminFiles, 'web-admin.json', 'past-events-index.json'])]

console.log('JSON files:')
const jsonToCopy = []
for (const id of jsonIds) {
  const res = await fetch(`https://res.cloudinary.com/${src.cloud_name}/raw/upload/${encodeURIComponent(id)}`)
  if (!res.ok) {
    console.log(`  - ${id}: not in source (HTTP ${res.status}), skipped`)
    continue
  }
  // Existing target files may hold test edits, so they are kept unless --overwrite-json is given
  if (!overwriteJson) {
    const existing = await fetch(`https://res.cloudinary.com/${dst.cloud_name}/raw/upload/${encodeURIComponent(id)}`)
    if (existing.ok) {
      console.log(`  - ${id}: already in target, kept`)
      continue
    }
  }
  console.log(`  - ${id}`)
  jsonToCopy.push({ id, text: await res.text() })
}

// 2. Assets (the root folder itself only holds the JSON files, which are copied above)
const folders = (await listFolders(ROOT_FOLDER)).filter((f) => f !== ROOT_FOLDER)
const assets = []
for (const folder of folders) {
  const found = await listAssets(folder)
  if (found.length > 0) console.log(`Folder "${folder}": ${found.length} asset(s)`)
  assets.push(...found)
}
console.log(`\nTotal: ${jsonToCopy.length} JSON file(s), ${assets.length} asset(s).`)

if (!doCopy) {
  console.log('Dry run only. Re-run with --copy to upload to the target account.')
  process.exit(0)
}

// Copy
for (const { id, text } of jsonToCopy) {
  await cloudinary.uploader.upload(`data:application/json;base64,${Buffer.from(text).toString('base64')}`, {
    ...dst, public_id: id, resource_type: 'raw', overwrite: true, invalidate: true,
  })
  console.log(`Copied ${id}`)
}

let done = 0
let failed = 0
await pool(assets, async (asset) => {
  try {
    await cloudinary.uploader.upload(asset.secure_url, {
      ...dst,
      public_id: asset.public_id,
      asset_folder: asset.asset_folder,
      resource_type: asset.resource_type,
      type: asset.type,
      tags: asset.tags,
      overwrite: false,
    })
  } catch (err) {
    failed++
    console.error(`  Failed ${asset.public_id}: ${err.message || err.error?.message}`)
  }
  done++
  if (done % 10 === 0 || done === assets.length) console.log(`  ${done}/${assets.length} assets processed`)
})

// Verify the folder structure landed in the target
let mismatch = 0
for (const folder of folders) {
  const expected = (await listAssets(folder)).length
  if (expected === 0) continue
  const res = await cloudinary.search.expression(`asset_folder="${folder}"`).max_results(500).execute(dst)
  const actual = (res.resources || []).length
  if (actual !== expected) mismatch++
  console.log(`  ${actual === expected ? 'OK ' : 'DIFF'} ${folder}: source ${expected}, target ${actual}`)
}

console.log(`\nDone. ${failed} upload failure(s), ${mismatch} folder mismatch(es).`)
if (failed || mismatch) process.exitCode = 1
