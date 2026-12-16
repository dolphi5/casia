<?php
// Waiver matching for waiver.php: "Amtgard Name" = persona, or participant "Printed Name" = given + surname.
// Parent/guardian names are ignored.

function casia_norm($s) {
  return trim(preg_replace('/\s+/u', ' ', mb_strtolower((string)$s, 'UTF-8')));
}

function casia_answer_text($a) {
  if (!empty($a['prettyFormat'])) return casia_norm($a['prettyFormat']);
  $answer = $a['answer'] ?? '';
  return casia_norm(is_array($answer) ? implode(' ', $answer) : $answer);
}

// Names are kept only as keyed hashes, so the cache in the database never pairs a persona with a legal name in
// readable form. The key lives in casia-config.php, outside the database, so a database copy alone can't be
// tested against guessed names either. A blank name hashes to '' and never matches.
function casia_name_hash($normalised, $key) {
  return $normalised === '' ? '' : substr(hash_hmac('sha256', $normalised, $key), 0, 32);
}

// Jotform submissions cut down to what matching needs, keyed by submission id; deleted ones are dropped.
// Each row: id, amtgard (hash), printed (hash), ends (hashes of the printed name's word endings, for the surname check).
function casia_waiver_rows(array $submissions, $key) {
  $rows = [];
  foreach ($submissions as $sub) {
    if (($sub['status'] ?? '') === 'DELETED') continue;
    $amtgard = $printed = '';
    foreach ($sub['answers'] ?? [] as $a) {
      $label = casia_norm($a['text'] ?? '');
      if (str_contains($label, 'amtgard name')) $amtgard = casia_answer_text($a);
      elseif (str_contains($label, 'participant') && str_contains($label, 'printed name')) $printed = casia_answer_text($a);
    }
    $words = $printed === '' ? [] : explode(' ', $printed);
    $ends = [];
    for ($i = 0; $i < count($words); $i++) $ends[] = casia_name_hash(implode(' ', array_slice($words, $i)), $key);
    $id = (string)($sub['id'] ?? '');
    $rows[$id] = ['id' => $id, 'amtgard' => casia_name_hash($amtgard, $key), 'printed' => casia_name_hash($printed, $key), 'ends' => $ends];
  }
  return $rows;
}

// The Amtgard Name a Jotform submission gave, as typed (not lowercased), for the admin email.
function casia_waiver_amtgard_name(array $submission) {
  foreach ($submission['answers'] ?? [] as $a) {
    if (str_contains(casia_norm($a['text'] ?? ''), 'amtgard name')) {
      $answer = $a['prettyFormat'] ?? $a['answer'] ?? '';
      return trim(preg_replace('/\s+/u', ' ', is_array($answer) ? implode(' ', $answer) : (string)$answer));
    }
  }
  return '';
}

// The admin email for a persona-only match: [subject, body]. Only the waiver's Amtgard Name and date are included,
// never its printed (legal) name (Mark, 2026-12-15). Line breaks are stripped from the device's text.
function casia_waiver_alert_mail($site, array $lookup, array $waiver, $mundaneId, $officerId, $now) {
  $line = fn($v) => trim(preg_replace('/[\r\n]+/', ' ', is_scalar($v) ? (string)$v : ''));
  $persona = $line($lookup['persona'] ?? '');
  $subject = "CASIA ($site): waiver matched by persona only - " . ($persona === '' ? '(no persona)' : $persona);
  $profile = fn($id) => $id > 0 ? "https://ork.amtgard.com/orkui/index.php?Route=Player/profile/$id" : '(not sent)';
  $body = implode("\n", [
    'Matched by persona only (no surname in the ORK); ORK flag not changed, check and set it by hand.',
    '',
    'Lookup (as the kiosk sent it):',
    '  Persona: ' . $persona,
    '  First name: ' . $line($lookup['given'] ?? ''),
    '  Surname: ' . $line($lookup['surname'] ?? ''),
    '  When: ' . $now,
    '',
    'Matched waiver:',
    '  Amtgard Name: ' . ($line($waiver['amtgard'] ?? '') ?: '(not read)'),
    '  Submitted: ' . ($line($waiver['date'] ?? '') ?: '(not read)'),
    '',
    'Player:',
    '  Mundane ID: ' . ($mundaneId > 0 ? $mundaneId : '(not sent)'),
    '  ORK profile: ' . $profile($mundaneId),
    '',
    'Officer at the kiosk:',
    '  ORK profile: ' . $profile($officerId),
    '',
    "Site: $site",
  ]);
  return [$line($subject), $body];
}

// Returns the first row (from casia_waiver_rows) matching the player (keys persona, given, surname), or null.
// Personas aren't unique, so a persona match also needs the printed name to end in the player's surname,
// unless the ORK gave no surname. That persona-only match is marked personaOnly: it may be someone else's waiver,
// so the kiosk must not set the ORK flag from it.
function casia_find_waiver(array $rows, array $player, $key) {
  $persona = casia_name_hash(casia_norm($player['persona'] ?? ''), $key);
  $surname = casia_name_hash(casia_norm($player['surname'] ?? ''), $key);
  $mundane = casia_name_hash(casia_norm(($player['given'] ?? '') . ' ' . ($player['surname'] ?? '')), $key);
  foreach ($rows as $r) {
    if ($mundane !== '' && $r['printed'] === $mundane) return $r;
    if ($persona !== '' && $r['amtgard'] === $persona && ($surname === '' || in_array($surname, $r['ends'] ?? [], true))) {
      return $r + ['personaOnly' => $surname === ''];
    }
  }
  return null;
}
