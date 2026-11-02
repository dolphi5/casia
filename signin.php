<?php
// Self sign-in links: an officer makes a link for one setup, players open it on their own phones and ask to be
// signed in. Requests are only stored here; the officer adds them to the ORK from Maintenance → Bulk add, so a
// player's phone never gets an ORK token. Stored in this site's MySQL database (test and live apart).
// POST {action, ...}
//   public:  info {code} → {label}; request {code, mundaneId, persona, classId, className} → {saved} or {already}
//   officer (token): create {setup} → {code, expires}; mine → this officer's open links; requests {code}; close {code}
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const MAX_REQUESTS = 500; // per link, so a leaked link can't fill the database

$in = json_decode(file_get_contents('php://input'), true);
$action = is_array($in) ? (string)($in['action'] ?? '') : '';

function read_link($code) {
  if (!is_string($code) || !preg_match('/^[0-9a-f]{24}$/', $code)) reply(404, ['error' => 'This sign-in link is not valid.']);
  $q = casia_db()->prepare('SELECT data, closed FROM casia_link WHERE code = ?');
  $q->execute([$code]);
  $row = $q->fetch();
  if (!$row) reply(404, ['error' => 'This sign-in link is not valid.']);
  return ['closed' => (bool)$row['closed']] + json_decode($row['data'], true);
}

function link_is_open($link) { return empty($link['closed']) && time() <= $link['expires']; }

if ($action === 'info' || $action === 'request') {
  $link = read_link($in['code'] ?? '');
  if (!link_is_open($link)) reply(410, ['error' => 'This sign-in link is closed. Please see an officer.']);
  if ($action === 'info') reply(200, ['label' => $link['label'], 'credits' => $link['setup']['credits']]);
  $r = casia_signin_request($in, date('c'));
  if (is_string($r)) reply(400, ['error' => $r]);
  // Lock the link's row while checking, so two phones can't both add the same player or push past the cap.
  $db = casia_db();
  $db->beginTransaction();
  $db->prepare('SELECT code FROM casia_link WHERE code = ? FOR UPDATE')->execute([$in['code']]);
  $q = $db->prepare('SELECT COUNT(*) AS total, COALESCE(SUM(mundane_id = ?), 0) AS mine FROM casia_link_request WHERE code = ?');
  $q->execute([$r['mundaneId'], $in['code']]);
  $seen = $q->fetch();
  if ($seen['mine'] > 0) reply(200, ['already' => true]);
  if ($seen['total'] >= MAX_REQUESTS) reply(429, ['error' => 'This sign-in link is full. Please see an officer.']);
  $db->prepare('INSERT INTO casia_link_request (code, mundane_id, data) VALUES (?, ?, ?)')
    ->execute([$in['code'], $r['mundaneId'], json_encode($r, JSON_UNESCAPED_UNICODE)]);
  $db->commit();
  reply(200, ['saved' => true]);
}

[$in, $userId] = casia_require_officer();

if ($action === 'create') {
  $link = casia_link_from_setup($in['setup'] ?? null, $userId, date('c'));
  if (is_string($link)) reply(400, ['error' => $link]);
  $code = bin2hex(random_bytes(12));
  casia_db()->prepare('INSERT INTO casia_link (code, officer_id, expires, data) VALUES (?, ?, ?, ?)')
    ->execute([$code, $userId, $link['expires'], json_encode($link, JSON_UNESCAPED_UNICODE)]);
  reply(200, ['code' => $code, 'expires' => $link['expires']]);
}

if ($action === 'mine') {
  $q = casia_db()->prepare('SELECT l.code, l.data, (SELECT COUNT(*) FROM casia_link_request r WHERE r.code = l.code) AS total
    FROM casia_link l WHERE l.officer_id = ? AND l.closed = 0 AND l.expires >= ? ORDER BY l.expires');
  $q->execute([$userId, time()]);
  reply(200, ['links' => array_map(function ($row) {
    $link = json_decode($row['data'], true);
    return ['code' => $row['code'], 'label' => $link['label'], 'expires' => $link['expires'], 'setup' => $link['setup'], 'count' => (int)$row['total']];
  }, $q->fetchAll())]);
}

// Any officer may read a link's requests (several officers can run one event); only its maker may close it.
if ($action === 'requests') {
  read_link($in['code'] ?? '');
  $q = casia_db()->prepare('SELECT data FROM casia_link_request WHERE code = ? ORDER BY id');
  $q->execute([$in['code']]);
  reply(200, ['requests' => array_map(fn($row) => json_decode($row['data'], true), $q->fetchAll())]);
}

if ($action === 'close') {
  $link = read_link($in['code'] ?? '');
  if ($link['officerId'] !== $userId) reply(403, ['error' => 'Only the officer who made this link can close it.']);
  casia_db()->prepare('UPDATE casia_link SET closed = 1 WHERE code = ?')->execute([$in['code']]);
  reply(200, ['closed' => true]);
}

reply(400, ['error' => 'Unknown action.']);
