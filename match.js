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

  // "10/4/2026 14:13:59" to "2026-10-04"; null if it isn't a real date, so a bad row stays an unmatched persona rather than a wrong credit.
  function sheetDate(cell) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(\s|$)/.exec(cell);
    if (!m) return null;
    const d = new Date(Date.UTC(m[3], m[1] - 1, m[2]));
    return d.getUTCMonth() === m[1] - 1 && d.getUTCDate() === Number(m[2]) ? d.toISOString().slice(0, 10) : null;
  }

  // Bulk-add text: one "Persona,Class[,Credits]" per line; blank lines and # comments skipped.
  // Google Sheet rows also work: Timestamp, Name, Persona, Class, Park, split by tabs, commas or 2+ spaces. They carry their own date.
  // shortcut: a persona containing a comma can't be entered; add quoting if one turns up.
  function parseBulk(text) {
    return String(text).split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#') && !/^timestamp\b/i.test(l)).map(l => {
      const date = sheetDate(l);
      if (date) {
        const cells = l.split(/\t|,| {2,}/).map(x => x.trim());
        return { persona: cells[2] || '', className: cells[3] || '', credits: null, date };
      }
      const [persona = '', className = '', credits = ''] = l.split(',').map(x => x.trim());
      return { persona, className, credits: Number(credits) > 0 ? Number(credits) : null };
    });
  }

  // The single search result whose persona matches exactly (ignoring case and spacing), else null.
  function exactPlayer(results, persona) {
    const hits = results.filter(r => norm(r.Persona) === norm(persona));
    return hits.length === 1 ? hits[0] : null;
  }

  const words = s => norm(s).replace(/['’`]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
  // 0: same words as the persona. 1: its words appear in a row, so "Bremen" fits "Sir Bremen" and "Voce" fits "Voce Satana". 2: no fit.
  function nameFit(persona, term) {
    const a = words(persona), t = words(term);
    if (!t.length || !a.some((_, i) => t.every((w, j) => a[i + j] === w))) return 2;
    return a.length === t.length ? 0 : 1;
  }
  // 0: the officer's park. 1: the officer's kingdom. 2: elsewhere.
  const nearness = (r, parkId, kingdomId) =>
    Number(r.ParkId) === Number(parkId) ? 0 : Number(r.KingdomId) === Number(kingdomId) ? 1 : 2;

  // Search results for Bulk add: nearest to the officer first, then the best name fit.
  const rankPlayers = (results, term, parkId, kingdomId) => [...results].sort((x, y) =>
    nearness(x, parkId, kingdomId) - nearness(y, parkId, kingdomId) || nameFit(x.Persona, term) - nameFit(y.Persona, term));

  // The player to pre-select in Bulk add, else null. A closer player beats a better spelling; a tie is left for the officer to choose.
  function bestPlayer(results, term, parkId, kingdomId) {
    const [top, next] = rankPlayers(results, term, parkId, kingdomId).filter(r => nameFit(r.Persona, term) < 2);
    const tied = next && nearness(next, parkId, kingdomId) === nearness(top, parkId, kingdomId) && nameFit(next.Persona, term) === nameFit(top.Persona, term);
    return top && !tied ? top : null;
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

  // Copied from the ORK's class.Award.php (no service call exposes them).
  // shortcut: these go stale if the ORK adds a ladder; re-copy GetLadderMasterMap and pseudoLadderKingdomAwardIds then.
  const LADDER_MASTER = { 21: 1, 22: 2, 23: 3, 24: 4, 25: 5, 26: 6, 27: 12, 28: 7, 29: 9, 30: 8, 32: 10, 33: 11, 239: 240, 243: 244 };
  const KINGDOM_LADDERS = [7067, 7249, 6628, 5813, 6045, 6050, 6430, 6283, 7055, 6403, 6297, 7273, 7070, 6311, 6310, 7277, 6411, 6771, 6577, 94, 7084, 6171, 6574, 7254, 7513];
  const ZODIAC = 30, CUSTOM_BASE = 94, MASTER_MIN_LEVEL = 9;
  const TITLE_GROUPS = ['Knighthoods', 'Masterhoods', 'Paragons', 'Noble Titles', 'Associate Titles', 'Other Titles'];

  // Canonical awards match across kingdoms by AwardId; kingdom-made ones have no real base award, so use their own id.
  function sameAward(held, w) {
    const id = Number(w.AwardId);
    return id > 0 && id !== CUSTOM_BASE ? Number(held.AwardId) === id : Number(held.KingdomAwardId) === Number(w.KingdomAwardId);
  }
  const isLadder = w => Number(w.IsLadder) === 1 || KINGDOM_LADDERS.includes(Number(w.KingdomAwardId));
  const isCustomAward = w => ['Custom Award', 'Custom Title'].includes(w.KingdomAwardName) || ['Custom Award', 'Custom Title'].includes(w.AwardName);
  const heldLevel = (held, w) => Math.max(0, ...held.filter(h => sameAward(h, w)).map(h => Number(h.Rank) || 0));

  // Levels that can still be given: above the highest held, up to the ladder's top.
  function levelChoices(held, w) {
    const levels = [];
    for (let n = heldLevel(held, w) + 1; n <= (Number(w.AwardId) === ZODIAC ? 12 : 10); n++) levels.push(n);
    return levels;
  }

  // A Master title needs level 9 of its ladder, and isn't offered again once held. Other awards are always offered.
  function masterAllowed(held, w) {
    const master = Number(w.AwardId);
    const ladder = Object.keys(LADDER_MASTER).find(k => LADDER_MASTER[k] === master);
    if (!ladder) return true;
    if (held.some(h => Number(h.AwardId) === master)) return false;
    return held.some(h => Number(h.AwardId) === Number(ladder) && Number(h.Rank) >= MASTER_MIN_LEVEL);
  }

  // The newest award this would repeat: same level on a ladder, otherwise any earlier award of the same kind.
  function duplicateOf(held, w, rank) {
    const same = held.filter(h => sameAward(h, w) && (!isLadder(w) || Number(h.Rank) === Number(rank)));
    return same.reduce((newest, h) => (!newest || String(h.Date) > String(newest.Date) ? h : newest), null);
  }

  // Title group, following the ORK's own dropdown groups; '' means it belongs in the Award column.
  function titleGroup(w) {
    const name = w.KingdomAwardName, peerage = w.Peerage, cls = Number(w.TitleClass) || 0, title = Number(w.IsTitle) === 1;
    if (isLadder(w) || name === 'Weaponmaster') return '';
    if (name === 'Defender' || name === 'Master') return 'Noble Titles';
    if (peerage === 'Knight') return 'Knighthoods';
    if (peerage === 'Paragon') return 'Paragons';
    if (peerage === 'Master' || (title && cls === 10)) return 'Masterhoods';
    if (['Squire', 'Man-At-Arms', 'Page', 'Lords-Page'].includes(peerage) || name === 'Apprentice') return 'Associate Titles';
    if ((title && cls >= 30) || name === 'Esquire') return 'Noble Titles';
    return title ? 'Other Titles' : '';
  }

  // "2 credits to go until level 3." when 1 or 2 credits from the next level, otherwise ''. Same thresholds as jsork's levelForCredits.
  function nearLevelText(credits) {
    const at = [5, 12, 21, 34, 53];
    const i = at.findIndex(n => credits < n);
    const left = at[i] - credits;
    return i >= 0 && left <= 2 ? `${left} credit${left === 1 ? '' : 's'} to go until level ${i + 2}.` : '';
  }

  // "Chrome on Windows" from a browser's user-agent string; iPhone/iPad come first because they also claim "Mac OS X".
  function deviceLabel(ua) {
    const first = pairs => (pairs.find(([re]) => re.test(ua)) || [null, 'Unknown'])[1];
    return first([[/Edg/, 'Edge'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) + ' on ' +
      first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/Linux/, 'Linux']]);
  }

  // Personas and notes come from players, so a leading = + - @ is quoted to stop spreadsheets running it as a formula.
  function toCsv(headers, rows) {
    const cell = v => {
      const s = String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&");
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [headers, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  // Does this form-encoded ORK request carry a session token or password? Those must not travel in a URL.
  const carriesSecret = data => /(^|&)(Token|request%5B(Token|Password)%5D)=/.test(String(data ?? ''));

  // Event/CreateEventDetails fields for a recurring event's next occurrence: a copy of the latest one (an Event/GetEventDetails
  // entry) moved to `date` ("YYYY-MM-DD"), keeping how many days it spans (6:30 PM to midnight the next day stays that).
  // No earlier occurrence: all day. ORK times are "YYYY-MM-DD HH:MM:SS".
  function occurrenceOn(date, latest) {
    const day = (d, add) => new Date(Date.parse(d + 'T00:00Z') + add * 864e5).toISOString().slice(0, 10);
    if (!latest) return { EventStart: date + ' 00:00:00', EventEnd: date + ' 23:59:00', Description: '' };
    const start = latest.EventStart, end = latest.EventEnd > start ? latest.EventEnd : start;
    const span = Math.round((Date.parse(end.slice(0, 10) + 'T00:00Z') - Date.parse(start.slice(0, 10) + 'T00:00Z')) / 864e5);
    // GetEventDetails says MapURL; CreateEventDetails reads MapUrl. Empty values are left out, so the ORK keeps its defaults.
    const copy = { ...latest, MapUrl: latest.MapURL };
    const keep = ['AtParkId', 'Price', 'Description', 'Url', 'UrlName', 'Address', 'Province', 'PostalCode', 'City', 'Country', 'MapUrl', 'MapUrlName'];
    return { Description: '', ...Object.fromEntries(keep.filter(k => copy[k] != null && copy[k] !== '').map(k => [k, copy[k]])),
      EventStart: date + start.slice(10), EventEnd: day(date, span) + end.slice(10) };
  }

  const api = { sameKingdom, officerPark, parseBulk, exactPlayer, rankPlayers, bestPlayer, findClass, canAward, TITLE_GROUPS, isLadder, isCustomAward, levelChoices, masterAllowed, duplicateOf, titleGroup, nearLevelText, deviceLabel, toCsv, carriesSecret, occurrenceOn };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CasiaMatch = api;
})(this);
