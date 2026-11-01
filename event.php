<?php
// Remembers which ORK events this site created, because the ORK doesn't record that, and deletes only those.
// Officers only. POST {token, action, ...}: list → {events: [ids]}; created {eventId}; check {eventId} → {warning}; delete {eventId}.
// The record only decides what CASIA offers to delete. The ORK still checks the officer's own grant on every delete.
require __DIR__ . '/server_lib.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

[$in, $userId] = casia_require_officer();
$db = casia_db();
$action = (string)($in['action'] ?? '');

if ($action === 'list') {
  reply(200, ['events' => array_map('intval', $db->query('SELECT event_id FROM casia_event')->fetchAll(PDO::FETCH_COLUMN))]);
}

$eventId = (int)($in['eventId'] ?? 0);
if ($eventId <= 0) reply(400, ['error' => 'No event given.']);

if ($action === 'created') {
  $db->prepare('INSERT IGNORE INTO casia_event (event_id, officer_id, created_at) VALUES (?, ?, ?)')->execute([$eventId, $userId, gmdate('Y-m-d H:i:s')]);
  reply(200, ['saved' => true]);
}

if ($action === 'check' || $action === 'delete') {
  $q = $db->prepare('SELECT event_id FROM casia_event WHERE event_id = ?');
  $q->execute([$eventId]);
  if (!$q->fetch()) reply(403, ['error' => 'This event was not created by this CASIA site, so it can only be deleted in the ORK.']);

  // Every link for the event counts, closed or expired too: its requests exist only in CASIA.
  $q = $db->query('SELECT l.code, l.data, (SELECT COUNT(*) FROM casia_link_request r WHERE r.code = l.code) AS total FROM casia_link l');
  $links = array_filter($q->fetchAll(), fn($row) => casia_link_is_for_event($row['data'], $eventId));

  // The ORK answers an error for an event with no occurrences, so only a missing reply stops here; DeleteEvent refuses if any remain.
  $found = ork('Event/GetEventDetails', ['EventId' => $eventId]);
  if (!is_array($found)) reply(502, ['error' => 'No reply from the ORK (' . $GLOBALS['casia_last_fail'] . '). Nothing was deleted.']);
  $details = $found['CalendarEventDetails'] ?? [];

  $attendance = 0;
  foreach ($details as $d) {
    $n = casia_attendance_count(ork('Report/AttendanceForEvent', ['EventId' => $eventId, 'EventCalendarDetailId' => (int)$d['EventCalendarDetailId']]));
    if ($n === null) reply(502, ['error' => 'Could not check this event for sign-ins (' . $GLOBALS['casia_last_fail'] . '). Nothing was deleted.']);
    $attendance += $n;
  }
  $warning = casia_signin_warning($attendance, array_sum(array_column($links, 'total')));
  if ($action === 'check') reply(200, ['warning' => $warning]);
  if ($warning) reply(409, ['error' => $warning]);

  // CASIA makes one occurrence. More means someone added to it in the ORK, and a partial delete would be hard to undo.
  if (count($details) > 1) reply(409, ['error' => 'This event has more than one occurrence, so it must be deleted in the ORK.']);

  $token = (string)$in['token'];
  if ($details) {
    $r = ork('Event/DeleteEventDetail', ['Token' => $token, 'EventCalendarDetailId' => (int)$details[0]['EventCalendarDetailId']]);
    if (!casia_ork_ok($r)) reply(409, ['error' => 'The ORK refused, and nothing was deleted. (' . casia_ork_error($r) . ')']);
  }
  $r = ork('Event/DeleteEvent', ['Token' => $token, 'EventId' => $eventId]);
  if (!casia_ork_ok($r)) reply(409, ['error' => 'The occurrence was deleted, but the ORK refused to delete the event. Try again, or delete it in the ORK. (' . casia_ork_error($r) . ')']);

  $db->beginTransaction();
  $db->prepare('DELETE FROM casia_event WHERE event_id = ?')->execute([$eventId]);
  $close = $db->prepare('UPDATE casia_link SET closed = 1 WHERE code = ?');
  foreach ($links as $row) $close->execute([$row['code']]);
  $db->commit();
  reply(200, ['deleted' => true]);
}

reply(400, ['error' => 'Unknown action.']);
