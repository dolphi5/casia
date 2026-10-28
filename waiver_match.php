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
function casia_find_waiver(array $submissions, array $player) {
  $persona = casia_norm($player['persona'] ?? '');
  $mundane = casia_norm(($player['given'] ?? '') . ' ' . ($player['surname'] ?? ''));
  foreach ($submissions as $sub) {
    if (($sub['status'] ?? '') === 'DELETED') continue;
    foreach ($sub['answers'] ?? [] as $a) {
      $label = casia_norm($a['text'] ?? '');
      $value = casia_answer_text($a);
      if ($value === '') continue;
      if (str_contains($label, 'amtgard name')) {
        if ($persona !== '' && $value === $persona) return $sub;
      } elseif (str_contains($label, 'participant') && str_contains($label, 'printed name')) {
        if ($mundane !== '' && $value === $mundane) return $sub;
      }
    }
  }
  return null;
}
