<?php
// Self sign-in links: an officer makes a link for one setup, players open it on their own phones and ask to be
// signed in. Requests are only stored here; the officer adds them to the ORK from Maintenance → Bulk add, so a
// player's phone never gets an ORK token. Stored in this site's MySQL database (test and live apart).
// A weekly link (an event's recurring night) never expires: it is open only in its weekly window, and each request
// is stamped with that night's date, so the same player can sign in every week.
// POST {action, ...}
//   public:  info {code} → {label}; request {code, mundaneId, persona, classId, className} → {saved} or {already}
//   officer (token): create {setup, weekly?} → {code, expires}; mine → this officer's open links;
//                    requests {code, night?}; close {code}; pause {code, paused}
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const MAX_REQUESTS = 500; // per link and night, so a leaked link can't fill the database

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

// The night a request counts for: '' on an ordinary link, the open week's date on a weekly one; null when closed.
function link_night($link) {
  if (!empty($link['closed']) || !empty($link['paused'])) return null;
  if (empty($link['weekly'])) return time() <= $link['expires'] ? '' : null;
  return casia_weekly_night($link['weekly'], time());
}

if ($action === 'info' || $action === 'request') {
  $link = read_link($in['code'] ?? '');
  $night = link_night($link);
  if ($night === null) {
    $weeklyWaiting = !empty($link['weekly']) && empty($link['closed']) && empty($link['paused']);
    reply(410, ['error' => $weeklyWaiting ? 'Sign-in for ' . $link['label'] . ' opens ' . casia_weekly_text($link['weekly']) . '.'
      : 'This sign-in link is closed. Please see an officer.']);
  }
  if ($action === 'info') reply(200, ['label' => $link['label'], 'credits' => $link['setup']['credits']]);
  $r = casia_signin_request($in, date('c'));
  if (is_string($r)) reply(400, ['error' => $r]);
  // Lock the link's row while checking, so two phones can't both add the same player or push past the cap.
  $db = casia_db();
  $db->beginTransaction();
  $db->prepare('SELECT code FROM casia_link WHERE code = ? FOR UPDATE')->execute([$in['code']]);
  $q = $db->prepare('SELECT COUNT(*) AS total, COALESCE(SUM(mundane_id = ?), 0) AS mine FROM casia_link_request WHERE code = ? AND night = ?');
  $q->execute([$r['mundaneId'], $in['code'], $night]);
  $seen = $q->fetch();
  if ($seen['mine'] > 0) reply(200, ['already' => true]);
  if ($seen['total'] >= MAX_REQUESTS) reply(429, ['error' => 'This sign-in link is full. Please see an officer.']);
  $db->prepare('INSERT INTO casia_link_request (code, mundane_id, data, night) VALUES (?, ?, ?, ?)')
    ->execute([$in['code'], $r['mundaneId'], json_encode($r, JSON_UNESCAPED_UNICODE), $night]);
  $db->commit();
  reply(200, ['saved' => true]);
}

[$in, $userId] = casia_require_officer();

if ($action === 'create') {
  $link = casia_link_from_setup($in['setup'] ?? null, $userId, date('c'), isset($in['weekly']) ? (array)$in['weekly'] : null);
  if (is_string($link)) reply(400, ['error' => $link]);
  $code = bin2hex(random_bytes(12));
  casia_db()->prepare('INSERT INTO casia_link (code, officer_id, expires, data) VALUES (?, ?, ?, ?)')
    ->execute([$code, $userId, $link['expires'], json_encode($link, JSON_UNESCAPED_UNICODE)]);
  reply(200, ['code' => $code, 'expires' => $link['expires']]);
}

// Count and night are the latest night's (a weekly link), or all requests (an ordinary link, whose night is '').
if ($action === 'mine') {
  $q = casia_db()->prepare('SELECT l.code, l.data,
      (SELECT MAX(night) FROM casia_link_request r WHERE r.code = l.code) AS night,
      (SELECT COUNT(*) FROM casia_link_request r WHERE r.code = l.code
        AND r.night = (SELECT COALESCE(MAX(night), \'\') FROM casia_link_request r2 WHERE r2.code = l.code)) AS total
    FROM casia_link l WHERE l.officer_id = ? AND l.closed = 0 AND (l.expires >= ? OR l.expires = 0) ORDER BY l.expires');
  $q->execute([$userId, time()]);
  reply(200, ['links' => array_map(function ($row) {
    $link = json_decode($row['data'], true);
    $weekly = $link['weekly'] ?? null;
    return ['code' => $row['code'], 'label' => $link['label'], 'expires' => $link['expires'], 'setup' => $link['setup'], 'count' => (int)$row['total'],
      'weekly' => $weekly ? casia_weekly_text($weekly) : null, 'paused' => !empty($link['paused']), 'night' => (string)$row['night']];
  }, $q->fetchAll())]);
}

// Any officer may read a link's requests (several officers can run one event); only its maker may close or pause it.
if ($action === 'requests') {
  read_link($in['code'] ?? '');
  $night = (string)($in['night'] ?? '');
  if ($night !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $night)) reply(400, ['error' => 'Bad night.']);
  $q = casia_db()->prepare('SELECT data FROM casia_link_request WHERE code = ? AND night = ? ORDER BY id');
  $q->execute([$in['code'], $night]);
  reply(200, ['requests' => array_map(fn($row) => json_decode($row['data'], true), $q->fetchAll())]);
}

if ($action === 'close' || $action === 'pause') {
  $link = read_link($in['code'] ?? '');
  if ($link['officerId'] !== $userId) reply(403, ['error' => 'Only the officer who made this link can change it.']);
  if ($action === 'close') {
    casia_db()->prepare('UPDATE casia_link SET closed = 1 WHERE code = ?')->execute([$in['code']]);
    reply(200, ['closed' => true]);
  }
  if (empty($link['weekly'])) reply(400, ['error' => 'Only a weekly link can be paused.']);
  unset($link['closed']); // that one lives in its own column
  $link['paused'] = !empty($in['paused']);
  casia_db()->prepare('UPDATE casia_link SET data = ? WHERE code = ?')->execute([json_encode($link, JSON_UNESCAPED_UNICODE), $in['code']]);
  reply(200, ['paused' => $link['paused']]);
}

reply(400, ['error' => 'Unknown action.']);
