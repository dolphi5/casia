<?php
// Kiosk waiver lookup. Checks the caller's ORK session, then searches the Polaris Jotform waivers here on the
// server, so the Jotform key and other people's waiver data never reach the browser.
require __DIR__ . '/waiver_match.php';
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const WAIVER_FORM_ID = '223244404626147';

$config = casia_config();
if (empty($config['jotform_key'])) reply(500, ['error' => 'Server not set up: jotform_key is missing from casia-config.php.']);

[$in] = casia_require_officer();

// Reads 1000 at a time, newest first, until a match or the last page. Jotform's API has no documented name search.
// The 20-page cap (20,000 submissions) only stops a runaway loop.
$found = null;
for ($offset = 0; $offset < 20000 && !$found; $offset += 1000) {
  $jf = get_json('https://api.jotform.com/form/' . WAIVER_FORM_ID . '/submissions?' .
    http_build_query(['apiKey' => $config['jotform_key'], 'offset' => $offset, 'limit' => 1000, 'orderby' => 'created_at']));
  if (($jf['responseCode'] ?? 0) !== 200) reply(502, ['error' => 'Jotform: ' . ($jf['message'] ?? 'no reply')]);
  $page = $jf['content'] ?? [];
  $found = casia_find_waiver($page, $in);
  if (count($page) < 1000) break;
}
reply(200, ['found' => $found !== null, 'id' => $found['id'] ?? null]);
