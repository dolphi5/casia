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

// The admin email for a persona-only match: [subject, body]. Nothing from the waiver itself: its Amtgard Name is the
// persona looked up, and its printed (legal) name is never sent. No mundane names at all, from the ORK either (Mark, 2026-12-15). Line breaks are stripped from the device's text.
function casia_waiver_alert_mail($site, array $lookup, $mundaneId, $officerId, $now) {
  $line = fn($v) => trim(preg_replace('/[\r\n]+/', ' ', is_scalar($v) ? (string)$v : ''));
  $persona = $line($lookup['persona'] ?? '');
  $subject = "CASIA ($site): waiver matched by persona only - " . ($persona === '' ? '(no persona)' : $persona);
  $profile = fn($id) => $id > 0 ? "https://ork.amtgard.com/orkui/index.php?Route=Player/profile/$id" : '(not sent)';
  $body = implode("\n", [
    'Matched by persona only (no surname in the ORK); ORK flag not changed, check and set it by hand.',
    '',
    'Lookup (as the kiosk sent it):',
    '  Persona: ' . $persona . ' (a waiver has this Amtgard Name)',
    '  When: ' . $now,
    '',
    'Player:',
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

// Offline mode's download: the same rule for a whole roster at once, indexed so thousands of players don't each scan
// every waiver. Returns [mundaneId => 'ok' | 'unconfirmed'] (unconfirmed: persona-only), only for players with a waiver.
function casia_find_waivers(array $rows, array $players, $key) {
  $printed = $amtgard = [];
  foreach ($rows as $r) {
    if ($r['printed'] !== '') $printed[$r['printed']] ??= $r;
    if ($r['amtgard'] !== '') $amtgard[$r['amtgard']][] = $r;
  }
  $found = [];
  foreach ($players as $p) {
    if (!is_array($p) || (int)($p['mundaneId'] ?? 0) <= 0) continue;
    $hit = null;
    $mundane = casia_name_hash(casia_norm(($p['given'] ?? '') . ' ' . ($p['surname'] ?? '')), $key);
    if ($mundane !== '' && isset($printed[$mundane])) $hit = 'ok';
    else {
      $surname = casia_name_hash(casia_norm($p['surname'] ?? ''), $key);
      foreach ($amtgard[casia_name_hash(casia_norm($p['persona'] ?? ''), $key)] ?? [] as $r) {
        if ($surname === '') { $hit = 'unconfirmed'; break; }
        if (in_array($surname, $r['ends'] ?? [], true)) { $hit = 'ok'; break; }
      }
    }
    if ($hit) $found[(int)$p['mundaneId']] = $hit;
  }
  return $found;
}
