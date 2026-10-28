// Kingdom guard and officer defaults, shared by app.js (browser) and test.mjs (node). Waiver matching lives in waiver_match.php.
(function (root) {
  const sameKingdom = (player, kingdomId) =>
    Number(player.KingdomId) > 0 && Number(player.KingdomId) === Number(kingdomId);

  // Park-only officers (no Kingdom or admin grant) get their park, preferring their home park; everyone else gets null and uses Setup.
  function officerPark(auths, homeParkId) {
    if (auths.some(a => a.Type === 'Kingdom' || a.Type === 'admin')) return null;
    const parks = auths.filter(a => a.Type === 'Park').map(a => Number(a.Id));
    return parks.includes(Number(homeParkId)) ? Number(homeParkId) : parks[0] || null;
  }

  const api = { sameKingdom, officerPark };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CasiaMatch = api;
})(this);
