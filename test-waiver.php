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
$K = 'test-key';
$raw = $subs;
$subs = casia_waiver_rows($subs, $K);
check(count($subs) === 4 && isset($subs['a'], $subs['b'], $subs['d'], $subs['e']), 'rows: keyed by id, deleted dropped');
$stored = json_encode(array_values($subs));
foreach (['bayrd', 'sam', 'smith', 'jane', 'doe', 'pat', 'parent', 'lan'] as $name) check(!str_contains(strtolower($stored), $name), "cache holds no readable name: $name");
check(casia_find_waiver(casia_waiver_rows($raw, 'other-key'), ['persona' => 'bayrd'], $K) === null, 'rows hashed with another key never match');
$two = casia_waiver_rows([sub('f', [2 => ['text' => "Participant's Printed Name", 'answer' => 'Ana van der Berg'], 22 => ['text' => 'Amtgard Name (or "NONE")', 'answer' => 'Rook']])], $K);
check((casia_find_waiver($two, ['persona' => 'rook', 'surname' => 'Van der Berg'], $K)['id'] ?? null) === 'f', 'surname of several words');
check(casia_find_waiver($two, ['persona' => 'rook', 'surname' => 'Der'], $K) === null, 'surname must be the whole ending');

[$subj, $body] = casia_waiver_alert_mail('test site', ['persona' => "Bayrd\r\nBcc: x@y", 'given' => 'Kim', 'surname' => ''], 42, 7, 'T');
check(!str_contains($subj, "\n") && !str_contains($subj, "\r") && str_starts_with($subj, 'CASIA (test site): waiver matched by persona only - Bayrd'), 'alert: subject on one line');
check(str_contains($body, 'ORK flag not changed, check and set it by hand') && str_contains($body, 'a waiver has this Amtgard Name')
  && str_contains($body, 'Route=Player/profile/42') && str_contains($body, 'Route=Player/profile/7'), 'alert: lookup and profiles');
check(!str_contains($body, 'Kim') && !str_contains($body, 'Surname') && !str_contains($body, 'First name'), 'alert: no mundane names');
[, $body] = casia_waiver_alert_mail('live site', [], 0, 7, 'T');
check(str_contains($body, 'ORK profile: (not sent)') && str_contains($body, 'Persona:  (a waiver'), 'alert: missing details say so');

check((casia_find_waiver($subs, ['persona' => 'bayrd'], $K)['id'] ?? null) === 'b', 'persona match, case/space-insensitive');
check((casia_find_waiver($subs, ['persona' => 'x', 'given' => 'jane', 'surname' => 'DOE'], $K)['id'] ?? null) === 'a', 'printed-name match');
check(casia_find_waiver($subs, ['persona' => 'Ghost'], $K) === null, 'deleted submissions ignored');
check(casia_find_waiver($subs, ['persona' => 'x', 'given' => 'Pat', 'surname' => 'Parent'], $K) === null, 'guardian name is not the participant');
check(casia_find_waiver($subs, ['persona' => '', 'given' => '', 'surname' => ''], $K) === null, 'blank player never matches');
check((casia_find_waiver($subs, ['persona' => 'élan'], $K)['id'] ?? null) === 'e', 'non-ASCII lowercase');
check((casia_find_waiver($subs, ['persona' => 'Bayrd', 'given' => 'Samuel', 'surname' => 'SMITH'], $K)['id'] ?? null) === 'b', 'persona match with the same surname');
check(casia_find_waiver($subs, ['persona' => 'Bayrd', 'given' => 'Kim', 'surname' => 'Jones'], $K) === null, 'same persona, other surname: not their waiver');
check(casia_find_waiver($subs, ['persona' => 'Bayrd', 'surname' => 'Mith'], $K) === null, 'surname must be a whole word');
check(casia_find_waiver($subs, ['persona' => 'bayrd'], $K)['personaOnly'] === true, 'no ORK surname: marked persona-only, so no ORK flag');
check(casia_find_waiver($subs, ['persona' => 'Bayrd', 'surname' => 'Smith'], $K)['personaOnly'] === false, 'surname confirmed: not persona-only');
check(!isset(casia_find_waiver($subs, ['persona' => 'x', 'given' => 'jane', 'surname' => 'doe'], $K)['personaOnly']), 'printed-name match is confirmed');

