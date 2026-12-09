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

// One page of submissions, newest first: [rows, how many Jotform sent].
function jotform_page($key, $offset) {
  $jf = get_json('https://api.jotform.com/form/' . WAIVER_FORM_ID . '/submissions?' .
    http_build_query(['apiKey' => $key, 'offset' => $offset, 'limit' => PAGE, 'orderby' => 'created_at']));
  if (($jf['responseCode'] ?? 0) !== 200) reply(502, ['error' => 'Jotform: ' . ($jf['message'] ?? 'no reply')]);
  $content = $jf['content'] ?? [];
  return [casia_waiver_rows($content), count($content)];
}

// Jotform's API has no documented name search, so all submissions are read once a day (about 4 calls) and kept here.
// A miss re-reads the newest page, which catches a waiver signed since, such as the one the kiosk just showed.
$db = casia_db();
$save = fn($day, $rows) => casia_db(true)->prepare('REPLACE INTO casia_waiver_cache (id, loaded_on, data) VALUES (1, ?, ?)')
  ->execute([$day, json_encode(array_values($rows), JSON_INVALID_UTF8_SUBSTITUTE)]);
$today = date('Y-m-d');
$cache = $db->query('SELECT loaded_on, data FROM casia_waiver_cache WHERE id = 1')->fetch();

$dirty = false;
// A copy saved before rows had the ORK link counts as stale.
if ($cache && $cache['loaded_on'] === $today && str_contains($cache['data'], '"orkQid"')) {
  $rows = array_column(json_decode($cache['data'], true) ?: [], null, 'id');
  $found = casia_find_waiver($rows, $in);
  if (!$found) {
    [$new] = jotform_page($config['jotform_key'], 0);
    $found = casia_find_waiver($new, $in);
    $rows = $new + $rows;
    $dirty = true;
  }
} else {
  $rows = [];
  for ($offset = 0; $offset < 20 * PAGE; $offset += PAGE) { // the cap only stops a runaway loop
    [$page, $sent] = jotform_page($config['jotform_key'], $offset);
    $rows += $page;
    if ($sent < PAGE) break;
  }
  $found = casia_find_waiver($rows, $in);
  $dirty = true;
}

// Writes the player's ORK profile link onto a matched waiver that has none. Needs a full-access Jotform key;
// a failure only goes to the error log, so sign-in carries on.
$mundaneId = (int)($in['mundaneId'] ?? 0);
$qid = casia_ork_qid($rows);
if ($found && $found['ork'] === '' && $mundaneId > 0 && $qid !== '') {
  $url = 'https://ork.amtgard.com/orkui/index.php?Route=Player/index/' . $mundaneId;
  $res = get_json('https://api.jotform.com/submission/' . rawurlencode($found['id']) . '?' . http_build_query(['apiKey' => $config['jotform_key']]),
    [CURLOPT_POSTFIELDS => http_build_query(['submission' => [$qid => $url]])]);
  if (($res['responseCode'] ?? 0) === 200) {
    $rows[$found['id']]['ork'] = $url;
    $dirty = true;
  } else {
    error_log('CASIA: ORK link not saved on Jotform ' . $found['id'] . ': ' . ($res['message'] ?? $GLOBALS['casia_last_fail']));
  }
}

if ($dirty) $save($today, $rows);
reply(200, ['found' => $found !== null, 'id' => $found['id'] ?? null]);
