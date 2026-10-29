<?php
// Run: php test-waiver.php
if (PHP_SAPI !== 'cli') exit;
require __DIR__ . '/waiver_match.php';
require __DIR__ . '/server_lib.php';

function check($cond, $what) { if (!$cond) { fwrite(STDERR, "FAIL: $what\n"); exit(1); } }
function sub($id, $answers, $status = 'ACTIVE') { return ['id' => $id, 'status' => $status, 'answers' => $answers]; }
$subs = [
  sub('a', [2 => ['text' => "Participant's Printed Name", 'answer' => ['first' => 'Jane', 'last' => 'Doe'], 'prettyFormat' => 'Jane  Doe'],
            22 => ['text' => 'Amtgard Name (or "NONE")', 'answer' => 'NONE']]),
  sub('b', [2 => ['text' => "Participant's Printed Name", 'answer' => 'Sam Smith'],
            22 => ['text' => 'Amtgard Name (or "NONE")', 'answer' => ' Bayrd ']]),
  sub('c', [22 => ['text' => 'Amtgard Name (or "NONE")', 'answer' => 'Ghost']], 'DELETED'),
  sub('d', [17 => ['text' => "Parent/Guardian's Printed Name", 'answer' => 'Pat Parent']]),
  sub('e', [22 => ['text' => 'Amtgard Name (or "NONE")', 'answer' => 'Élan']]),
];

check((casia_find_waiver($subs, ['persona' => 'bayrd'])['id'] ?? null) === 'b', 'persona match, case/space-insensitive');
check((casia_find_waiver($subs, ['persona' => 'x', 'given' => 'jane', 'surname' => 'DOE'])['id'] ?? null) === 'a', 'printed-name match');
check(casia_find_waiver($subs, ['persona' => 'Ghost']) === null, 'deleted submissions ignored');
check(casia_find_waiver($subs, ['persona' => 'x', 'given' => 'Pat', 'surname' => 'Parent']) === null, 'guardian name is not the participant');
check(casia_find_waiver($subs, ['persona' => '', 'given' => '', 'surname' => '']) === null, 'blank player never matches');
check((casia_find_waiver($subs, ['persona' => 'élan'])['id'] ?? null) === 'e', 'non-ASCII lowercase');

$e = casia_log_entry(['type' => ' sign-in ', 'persona' => ['x'], 'mundaneId' => '42', 'detail' => str_repeat('d', 600), 'officerId' => 999], 7, 'Yngvarr', 'T');
check($e['type'] === 'sign-in' && $e['persona'] === '' && $e['mundaneId'] === 42, 'log entry: trimmed, non-text dropped');
check($e['officerId'] === 7 && $e['at'] === 'T', 'log entry: server sets officer id and time, not the device');
check(mb_strlen($e['detail']) === 500, 'log entry: detail capped');
echo "ok\n";