$batch = casia_find_waivers($subs, [
  ['mundaneId' => 1, 'persona' => 'x', 'given' => 'jane', 'surname' => 'DOE'],
  ['mundaneId' => 2, 'persona' => 'Bayrd', 'surname' => 'Smith'],
  ['mundaneId' => 3, 'persona' => 'bayrd'],
  ['mundaneId' => 4, 'persona' => 'Bayrd', 'given' => 'Kim', 'surname' => 'Jones'],
  ['mundaneId' => 5, 'persona' => 'Ghost'],
  ['mundaneId' => 0, 'persona' => 'bayrd'],
  'junk',
], $K);
check($batch === [1 => 'ok', 2 => 'ok', 3 => 'unconfirmed'], 'batch: same rule as one lookup, persona-only unconfirmed, bad rows skipped');

$auths = [['Type' => 'Park', 'Id' => '12'], ['Type' => 'Event', 'Id' => '5']];
check(casia_kingdom_officer($auths, 27, [11, 12]), 'officer: own kingdom park');
check(!casia_kingdom_officer($auths, 27, [11]), 'officer: park in another kingdom refused');
check(casia_kingdom_officer([['Type' => 'Kingdom', 'Id' => '27']], 27, []) && !casia_kingdom_officer([['Type' => 'Kingdom', 'Id' => '10']], 27, []), 'officer: own kingdom only');
check(casia_kingdom_officer([['Type' => 'admin', 'Id' => '0']], 27, []), 'officer: ORK admin');
check(!casia_kingdom_officer([['Type' => 'Event', 'Id' => '27']], 27, [27]) && !casia_kingdom_officer([], 27, []), 'officer: event grant or none refused');

$e = casia_log_entry(['type' => ' sign-in ', 'persona' => ['x'], 'mundaneId' => '42', 'detail' => str_repeat('d', 600), 'officerId' => 999], 7, 'Yngvarr', 'T');
check($e['type'] === 'sign-in' && $e['persona'] === '' && $e['mundaneId'] === 42, 'log entry: trimmed, non-text dropped');
check($e['officerId'] === 7 && $e['at'] === 'T', 'log entry: server sets officer id and time, not the device');
check(mb_strlen($e['detail']) === 500, 'log entry: detail capped');

