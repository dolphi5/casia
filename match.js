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

  const norm = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

  // Bulk-add text: one "Persona,Class[,Credits]" per line; blank lines and # comments skipped.
  // shortcut: a persona containing a comma can't be entered; add quoting if one turns up.
  function parseBulk(text) {
    return String(text).split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => {
      const [persona = '', className = '', credits = ''] = l.split(',').map(x => x.trim());
      return { persona, className, credits: Number(credits) > 0 ? Number(credits) : null };
    });
  }

  // The single search result whose persona matches exactly (ignoring case and spacing), else null.
  function exactPlayer(results, persona) {
    const hits = results.filter(r => norm(r.Persona) === norm(persona));
    return hits.length === 1 ? hits[0] : null;
  }

  const findClass = (classes, name) => classes.find(c => norm(c.ClassName) === norm(name)) || null;

  // ORK lets an officer enter awards only for players whose home park they hold a grant on; kingdom grants cover the
  // kingdom's parks (kingdomParks: { kingdomId: [parkId, …] }). This only greys out the form; ORK still checks.
  function canAward(auths, homeParkId, kingdomParks) {
    const park = Number(homeParkId);
    return park > 0 && auths.some(a => a.Type === 'admin' ||
      (a.Type === 'Park' && Number(a.Id) === park) ||
      (a.Type === 'Kingdom' && (kingdomParks[a.Id] || []).some(id => Number(id) === park)));
  }

  // Next ladder level: the player's highest rank of this award + 1, capped at 10.
  function nextRank(playerAwards, awardId) {
    const ranks = playerAwards.filter(a => Number(a.AwardId) === Number(awardId)).map(a => Number(a.Rank) || 0);
    return Math.min(10, Math.max(0, ...ranks) + 1);
  }

  const api = { sameKingdom, officerPark, parseBulk, exactPlayer, findClass, canAward, nextRank };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CasiaMatch = api;
})(this);
