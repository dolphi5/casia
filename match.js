// Waiver matching and kingdom guard, shared by app.js (browser) and test.mjs (node).
(function (root) {
  const norm = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

  const answerText = a => norm(a.prettyFormat ||
    (a.answer && typeof a.answer === 'object' ? Object.values(a.answer).join(' ') : a.answer));

  // Returns the first active Jotform submission whose "Amtgard Name" equals the persona
  // or whose participant "Printed Name" equals the player's given + surname.
  function findWaiver(submissions, player) {
    const persona = norm(player.Persona);
    const mundane = norm(`${player.GivenName || ''} ${player.Surname || ''}`);
    return submissions.find(sub => sub.status !== 'DELETED' &&
      Object.values(sub.answers || {}).some(a => {
        const label = norm(a.text);
        const value = answerText(a);
        if (!value) return false;
        if (label.includes('amtgard name')) return persona !== '' && value === persona;
        if (label.includes('participant') && label.includes('printed name')) return mundane !== '' && value === mundane;
        return false;
      })) || null;
  }

  const sameKingdom = (player, kingdomId) =>
    Number(player.KingdomId) > 0 && Number(player.KingdomId) === Number(kingdomId);

  const api = { norm, findWaiver, sameKingdom };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CasiaMatch = api;
})(this);
