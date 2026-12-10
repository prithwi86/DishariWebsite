/**
 * Builds the initial past-events-index.json from the existing
 * "<N>_<Name>" folders under the Cloudinary past-events folder.
 *
 *   node scripts/seed-past-events-index.js            # dry run: prints the index
 *   node scripts/seed-past-events-index.js --upload   # uploads it to Cloudinary (overwrites)
 *
 * Fill in each event's "date" (YYYY-MM-DD) afterwards via the Admin JSON editor;
 * dated events sort newest first, undated ones follow in legacy <N> order.
 */
import { v2 as cloudinary } from 'cloudinary';
import dotenv from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.env.DISHARI_ENV_FILE) dotenv.config({ path: resolve(ROOT, process.env.DISHARI_ENV_FILE) });
dotenv.config({ path: resolve(ROOT, '.env.local') });
dotenv.config();

const pastEventsFolder = process.env.CLOUDINARY_PAST_EVENTS_FOLDER || 'Dishari/Past Events';
const indexPublicId = process.env.CLOUDINARY_PAST_EVENTS_INDEX_ID || 'past-events-index.json';
const upload = process.argv.includes('--upload');

if (process.env.CLOUDINARY_ALLOW_SELF_SIGNED_CERTS === 'true') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

const { folders } = await cloudinary.api.sub_folders(pastEventsFolder);

const events = folders
  .map((f) => {
    const sep = f.name.indexOf('_');
    const orderNo = sep === -1 ? NaN : parseInt(f.name.substring(0, sep), 10);
    const title = sep === -1 ? '' : f.name.substring(sep + 1).trim();
    if (isNaN(orderNo) || !title) {
      console.error(`Skipping folder "${f.name}" — does not match <OrderNo>_<EventName>`);
      return null;
    }
    return {
      id: f.name.replace(/\s+/g, '_'),
      title,
      orderNo,
      date: '',
      folder: f.path,
      hidden: false,
    };
  })
  .filter(Boolean)
  .sort((a, b) => a.orderNo - b.orderNo);

const content = `${JSON.stringify({ events }, null, 2)}\n`;

if (!upload) {
  console.log(content);
  console.error(`Dry run: ${events.length} event(s). Re-run with --upload to publish "${indexPublicId}" to Cloudinary.`);
} else {
  const result = await cloudinary.uploader.upload(
    `data:application/json;base64,${Buffer.from(content).toString('base64')}`,
    { public_id: indexPublicId, resource_type: 'raw', overwrite: true, invalidate: true },
  );
  console.log(`Uploaded ${indexPublicId} (version ${result.version}, ${events.length} event(s)).`);
}
