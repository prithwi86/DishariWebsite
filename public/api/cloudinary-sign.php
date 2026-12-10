<?php
/**
 * Cloudinary Upload Signature
 *
 * Lets the Admin "Archive Events" page upload event photos straight from the
 * browser to Cloudinary without exposing the API secret. The caller must send a
 * valid Google ID token for an allow-listed admin; the folder and params that
 * get signed are fixed here, so the signature cannot be used for anything else.
 *
 * Environment variables (set via .htaccess / hPanel):
 *   CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
 *   GOOGLE_CLIENT_ID                 (optional – enforces the token audience)
 *   ALLOWED_DOMAIN                   (optional – defaults to dishariboston.org)
 *   CLOUDINARY_PAST_EVENTS_FOLDER    (optional – defaults to "Dishari/Past Events")
 *
 * Request:  POST { idToken, folderName, banner: bool }
 *           folderName is the event's sub-folder under the past-events folder
 *           (e.g. "Agomoni2026" or "1_Picnic 2026").
 * Response: { cloudName, apiKey, signature, params: { ... } }
 */

header('Content-Type: application/json');

$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$allowed = ['https://app.dishariboston.org', 'https://dishariboston.org', 'http://localhost:5173'];
if (in_array($origin, $allowed, true)) {
    header("Access-Control-Allow-Origin: $origin");
}
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function fail($code, $message) {
    http_response_code($code);
    echo json_encode(['error' => $message]);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    fail(405, 'Method not allowed');
}

$cloudName = getenv('CLOUDINARY_CLOUD_NAME');
$apiKey    = getenv('CLOUDINARY_API_KEY');
$apiSecret = getenv('CLOUDINARY_API_SECRET');
if (!$cloudName || !$apiKey || !$apiSecret) {
    fail(500, 'Cloudinary credentials not configured on server');
}

$input = json_decode(file_get_contents('php://input'), true);
$idToken = $input['idToken'] ?? '';
$folderName = $input['folderName'] ?? '';
$banner  = !empty($input['banner']);

// ── Verify the caller is an allow-listed admin ─────────────────
if (!$idToken) {
    fail(401, 'Missing sign-in token. Please sign in again.');
}

$ch = curl_init('https://oauth2.googleapis.com/tokeninfo?id_token=' . urlencode($idToken));
curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10]);
$tokenResponse = curl_exec($ch);
$tokenStatus = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

$claims = json_decode((string)$tokenResponse, true);
if ($tokenStatus !== 200 || !is_array($claims)) {
    fail(401, 'Sign-in expired or invalid. Please sign in again.');
}

$domain = getenv('ALLOWED_DOMAIN') ?: 'dishariboston.org';
$clientId = getenv('GOOGLE_CLIENT_ID');
$emailVerified = ($claims['email_verified'] ?? '') === 'true' || ($claims['email_verified'] ?? false) === true;
if (!$emailVerified || ($claims['hd'] ?? '') !== $domain || ($clientId && ($claims['aud'] ?? '') !== $clientId)) {
    fail(403, 'Account not allowed');
}

$adminFile = __DIR__ . '/../data/web-admin.json';
if (is_readable($adminFile)) {
    $admins = json_decode(file_get_contents($adminFile), true);
    $emails = array_map('strtolower', $admins['emails'] ?? []);
    if ($emails && !in_array(strtolower($claims['email'] ?? ''), $emails, true)) {
        fail(403, 'Account not allowed');
    }
}

// ── Validate input ─────────────────────────────────────────────
if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9 _\-]{0,99}$/', $folderName)) {
    fail(400, 'Invalid folderName');
}

// ── Sign a fixed set of upload params ──────────────────────────
$baseFolder = getenv('CLOUDINARY_PAST_EVENTS_FOLDER') ?: 'Dishari/Past Events';
$params = [
    'asset_folder'    => "$baseFolder/$folderName",
    'timestamp'       => (string)time(),
    'unique_filename' => 'true',
    'use_filename'    => 'true',
];
if ($banner) {
    $params['tags'] = 'banner';
}

ksort($params);
$pairs = [];
foreach ($params as $key => $value) {
    $pairs[] = "$key=$value";
}
$signature = sha1(implode('&', $pairs) . $apiSecret);

echo json_encode([
    'cloudName' => $cloudName,
    'apiKey'    => $apiKey,
    'signature' => $signature,
    'params'    => $params,
]);
