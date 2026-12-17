<?php
// Kiosk waiver lookup. Checks the caller's ORK session, then searches the Polaris Jotform waivers here on the
// server, so the Jotform key and other people's waiver data never reach the browser.
require __DIR__ . '/waiver_match.php';
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const WAIVER_FORM_ID = '223244404626147';
const PAGE = 1000;
const ADMIN_EMAIL = 'admin@casia-polaris.com';

$config = casia_config();
if (empty($config['jotform_key'])) reply(500, ['error' => 'Server not set up: jotform_key is missing from casia-config.php.']);

[$in, $userId] = casia_require_officer();

// The key for the name hashes in the cache (waiver_match.php). Taken from the Jotform key, which is already secret and
// outside the database, so there is no new setting. A new Jotform key changes it, and the cache's stored fingerprint
// then no longer matches, so the cache is read again in full.
$hashKey = hash('sha256', 'casia-waiver-names|' . $config['jotform_key']);
$keyPrint = substr(hash_hmac('sha256', 'fingerprint', $hashKey), 0, 8);

// One page of submissions, newest first: [rows, how many Jotform sent].
function jotform_page($key, $offset, $hashKey) {
  // Key in a header, not the URL, so it stays out of request logs along the way.
  $jf = get_json('https://api.jotform.com/form/' . WAIVER_FORM_ID . '/submissions?' .
    http_build_query(['offset' => $offset, 'limit' => PAGE, 'orderby' => 'created_at']), [CURLOPT_HTTPHEADER => ['APIKEY: ' . $key]]);
  if (($jf['responseCode'] ?? 0) !== 200) reply(502, ['error' => 'Jotform: ' . ($jf['message'] ?? 'no reply')]);
  $content = $jf['content'] ?? [];
  return [casia_waiver_rows($content, $hashKey), count($content)];
}

// Every submission, about 4 calls.
function jotform_all($key, $hashKey) {
  $rows = [];
  for ($offset = 0; $offset < 20 * PAGE; $offset += PAGE) { // the cap only stops a runaway loop
    [$page, $sent] = jotform_page($key, $offset, $hashKey);
    $rows += $page;
    if ($sent < PAGE) break;
  }
  return $rows;
}

// Jotform's API has no documented name search, so all submissions are read once a day (about 4 calls) and kept here.
// A miss re-reads the newest page, which catches a waiver signed since, such as the one the kiosk just showed.
// Row 2 holds hashed names. Row 1 was the old cache of readable names, so it is deleted.
$db = casia_db();
$db->exec('DELETE FROM casia_waiver_cache WHERE id = 1');
$save = fn($day, $rows) => casia_db(true)->prepare('REPLACE INTO casia_waiver_cache (id, loaded_on, data) VALUES (2, ?, ?)')
  ->execute([$day, json_encode(['key' => $keyPrint, 'rows' => array_values($rows)])]);
$today = date('Y-m-d');
$cache = $db->query('SELECT loaded_on, data FROM casia_waiver_cache WHERE id = 2')->fetch();
$stored = $cache ? (json_decode($cache['data'], true) ?: []) : [];

$dirty = false;
$fresh = $cache && $cache['loaded_on'] === $today && ($stored['key'] ?? '') === $keyPrint;

// Offline mode's download: {players: [{mundaneId, persona, given, surname}]} → {found: {mundaneId: 'ok' | 'unconfirmed'}}.
// No alert email here: a persona-only match is checked again, with the email, when the device uploads.
if (is_array($in['players'] ?? null)) {
  if (count($in['players']) > 50000) reply(400, ['error' => 'Too many players.']);
  if ($fresh) {
    [$new] = jotform_page($config['jotform_key'], 0, $hashKey); // waivers signed since this morning
    $rows = $new + array_column($stored['rows'] ?? [], null, 'id');
  } else {
    $rows = jotform_all($config['jotform_key'], $hashKey);
  }
  $save($today, $rows);
  reply(200, ['found' => (object)casia_find_waivers($rows, $in['players'], $hashKey)]);
}

if ($fresh) {
  $rows = array_column($stored['rows'] ?? [], null, 'id');
  $found = casia_find_waiver($rows, $in, $hashKey);
  if (!$found) {
    [$new] = jotform_page($config['jotform_key'], 0, $hashKey);
    $found = casia_find_waiver($new, $in, $hashKey);
    $rows = $new + $rows;
    $dirty = true;
  }
} else {
  $rows = jotform_all($config['jotform_key'], $hashKey);
  $found = casia_find_waiver($rows, $in, $hashKey);
  $dirty = true;
}

if ($dirty) $save($today, $rows);

// A persona-only match may be someone else's waiver, so the kiosk leaves the ORK flag alone and the admin is told,
// once per player and waiver. A failed email is only logged: the player's sign-in still goes through.
if ($found && !empty($found['personaOnly'])) {
  $mundaneId = (int)($in['mundaneId'] ?? 0);
  $first = casia_db()->prepare('INSERT IGNORE INTO casia_waiver_alert (mundane_id, submission_id, sent_at) VALUES (?, ?, ?)');
  $first->execute([$mundaneId, $found['id'], date('Y-m-d H:i:s')]);
  if ($first->rowCount() === 1) {
    [$subject, $body] = casia_waiver_alert_mail(str_starts_with($_SERVER['HTTP_HOST'] ?? '', 'test.') ? 'test site' : 'live site', $in,
      $mundaneId, $userId, date('Y-m-d H:i:s T'));
    $sent = mail(ADMIN_EMAIL, mb_encode_mimeheader($subject, 'UTF-8'), $body,
      ['From' => 'CASIA <' . ADMIN_EMAIL . '>', 'Content-Type' => 'text/plain; charset=UTF-8']);
    if (!$sent) {
      error_log('CASIA: waiver alert email failed for mundane ' . $mundaneId);
      casia_db()->prepare('DELETE FROM casia_waiver_alert WHERE mundane_id = ? AND submission_id = ?')->execute([$mundaneId, $found['id']]); // try again next time
    }
  }
}
reply(200, ['found' => $found !== null, 'id' => $found['id'] ?? null, 'personaOnly' => !empty($found['personaOnly'])]);
