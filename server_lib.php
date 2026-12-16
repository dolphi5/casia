<?php
// Shared by waiver.php and log.php: ORK calls and the officer check. Defines functions only.
const ORK = 'https://ork.amtgard.com/orkservice/Json/index.php';
// Polaris time, so a link "open until the end of the next day" ends at local midnight, not 6 pm (UTC midnight).
date_default_timezone_set('America/Chicago');

function reply($code, $body) {
  http_response_code($code);
  echo json_encode($body);
  exit;
}

// Last non-JSON reply, so errors can say what actually came back (HTTP status / curl error).
$GLOBALS['casia_last_fail'] = '';

// casia-config.php sits one folder ABOVE the web root and holds only keys, never data (that folder isn't backed up):
// <?php return ['ork_key' => '...', 'jotform_key' => '...', 'kingdom_id' => 0, 'db_name' => '...', 'db_user' => '...', 'db_pass' => '...'];
function casia_config() {
  $config = @include dirname(__DIR__) . '/casia-config.php';
  return is_array($config) ? $config : [];
}

// This site's MySQL database (test and live each have their own). Tables are created on first use.
// $reconnect opens a new connection, for after slow outside calls during which the host may drop an idle one.
function casia_db($reconnect = false) {
  static $db = null;
  if ($db && !$reconnect) return $db;
  $c = casia_config();
  if (empty($c['db_name']) || empty($c['db_user']) || !isset($c['db_pass'])) reply(500, ['error' => 'Server not set up: database settings are missing from casia-config.php.']);
  // Database errors go to the server's error log; the browser gets a plain message. An open transaction rolls back on exit.
  set_exception_handler(function ($e) {
    error_log('CASIA: ' . $e->getMessage());
    // MySQL's own error number (e.g. 2006) says more than the SQLSTATE (often just HY000).
    $code = $e instanceof PDOException && !empty($e->errorInfo[1]) ? $e->errorInfo[1] : $e->getCode();
    reply(500, ['error' => 'The CASIA database is not available. Please try again. (code ' . $code . ')']);
  });
  $db = new PDO('mysql:host=localhost;dbname=' . $c['db_name'] . ';charset=utf8mb4', $c['db_user'], $c['db_pass'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES => false]);
  $table = ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
  $db->exec('CREATE TABLE IF NOT EXISTS casia_log (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, logged_at DATETIME NOT NULL,
    officer_id INT NOT NULL, officer VARCHAR(100) NOT NULL, device_at VARCHAR(40) NOT NULL, type VARCHAR(40) NOT NULL,
    persona VARCHAR(100) NOT NULL, mundane_id INT NOT NULL, detail VARCHAR(500) NOT NULL)' . $table);
  // Added after the first test-site table was created.
  if (!$db->query("SHOW COLUMNS FROM casia_log LIKE 'device'")->fetch()) $db->exec("ALTER TABLE casia_log ADD device VARCHAR(100) NOT NULL DEFAULT ''");
  $db->exec('CREATE TABLE IF NOT EXISTS casia_link (code CHAR(24) PRIMARY KEY, officer_id INT NOT NULL, expires BIGINT NOT NULL,
    closed TINYINT NOT NULL DEFAULT 0, data TEXT NOT NULL, INDEX (officer_id))' . $table);
  $db->exec('CREATE TABLE IF NOT EXISTS casia_link_request (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, code CHAR(24) NOT NULL,
    mundane_id INT NOT NULL, data TEXT NOT NULL, night CHAR(10) NOT NULL DEFAULT \'\', UNIQUE (code, mundane_id, night))' . $table);
  // Weekly links (added later): one request per player per night ('' for ordinary links), replacing the unnamed (code, mundane_id) key.
  if (!$db->query("SHOW COLUMNS FROM casia_link_request LIKE 'night'")->fetch()) {
    $old = $db->query("SHOW INDEX FROM casia_link_request WHERE Non_unique = 0 AND Key_name <> 'PRIMARY'")->fetch()['Key_name'];
    $db->exec("ALTER TABLE casia_link_request ADD night CHAR(10) NOT NULL DEFAULT '', DROP INDEX `$old`, ADD UNIQUE (code, mundane_id, night)");
  }
  $db->exec('CREATE TABLE IF NOT EXISTS casia_event (event_id INT PRIMARY KEY, officer_id INT NOT NULL, created_at DATETIME NOT NULL)' . $table);
  // One row: the day's copy of the Jotform waivers (id and names only) for waiver.php.
  $db->exec('CREATE TABLE IF NOT EXISTS casia_waiver_cache (id TINYINT PRIMARY KEY, loaded_on DATE NOT NULL, data MEDIUMTEXT NOT NULL)' . $table);
  // Persona-only waiver matches already emailed to the admin (waiver.php), so each player and waiver is sent once.
  $db->exec('CREATE TABLE IF NOT EXISTS casia_waiver_alert (mundane_id INT NOT NULL, submission_id VARCHAR(32) NOT NULL,
    sent_at DATETIME NOT NULL, PRIMARY KEY (mundane_id, submission_id))' . $table);
  return $db;
}

