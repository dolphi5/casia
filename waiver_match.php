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

// Jotform submissions cut down to what matching needs, keyed by submission id; deleted ones are dropped.
// ork is the "Ork Profile" answer as typed; orkQid is that question's id, for writing a link back.
function casia_waiver_rows(array $submissions) {
  $rows = [];
  foreach ($submissions as $sub) {
    if (($sub['status'] ?? '') === 'DELETED') continue;
    $row = ['id' => (string)($sub['id'] ?? ''), 'amtgard' => '', 'printed' => '', 'ork' => '', 'orkQid' => ''];
    foreach ($sub['answers'] ?? [] as $qid => $a) {
      $label = casia_norm($a['text'] ?? '');
      if (str_contains($label, 'amtgard name')) $row['amtgard'] = casia_answer_text($a);
      elseif (str_contains($label, 'participant') && str_contains($label, 'printed name')) $row['printed'] = casia_answer_text($a);
      elseif (str_contains($label, 'ork profile')) {
        $row['ork'] = is_string($a['answer'] ?? null) ? trim($a['answer']) : '';
        $row['orkQid'] = (string)$qid;
      }
    }
    $rows[$row['id']] = $row;
  }
  return $rows;
}

// The "Ork Profile" question id. Jotform may leave an empty answer out of a submission, so take it from any row.
function casia_ork_qid(array $rows) {
  foreach ($rows as $r) if (($r['orkQid'] ?? '') !== '') return $r['orkQid'];
  return '';
}

// Returns the first row (from casia_waiver_rows) matching the player (keys persona, given, surname), or null.
// Personas aren't unique, so a persona match also needs the printed name to end in the player's surname,
// unless the ORK gave no surname.
function casia_find_waiver(array $rows, array $player) {
  $persona = casia_norm($player['persona'] ?? '');
  $surname = casia_norm($player['surname'] ?? '');
  $mundane = casia_norm(($player['given'] ?? '') . ' ' . ($player['surname'] ?? ''));
  foreach ($rows as $r) {
    if ($mundane !== '' && $r['printed'] === $mundane) return $r;
    if ($persona !== '' && $r['amtgard'] === $persona && ($surname === '' || str_ends_with(' ' . $r['printed'], ' ' . $surname))) return $r;
  }
  return null;
}
