<?php
// Self sign-in links: an officer makes a link for one setup, players open it on their own phones and ask to be
// signed in. Requests are only stored here; the officer adds them to the ORK from Maintenance → Bulk add, so a
// player's phone never gets an ORK token. Files live in casia-signin/ one folder ABOVE the web root (test and live apart).
// POST {action, ...}
//   public:  info {code} → {label}; request {code, mundaneId, persona, classId, className} → {saved} or {already}
//   officer (token): create {setup} → {code, expires}; mine → this officer's open links; requests {code}; close {code}
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const LINK_DIR = __DIR__ . '/../casia-signin';
const MAX_REQUESTS = 500; // per link, so a leaked link can't fill the disk

$in = json_decode(file_get_contents('php://input'), true);
$action = is_array($in) ? (string)($in['action'] ?? '') : '';

function link_file($code, $ext) {
  // The code names a file, so only our own 24-hex codes get near the filesystem.
  if (!is_string($code) || !preg_match('/^[0-9a-f]{24}$/', $code)) reply(404, ['error' => 'This sign-in link is not valid.']);
  return LINK_DIR . "/$code.$ext";
}

function read_link($code) {
  $link = json_decode((string)@file_get_contents(link_file($code, 'json')), true);
  if (!is_array($link)) reply(404, ['error' => 'This sign-in link is not valid.']);
  return $link;
}

function parse_lines($text) {
  return array_values(array_filter(array_map(fn($l) => json_decode($l, true), explode("\n", $text)), 'is_array'));
}

function read_requests($code) {
  $f = link_file($code, 'jsonl');
  return is_file($f) ? parse_lines((string)file_get_contents($f)) : [];
}

function link_is_open($link) { return empty($link['closed']) && time() <= $link['expires']; }

if ($action === 'info' || $action === 'request') {
  $link = read_link($in['code'] ?? '');
  if (!link_is_open($link)) reply(410, ['error' => 'This sign-in link is closed. Please see an officer.']);
  if ($action === 'info') reply(200, ['label' => $link['label']]);
  $r = casia_signin_request($in, date('c'));
  if (is_string($r)) reply(400, ['error' => $r]);
  // Locked read-check-append, so two phones can't both add the same player or push past the cap.
  $h = fopen(link_file($in['code'], 'jsonl'), 'c+');
  if (!$h || !flock($h, LOCK_EX)) reply(500, ['error' => 'Could not save your request. Please try again.']);
  $existing = parse_lines((string)stream_get_contents($h));
  if (array_filter($existing, fn($x) => (int)($x['mundaneId'] ?? 0) === $r['mundaneId'])) reply(200, ['already' => true]);
  if (count($existing) >= MAX_REQUESTS) reply(429, ['error' => 'This sign-in link is full. Please see an officer.']);
  fseek($h, 0, SEEK_END);
  $ok = fwrite($h, json_encode($r, JSON_UNESCAPED_UNICODE) . "\n");
  fclose($h);
  if (!$ok) reply(500, ['error' => 'Could not save your request. Please try again.']);
  reply(200, ['saved' => true]);
}

[$in, $userId] = casia_require_officer();

if ($action === 'create') {
  $link = casia_link_from_setup($in['setup'] ?? null, $userId, date('c'));
  if (is_string($link)) reply(400, ['error' => $link]);
  if (!is_dir(LINK_DIR) && !mkdir(LINK_DIR, 0700)) reply(500, ['error' => 'Could not create the link folder.']);
  $code = bin2hex(random_bytes(12));
  if (file_put_contents(link_file($code, 'json'), json_encode($link, JSON_UNESCAPED_UNICODE), LOCK_EX) === false) {
    reply(500, ['error' => 'Could not save the link.']);
  }
  reply(200, ['code' => $code, 'expires' => $link['expires']]);
}

if ($action === 'mine') {
  $links = [];
  foreach (glob(LINK_DIR . '/*.json') ?: [] as $f) {
    $link = json_decode((string)file_get_contents($f), true);
    if (!is_array($link) || $link['officerId'] !== $userId || !link_is_open($link)) continue;
    $code = basename($f, '.json');
    $links[] = ['code' => $code, 'label' => $link['label'], 'expires' => $link['expires'], 'setup' => $link['setup'],
      'count' => count(read_requests($code))];
  }
  usort($links, fn($a, $b) => $a['expires'] <=> $b['expires']);
  reply(200, ['links' => $links]);
}

// Any officer may read a link's requests (several officers can run one event); only its maker may close it.
if ($action === 'requests') {
  read_link($in['code'] ?? '');
  reply(200, ['requests' => read_requests($in['code'])]);
}

if ($action === 'close') {
  $link = read_link($in['code'] ?? '');
  if ($link['officerId'] !== $userId) reply(403, ['error' => 'Only the officer who made this link can close it.']);
  $link['closed'] = true;
  if (file_put_contents(link_file($in['code'], 'json'), json_encode($link, JSON_UNESCAPED_UNICODE), LOCK_EX) === false) {
    reply(500, ['error' => 'Could not close the link.']);
  }
  reply(200, ['closed' => true]);
}

reply(400, ['error' => 'Unknown action.']);
