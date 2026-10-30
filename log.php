<?php
// Shared activity log for every CASIA device on this site. Officers only (same ORK check as waiver.php).
// POST {token, officer, entries: [...]} appends; POST {token, read: N} returns the newest N entries.
// Stored in this site's MySQL database, so it's backed up and test and live each keep their own.
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

[$in, $userId] = casia_require_officer();
$db = casia_db();

if (isset($in['read'])) {
  // shortcut: a download stops at the newest 50000 entries; page it if the log ever grows past that.
  $n = max(1, min(50000, (int)$in['read']));
  $rows = $db->query("SELECT logged_at, device, officer, officer_id, device_at, type, persona, mundane_id, detail FROM casia_log ORDER BY id DESC LIMIT $n")->fetchAll();
  reply(200, ['entries' => array_map(fn($r) => ['at' => str_replace(' ', 'T', $r['logged_at']) . 'Z'] + $r, $rows)]);
}

$entries = $in['entries'] ?? null;
if (!is_array($entries) || !$entries || count($entries) > 200) reply(400, ['error' => 'Send 1 to 200 log entries.']);
$now = gmdate('Y-m-d H:i:s');
$add = $db->prepare('INSERT INTO casia_log (logged_at, officer_id, officer, device_at, type, persona, mundane_id, detail, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
// All or nothing: the device resends the whole batch after a failure, so a partial save would duplicate entries.
$db->beginTransaction();
foreach ($entries as $e) {
  $add->execute(array_values(casia_log_entry(is_array($e) ? $e : [], $userId, $in['officer'] ?? '', $now)));
}
$db->commit();
reply(200, ['saved' => count($entries)]);