function casia_ork_ok($r) {
  $s = is_array($r) ? ($r['Status'] ?? null) : null;
  return $s === 0 || $s === true || (is_array($s) && ($s['Status'] ?? null) === 0);
}

function casia_ork_error($r) {
  if (!is_array($r)) return 'no reply from the ORK: ' . $GLOBALS['casia_last_fail'];
  $s = is_array($r['Status'] ?? null) ? $r['Status'] : $r;
  return $s['Detail'] ?? $s['Error'] ?? 'unknown error';
}

// Rows in a Report/AttendanceForEvent reply, or null for no reply. The ORK answers an error status when there are no
// rows, the same as for a failed query, so that counts as 0; DeleteEventDetail's own attendance check still applies.
function casia_attendance_count($r) {
  return is_array($r) ? count($r['Attendance'] ?? []) : null;
}

// The warning that stops a delete, or null if the event has no sign-ins.
function casia_signin_warning($attendance, $requests) {
  $parts = array_filter([
    $attendance ? "$attendance in the ORK" : '',
    $requests ? "$requests sign-in link request" . ($requests === 1 ? '' : 's') : '',
  ]);
  return $parts ? 'Not deleted: this event has sign-ins (' . implode(', ', $parts) . ').' : null;
}

// Is this stored casia_link.data a link for that ORK event?
function casia_link_is_for_event($data, $eventId) {
  $link = json_decode($data, true);
  return (int)($link['setup']['eventId'] ?? 0) === $eventId;
}

