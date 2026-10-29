<?php
// Shared by waiver.php and log.php: ORK calls and the officer check. Defines functions only.
const ORK = 'https://ork.amtgard.com/orkservice/Json/index.php';

function reply($code, $body) {
  http_response_code($code);
  echo json_encode($body);
  exit;
}

// Last non-JSON reply, so errors can say what actually came back (HTTP status / curl error).
$GLOBALS['casia_last_fail'] = '';

function get_json($url) {
  $ch = curl_init($url);
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
  $body = curl_exec($ch);
  $json = json_decode((string)$body, true);
  if (!is_array($json)) {
    $GLOBALS['casia_last_fail'] = 'HTTP ' . curl_getinfo($ch, CURLINFO_RESPONSE_CODE) . (curl_errno($ch) ? ', ' . curl_error($ch) : '');
  }
  curl_close($ch);
  return $json;
}

function ork($call, $request) {
  return get_json(ORK . '?' . http_build_query(['call' => $call, 'request' => $request]));
}

// Reads the JSON POST body and stops with 401/403 unless its token is a live ORK session of an officer
// (any authorization grant). Returns [body, ORK user id].
function casia_require_officer() {
  $in = json_decode(file_get_contents('php://input'), true);
  if (!is_array($in) || empty($in['token'])) reply(401, ['error' => 'Not signed in to the ORK.']);
  $me = ork('Authorization/WhoAmI', ['Token' => (string)$in['token']]);
  $userId = (int)($me['UserId'] ?? 0);
  if ($userId <= 0) reply(401, ['error' => 'ORK session not accepted: ' . ($me['Status']['Error'] ?? $me['Status']['Detail'] ?? 'no reply from the ORK (' . $GLOBALS['casia_last_fail'] . ')')]);
  $auth = ork('Authorization/GetAuthorizations', ['MundaneId' => $userId]);
  if (empty($auth['Authorizations'])) reply(403, ['error' => 'This ORK account has no officer authorization.']);
  return [$in, $userId];
}

// One log line as stored: server time and the ORK-verified officer id; the rest is the device's text, trimmed to size.
function casia_log_entry($e, $userId, $officer, $now) {
  $text = fn($v, $max) => mb_substr(trim(is_scalar($v) ? (string)$v : ''), 0, $max);
  return [
    'at' => $now,
    'officerId' => $userId,
    'officer' => $text($e['officer'] ?? $officer, 100), // who was logged in when it happened, if queued offline
    'deviceAt' => $text($e['at'] ?? '', 40),
    'type' => $text($e['type'] ?? '', 40),
    'persona' => $text($e['persona'] ?? '', 100),
    'mundaneId' => (int)($e['mundaneId'] ?? 0),
    'detail' => $text($e['detail'] ?? '', 500),
  ];
}
