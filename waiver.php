<?php
// Kiosk waiver lookup. Checks the caller's ORK session, then searches the Polaris Jotform waivers here on the
// server, so the Jotform key and other people's waiver data never reach the browser.
// The key lives in casia-config.php one folder ABOVE the web root: <?php return ['jotform_key' => '...'];
require __DIR__ . '/waiver_match.php';
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const WAIVER_FORM_ID = '223244404626147';

$config = @include dirname(__DIR__) . '/casia-config.php';
if (!is_array($config) || empty($config['jotform_key'])) reply(500, ['error' => 'Server not set up: casia-config.php is missing.']);

[$in] = casia_require_officer();

// shortcut: newest 1000 submissions only; older waivers are not found and the player re-signs. Page with offset if that bites.
$jf = get_json('https://api.jotform.com/form/' . WAIVER_FORM_ID . '/submissions?' .
  http_build_query(['apiKey' => $config['jotform_key'], 'limit' => 1000, 'orderby' => 'created_at']));
if (($jf['responseCode'] ?? 0) !== 200) reply(502, ['error' => 'Jotform: ' . ($jf['message'] ?? 'no reply')]);

$found = casia_find_waiver($jf['content'] ?? [], $in);
reply(200, ['found' => $found !== null, 'id' => $found['id'] ?? null]);