$l = casia_link_from_setup(['mode' => 'park', 'parkId' => '12', 'date' => '2026-10-31', 'credits' => 1, 'label' => ' Ethereal Tides '], 7, 'T');
check(is_array($l) && $l['officerId'] === 7 && $l['setup']['parkId'] === 12 && $l['label'] === 'Ethereal Tides', 'link: park setup kept');
check($l['expires'] === strtotime('2026-11-01 23:59:59'), 'link: park day open until end of next day');
$l = casia_link_from_setup(['mode' => 'event', 'eventId' => 3, 'detailId' => 9, 'date' => '2026-10-31', 'credits' => 2], 7, 'T');
check($l['expires'] === strtotime('2026-11-03 23:59:59'), 'link: event open three days past its start');
check(is_string(casia_link_from_setup(['mode' => 'event', 'eventId' => 3, 'date' => '2026-10-31', 'credits' => 1], 7, 'T')), 'link: event needs an occurrence');
check(is_string(casia_link_from_setup(['mode' => 'park', 'parkId' => 12, 'date' => '../x', 'credits' => 1], 7, 'T')), 'link: bad date refused');
check(is_string(casia_link_from_setup(['mode' => 'park', 'parkId' => 12, 'date' => '2026-10-31', 'credits' => 11], 7, 'T')), 'link: credits capped');
$r = casia_signin_request(['mundaneId' => '42', 'persona' => ' Bayrd ', 'classId' => 3, 'className' => ['x']], 'T');
check(is_array($r) && $r['mundaneId'] === 42 && $r['persona'] === 'Bayrd' && $r['className'] === '', 'request: cleaned');
check(is_string(casia_signin_request(['mundaneId' => 42, 'persona' => 'Bayrd'], 'T')), 'request: needs a class');
check(casia_ork_ok(['Status' => 0]) && casia_ork_ok(['Status' => ['Status' => 0]]), 'ork: both success shapes');
check(!casia_ork_ok(['Status' => 5]) && !casia_ork_ok(['Status' => ['Status' => 5]]) && !casia_ork_ok(null) && !casia_ork_ok([]), 'ork: refusal or no reply is not success');
check(casia_ork_error(['Status' => 5, 'Error' => 'No']) === 'No' && casia_ork_error(['Status' => ['Status' => 5, 'Detail' => 'Why']]) === 'Why', 'ork: error text');
check(casia_link_is_for_event('{"setup":{"mode":"event","eventId":3}}', 3), 'link: matches its event');
check(!casia_link_is_for_event('{"setup":{"mode":"event","eventId":33}}', 3) && !casia_link_is_for_event('{"setup":{"mode":"park"}}', 3) && !casia_link_is_for_event('bad', 3), 'link: other events, park days and bad data do not match');
check(casia_attendance_count(['Status' => ['Status' => 0], 'Attendance' => [[], []]]) === 2, 'attendance: counts rows');
check(casia_attendance_count(['Status' => ['Status' => 5]]) === 0 && casia_attendance_count(null) === null, 'attendance: no rows is 0, no reply is null');
// Weekly links: Community Night, Wednesdays 6:30 PM to midnight (Chicago time, set by server_lib.php).
$w = casia_weekly_from('2026-12-02 18:30:00', '2026-12-03 00:00:00');
check($w === ['day' => 3, 'start' => '18:30', 'minutes' => 330], 'weekly: Wednesday 18:30 for 5.5 hours');
check(casia_weekly_text($w) === 'Wednesdays at 6:30 PM', 'weekly: text');
check(casia_weekly_night($w, strtotime('2026-12-09 18:29:59')) === null, 'weekly: closed just before');
check(casia_weekly_night($w, strtotime('2026-12-09 18:30:00')) === '2026-12-09', 'weekly: open at the start');
check(casia_weekly_night($w, strtotime('2026-12-09 23:59:59')) === '2026-12-09', 'weekly: open at 23:59');
check(casia_weekly_night($w, strtotime('2026-12-10 00:00:00')) === null, 'weekly: closed at midnight');
check(casia_weekly_night($w, strtotime('2026-12-16 20:00:00')) === '2026-12-16', 'weekly: next week too');
check(casia_weekly_night($w, strtotime('2026-12-10 20:00:00')) === null, 'weekly: other days closed');
$late = casia_weekly_from('2026-12-05 22:00:00', '2026-12-06 02:00:00');
check(casia_weekly_night($late, strtotime('2026-12-13 01:30:00')) === '2026-12-12', 'weekly: past midnight counts for the night it started');
check(casia_weekly_night(casia_weekly_from('2026-03-01 18:00:00', '2026-03-01 21:00:00'), strtotime('2026-03-08 18:30:00')) === '2026-03-08', 'weekly: same local time after DST starts');
check(is_string(casia_weekly_from('2026-12-02 18:30:00', '2026-12-02 18:30:00')) && is_string(casia_weekly_from('2026-12-02 18:30:00', '2026-12-04 18:30:00'))
  && is_string(casia_weekly_from(null, null)), 'weekly: no length, over a day, or no times refused');
$l = casia_link_from_setup(['mode' => 'event', 'eventId' => 18221, 'detailId' => 9843, 'date' => '2026-12-02', 'credits' => 1, 'label' => 'Polaris Community Night'], 7, 'T',
  ['start' => '2026-12-02 18:30:00', 'end' => '2026-12-03 00:00:00']);
check(is_array($l) && $l['expires'] === 0 && $l['weekly'] === $w && $l['paused'] === false, 'link: weekly never expires');
check(is_string(casia_link_from_setup(['mode' => 'park', 'parkId' => 12, 'date' => '2026-12-02', 'credits' => 1], 7, 'T', ['start' => '2026-12-02 18:30:00', 'end' => '2026-12-02 22:00:00'])), 'link: park days have no weekly link');
check(!isset(casia_link_from_setup(['mode' => 'park', 'parkId' => 12, 'date' => '2026-12-02', 'credits' => 1], 7, 'T')['weekly']), 'link: ordinary links not weekly');

check(casia_signin_warning(0, 0) === null, 'warning: none without sign-ins');
check(str_contains(casia_signin_warning(2, 0), '2 in the ORK') && str_contains(casia_signin_warning(0, 1), '1 sign-in link request)') && str_contains(casia_signin_warning(1, 3), '1 in the ORK, 3 sign-in link requests'), 'warning: says what exists');
echo "ok\n";
