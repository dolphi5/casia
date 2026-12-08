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

// Returns the first active submission matching the player (keys persona, given, surname), or null.
// Personas aren't unique, so a persona match also needs the printed name to end in the player's surname,
// unless the ORK gave no surname.
function casia_find_waiver(array $submissions, array $player) {
  $persona = casia_norm($player['persona'] ?? '');
  $surname = casia_norm($player['surname'] ?? '');
  $mundane = casia_norm(($player['given'] ?? '') . ' ' . ($player['surname'] ?? ''));
  foreach ($submissions as $sub) {
    if (($sub['status'] ?? '') === 'DELETED') continue;
    $amtgard = $printed = '';
    foreach ($sub['answers'] ?? [] as $a) {
      $label = casia_norm($a['text'] ?? '');
      if (str_contains($label, 'amtgard name')) $amtgard = casia_answer_text($a);
      elseif (str_contains($label, 'participant') && str_contains($label, 'printed name')) $printed = casia_answer_text($a);
    }
    if ($mundane !== '' && $printed === $mundane) return $sub;
    if ($persona !== '' && $amtgard === $persona && ($surname === '' || str_ends_with(' ' . $printed, ' ' . $surname))) return $sub;
  }
  return null;
}