function get_json($url, $options = []) {
  $ch = curl_init($url);
  curl_setopt_array($ch, $options + [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
  $body = curl_exec($ch);
  $json = json_decode((string)$body, true);
  if (!is_array($json)) {
    $GLOBALS['casia_last_fail'] = 'HTTP ' . curl_getinfo($ch, CURLINFO_RESPONSE_CODE) . (curl_errno($ch) ? ', ' . curl_error($ch) : '');
  }
  return $json;
}

// The key gets past ORK's bot filter (it isn't a login). POST keeps session tokens out of URLs and server logs, as ORK requires.
function ork($call, $request) {
  $key = casia_config()['ork_key'] ?? '';
  if ($key === '') reply(500, ['error' => 'Server not set up: ork_key is missing from casia-config.php.']);
  return get_json(ORK, [
    CURLOPT_POSTFIELDS => http_build_query(['call' => $call, 'request' => $request]),
    CURLOPT_HTTPHEADER => ['X-Ork-Key: ' . $key, 'X-ORK-Client: CASIA/1.0'],
    CURLOPT_USERAGENT => 'CASIA/1.0 (+https://casia-polaris.com; admin@casia-polaris.com)',
  ]);
}

// Does one of these ORK grants (Authorization/GetAuthorizations: Type, Id) cover this site's kingdom?
// ORK admins count; event and unit grants don't.
function casia_kingdom_officer($auths, $kingdomId, $parkIds) {
  foreach ($auths as $a) {
    $type = $a['Type'] ?? '';
    $id = (int)($a['Id'] ?? 0);
    if ($type === 'admin' || ($type === 'Kingdom' && $id === $kingdomId) || ($type === 'Park' && in_array($id, $parkIds, true))) return true;
  }
  return false;
}

// Reads the JSON POST body and stops with 401/403 unless its token is a live ORK session of an officer of
// this site's kingdom (kingdom_id in casia-config.php) or one of its parks. Returns [body, ORK user id].
function casia_require_officer() {
  $kingdomId = (int)(casia_config()['kingdom_id'] ?? 0);
  if ($kingdomId <= 0) reply(500, ['error' => 'Server not set up: kingdom_id is missing from casia-config.php.']);
  $in = json_decode(file_get_contents('php://input'), true);
  if (!is_array($in) || !is_string($in['token'] ?? null) || $in['token'] === '') reply(401, ['error' => 'Not signed in to the ORK.']);
  $me = ork('Authorization/WhoAmI', ['Token' => (string)$in['token']]);
  $userId = (int)($me['UserId'] ?? 0);
  if ($userId <= 0) reply(401, ['error' => 'ORK session not accepted: ' . ($me['Status']['Error'] ?? $me['Status']['Detail'] ?? 'no reply from the ORK (' . $GLOBALS['casia_last_fail'] . ')')]);
  $auth = ork('Authorization/GetAuthorizations', ['MundaneId' => $userId]);
  $auths = array_values((array)($auth['Authorizations'] ?? []));
  $parkIds = [];
  // The park list costs one more ORK call, so only park officers pay it.
  if (array_filter($auths, fn($a) => ($a['Type'] ?? '') === 'Park')) {
    $parks = ork('Kingdom/GetParks', ['KingdomId' => $kingdomId]);
    if (!is_array($parks)) reply(502, ['error' => 'No reply from the ORK (' . $GLOBALS['casia_last_fail'] . ').']);
    $parkIds = array_map(fn($p) => (int)($p['ParkId'] ?? 0), array_values((array)($parks['Parks'] ?? [])));
  }
  if (!casia_kingdom_officer($auths, $kingdomId, $parkIds)) reply(403, ['error' => 'This ORK account has no officer authorization for this kingdom.']);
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
    'device' => $text($e['device'] ?? '', 100),
  ];
}

// A weekly link's window, from its template occurrence's ORK times ("YYYY-MM-DD HH:MM:SS"): that weekday and start
// time every week, for the same length. Returns an error string if unusable.
function casia_weekly_from($start, $end) {
  $s = is_string($start) ? strtotime($start) : false;
  $e = is_string($end) ? strtotime($end) : false;
  if (!$s) return 'The occurrence has no start time.';
  $minutes = $e && $e > $s ? intdiv($e - $s, 60) : 0;
  if ($minutes < 1 || $minutes > 1440) return 'A weekly link needs an occurrence from 1 minute to 24 hours long. Set its end time in the ORK.';
  return ['day' => (int)date('w', $s), 'start' => date('H:i', $s), 'minutes' => $minutes];
}

// The night ("YYYY-MM-DD") whose weekly window is open at $now, or null. A window can run past midnight, so yesterday's counts too.
function casia_weekly_night($w, $now) {
  foreach ([0, -1] as $back) {
    $day = date('Y-m-d', strtotime("$back days", $now));
    if ((int)date('w', strtotime($day)) !== $w['day']) continue;
    $open = strtotime("$day {$w['start']}");
    if ($now >= $open && $now < $open + $w['minutes'] * 60) return $day;
  }
  return null;
}

// "Wednesdays at 6:30 PM"
function casia_weekly_text($w) {
  return date('l', strtotime("Sunday +{$w['day']} days")) . 's at ' . date('g:i A', strtotime($w['start']));
}

// A self sign-in link for one setup, as stored by signin.php; returns an error string for a bad setup.
// Open until the end of the setup day plus one day (park) or three (an event's later days), server time.
// With $weekly (the occurrence's EventStart and EventEnd) it never expires and is open only in its weekly window.
function casia_link_from_setup($s, $userId, $now, $weekly = null) {
  if (!is_array($s) || !in_array($s['mode'] ?? '', ['park', 'event'], true)) return 'Setup must be a park day or an event.';
  $date = is_string($s['date'] ?? null) ? $s['date'] : '';
  if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !strtotime($date)) return 'Setup has no valid date.';
  $credits = (int)($s['credits'] ?? 0);
  if ($credits < 1 || $credits > 10) return 'Credits must be 1 to 10.';
  $event = $s['mode'] === 'event';
  $setup = ['mode' => $s['mode'], 'parkId' => (int)($s['parkId'] ?? 0), 'eventId' => (int)($s['eventId'] ?? 0),
    'detailId' => (int)($s['detailId'] ?? 0), 'date' => $date, 'credits' => $credits];
  if ($event ? $setup['detailId'] <= 0 : $setup['parkId'] <= 0) return 'Setup has no ' . ($event ? 'event occurrence.' : 'park.');
  if ($weekly !== null) {
    if (!$event) return 'Only an event can have a weekly link.';
    $weekly = casia_weekly_from($weekly['start'] ?? null, $weekly['end'] ?? null);
    if (is_string($weekly)) return $weekly;
  }
  return [
    'officerId' => $userId,
    'created' => $now,
    // 0: never (weekly). Otherwise calendar days, so DST changes don't shift it.
    'expires' => $weekly ? 0 : strtotime($date . ' 23:59:59 +' . ($event ? 3 : 1) . ' days'),
    'label' => mb_substr(trim(is_scalar($s['label'] ?? null) ? (string)$s['label'] : ''), 0, 200),
    'setup' => $setup,
    'closed' => false,
  ] + ($weekly ? ['weekly' => $weekly, 'paused' => false] : []);
}

// One player's sign-in request from a link, as stored; returns an error string if it isn't usable.
function casia_signin_request($in, $now) {
  $text = fn($v) => mb_substr(trim(is_scalar($v) ? (string)$v : ''), 0, 100);
  $r = ['at' => $now, 'mundaneId' => (int)($in['mundaneId'] ?? 0), 'persona' => $text($in['persona'] ?? ''),
    'classId' => (int)($in['classId'] ?? 0), 'className' => $text($in['className'] ?? '')];
  return $r['mundaneId'] > 0 && $r['classId'] > 0 && $r['persona'] !== '' ? $r : 'Pick your name and a class.';
}
