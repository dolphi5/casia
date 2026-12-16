<?php
// Kiosk waiver lookup. Checks the caller's ORK session, then searches the Polaris Jotform waivers here on the
// server, so the Jotform key and other people's waiver data never reach the browser.
require __DIR__ . '/waiver_match.php';
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const WAIVER_FORM_ID = '223244404626147';
const PAGE = 1000;

$config = casia_config();
if (empty($config['jotform_key'])) reply(500, ['error' => 'Server not set up: jotform_key is missing from casia-config.php.']);

[$in] = casia_require_officer();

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
if ($cache && $cache['loaded_on'] === $today && ($stored['key'] ?? '') === $keyPrint) {
  $rows = array_column($stored['rows'] ?? [], null, 'id');
  $found = casia_find_waiver($rows, $in, $hashKey);
  if (!$found) {
    [$new] = jotform_page($config['jotform_key'], 0, $hashKey);
    $found = casia_find_waiver($new, $in, $hashKey);
    $rows = $new + $rows;
    $dirty = true;
  }
} else {
  $rows = [];
  for ($offset = 0; $offset < 20 * PAGE; $offset += PAGE) { // the cap only stops a runaway loop
    [$page, $sent] = jotform_page($config['jotform_key'], $offset, $hashKey);
    $rows += $page;
    if ($sent < PAGE) break;
  }
  $found = casia_find_waiver($rows, $in, $hashKey);
  $dirty = true;
}

if ($dirty) $save($today, $rows);
reply(200, ['found' => $found !== null, 'id' => $found['id'] ?? null, 'personaOnly' => !empty($found['personaOnly'])]);
