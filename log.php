<?php
// Shared activity log for every CASIA device on this site. Officers only (same ORK check as waiver.php).
// POST {token, officer, entries: [...]} appends; POST {token, read: N} returns the newest N lines.
// Stored as one JSON object per line in casia-log.jsonl one folder ABOVE the web root, so the test and live
// sites each keep their own log and it can't be downloaded directly.
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

const LOG_FILE = __DIR__ . '/../casia-log.jsonl';

[$in, $userId] = casia_require_officer();

if (isset($in['read'])) {
  // shortcut: reads the whole file to take the tail; fine for years of club use, rotate the file if it reaches tens of MB.
  $lines = is_file(LOG_FILE) ? file(LOG_FILE, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) : [];
  $n = max(1, min(2000, (int)$in['read']));
  reply(200, ['entries' => array_reverse(array_map(fn($l) => json_decode($l, true), array_slice($lines, -$n)))]);
}

$entries = $in['entries'] ?? null;
if (!is_array($entries) || !$entries || count($entries) > 200) reply(400, ['error' => 'Send 1 to 200 log entries.']);
$now = date('c');
$out = '';
foreach ($entries as $e) {
  $out .= json_encode(casia_log_entry(is_array($e) ? $e : [], $userId, $in['officer'] ?? '', $now), JSON_UNESCAPED_UNICODE) . "\n";
}
if (file_put_contents(LOG_FILE, $out, FILE_APPEND | LOCK_EX) === false) reply(500, ['error' => 'Could not write the log file.']);
reply(200, ['saved' => count($entries)]);
