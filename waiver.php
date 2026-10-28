<?php
// Kiosk waiver lookup. Checks the caller's ORK session, then searches the Polaris Jotform waivers here on the
// server, so the Jotform key and other people's waiver data never reach the browser.
// The key lives in casia-config.php one folder ABOVE the web root: <?php return ['jotform_key' => '...'];
require __DIR__ . '/waiver_match.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const ORK = 'https://ork.amtgard.com/orkservice/Json/index.php';
const WAIVER_FORM_ID = '223244404626147';

function reply($code, $body) {
  http_response_code($code);
  echo json_encode($body);
  exit;
}

function get_json($url) {
  $ch = curl_init($url);
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
  $body = curl_exec($ch);
  curl_close($ch);
  return json_decode((string)$body, true);
}

function ork($call, $request) {
  return get_json(ORK . '?' . http_build_query(['call' => $call, 'request' => $request]));
}

$config = @include dirname(__DIR__) . '/casia-config.php';
if (!is_array($config) || empty($config['jotform_key'])) reply(500, ['error' => 'Server not set up: casia-config.php is missing.']);

$in = json_decode(file_get_contents('php://input'), true);
if (!is_array($in) || empty($in['token'])) reply(401, ['error' => 'Not signed in to the ORK.']);

// A live ORK session (WhoAmI validates the token) that belongs to an officer (any authorization grant).
$me = ork('Authorization/WhoAmI', ['Token' => (string)$in['token']]);
$userId = (int)($me['UserId'] ?? 0);
if ($userId <= 0) reply(401, ['error' => 'ORK session not accepted: ' . ($me['Status']['Error'] ?? $me['Status']['Detail'] ?? 'no reply from the ORK')]);
$auth = ork('Authorization/GetAuthorizations', ['MundaneId' => $userId]);
if (empty($auth['Authorizations'])) reply(403, ['error' => 'This ORK account has no officer authorization.']);

// shortcut: newest 1000 submissions only; older waivers are not found and the player re-signs. Page with offset if that bites.
$jf = get_json('https://api.jotform.com/form/' . WAIVER_FORM_ID . '/submissions?' .
  http_build_query(['apiKey' => $config['jotform_key'], 'limit' => 1000, 'orderby' => 'created_at']));
if (($jf['responseCode'] ?? 0) !== 200) reply(502, ['error' => 'Jotform: ' . ($jf['message'] ?? 'no reply')]);

$found = casia_find_waiver($jf['content'] ?? [], $in);
reply(200, ['found' => $found !== null, 'id' => $found['id'] ?? null]);
