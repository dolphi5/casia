// Run: node test.mjs   (waiver matching: php test-waiver.php)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { sameKingdom, officerPark, parseBulk, exactPlayer, rankPlayers, bestPlayer, findClass, nearLevelText, deviceLabel, toCsv, carriesSecret, occurrenceOn } = createRequire(import.meta.url)('./match.js');

const night = { EventStart: '2026-12-02 18:30:00', EventEnd: '2026-12-03 00:00:00' };
assert.deepEqual(occurrenceOn('2026-12-09', night), { EventStart: '2026-12-09 18:30:00', EventEnd: '2026-12-10 00:00:00', Description: '' }, 'ends at midnight: next day kept');
assert.deepEqual(occurrenceOn('2026-12-31', night), { EventStart: '2026-12-31 18:30:00', EventEnd: '2027-01-01 00:00:00', Description: '' }, 'across the new year');
assert.deepEqual(occurrenceOn('2027-03-14', { EventStart: '2026-12-02 18:30:00', EventEnd: '2026-12-02 23:59:00' }),
  { EventStart: '2027-03-14 18:30:00', EventEnd: '2027-03-14 23:59:00', Description: '' }, 'same-day event, DST day');
assert.deepEqual(occurrenceOn('2026-12-09', { EventStart: '2026-12-02 18:30:00', EventEnd: null }),
  { EventStart: '2026-12-09 18:30:00', EventEnd: '2026-12-09 18:30:00', Description: '' }, 'no end: ends at its start');
assert.deepEqual(occurrenceOn('2026-12-09', undefined), { EventStart: '2026-12-09 00:00:00', EventEnd: '2026-12-09 23:59:00', Description: '' }, 'no earlier occurrence');
assert.deepEqual(occurrenceOn('2026-12-09', { ...night, EventCalendarDetailId: 9843, EventId: 18221, AtParkId: 12, Current: 1, Price: 0,
  Description: 'Weekly', Url: '', City: 'Rochester', MapURL: 'https://maps/x', Address: null, Modified: 'x' }),
  { AtParkId: 12, Price: 0, Description: 'Weekly', City: 'Rochester', MapUrl: 'https://maps/x', EventStart: '2026-12-09 18:30:00', EventEnd: '2026-12-10 00:00:00' },
  'copies place, price and links; not ids or blanks; MapURL sent as MapUrl');

assert.equal(nearLevelText(2), '', '3 credits away: nothing');
assert.equal(nearLevelText(3), '2 credits to go until level 2.');
assert.equal(nearLevelText(4), '1 credit to go until level 2.', 'singular');
assert.equal(nearLevelText(5), '', 'just reached a level');
assert.equal(nearLevelText(52), '1 credit to go until level 6.', 'last threshold');
assert.equal(nearLevelText(53), '', 'level 6 is the top');

assert.deepEqual(parseBulk('Kismit,Healer\r\n\n# note\n  Bayrd , Wizard , 3 \nLonely'), [
  { persona: 'Kismit', className: 'Healer', credits: null },
  { persona: 'Bayrd', className: 'Wizard', credits: 3 },
  { persona: 'Lonely', className: '', credits: null },
], 'bulk lines: trims, skips blanks/comments, optional credits');
assert.equal(parseBulk('A,B,0')[0].credits, null, 'zero credits falls back to the default');
const sheetRow = { persona: 'Voce Satana', className: 'Bard', credits: null, date: '2026-10-04' };
assert.deepEqual(parseBulk('Timestamp\tName\tPersona\tClass\tPark\n10/4/2026 14:54:15\tKyle Stauffacher \tVoce Satana \tBard\tEthereal Tides'), [sheetRow], 'sheet row, tabs, header skipped');
assert.deepEqual(parseBulk('10/4/2026 14:54:15    Kyle Stauffacher     Voce Satana     Bard    Ethereal Tides'), [sheetRow], 'sheet row, spaces');
assert.deepEqual(parseBulk('10/4/2026 14:54:15,Kyle Stauffacher,Voce Satana,Bard,Ethereal Tides'), [sheetRow], 'sheet row, commas');
assert.equal(parseBulk('10/4/2026 1:00:00\t\tHaj\tHealer\tX')[0].persona, 'Haj', 'blank name keeps the columns aligned');
assert.equal(parseBulk('13/45/2026 1:00:00\tA\tHaj\tHealer')[0].date, undefined, 'impossible date is not trusted');
assert.equal(parseBulk('2/30/2026 1:00:00\tA\tHaj\tHealer')[0].date, undefined, 'date that does not exist is not trusted');
const found = [{ MundaneId: 1, Persona: 'Kismit' }, { MundaneId: 2, Persona: 'Kismet' }];
assert.equal(exactPlayer(found, ' kismit ')?.MundaneId, 1, 'exact persona match');
assert.equal(exactPlayer(found, 'Kis'), null, 'partial is not a match');
assert.equal(exactPlayer([...found, { MundaneId: 3, Persona: 'KISMIT' }], 'Kismit'), null, 'duplicates need a manual choice');
assert.equal(findClass([{ ClassId: 7, ClassName: 'Healer' }], 'healer')?.ClassId, 7, 'class by name');

// Bulk lookup for an officer in park 1, kingdom 10. Park 2 is in the same kingdom; park 3 is in another.
const pl = (MundaneId, Persona, ParkId, KingdomId) => ({ MundaneId, Persona, ParkId, KingdomId });
const best = (rows, term) => bestPlayer(rows, term, 1, 10)?.MundaneId ?? null;
assert.equal(best([pl(1, 'Sir Bremen', 1, 10)], 'Bremen'), 1, 'a title is ignored');
assert.equal(best([pl(1, 'Dame Nyrine', 3, 20)], 'nyrine'), 1, 'a lone fit from elsewhere still counts');
assert.equal(best([pl(1, 'Voce Satana', 1, 10)], 'Voce'), 1, 'part of a name, on word edges');
assert.equal(best([pl(1, 'Polar val Nal’ilnsh', 1, 10)], "Polar val Nal'ilnsh"), 1, 'apostrophe style is ignored');
assert.equal(best([pl(1, 'Bremenson', 1, 10)], 'Bremen'), null, 'part of a word is not a fit');
assert.equal(best([pl(1, 'Bremen the Bold', 1, 10), pl(2, 'Bremen', 1, 10)], 'Bremen'), 2, 'same park: exact wins');
assert.equal(best([pl(1, 'Bremen', 3, 20), pl(2, 'Sir Bremen', 1, 10)], 'Bremen'), 2, 'own park beats exact elsewhere');
assert.equal(best([pl(1, 'Bremen', 3, 20), pl(2, 'Sir Bremen', 2, 10)], 'Bremen'), 2, 'own kingdom beats exact elsewhere');
assert.equal(best([pl(1, 'Bremen', 2, 10), pl(2, 'Bremen', 1, 10)], 'Bremen'), 2, 'own park beats own kingdom');
assert.equal(best([pl(1, 'Sir Bremen', 1, 10), pl(2, 'Lord Bremen', 1, 10)], 'Bremen'), null, 'a tie is left to the officer');
assert.equal(best([pl(1, 'Bremen', 3, 20), pl(2, 'Bremen', 4, 30)], 'Bremen'), null, 'a tie elsewhere too');
assert.equal(best([], 'Bremen'), null, 'no results');
assert.deepEqual(rankPlayers([pl(1, 'Zed', 3, 20), pl(2, 'Bremen', 2, 10), pl(3, 'Zed', 1, 10)], 'Bremen', 1, 10).map(r => r.MundaneId), [3, 2, 1], 'dropdown order: park, kingdom, elsewhere');

const park = (Id, Role = 'edit') => ({ Type: 'Park', Id, Role });
assert.equal(officerPark([park('12')], 12), 12, 'park PM gets their park');
assert.equal(officerPark([park(5), park(12)], '12'), 12, 'home park preferred');
assert.equal(officerPark([park(5)], 12), 5, 'officer of another park gets that park');
assert.equal(officerPark([park(12), { Type: 'Kingdom', Id: 27 }], 12), null, 'kingdom officer uses Setup');
assert.equal(officerPark([{ Type: 'admin', Id: 1 }], 12), null, 'admin uses Setup');
assert.equal(officerPark([{ Type: 'Event', Id: 9 }], 12), null, 'event-only officer uses Setup');
assert.equal(officerPark([], 12), null, 'no grants uses Setup');

assert.equal(sameKingdom({ KingdomId: 27 }, '27'), true);
assert.equal(sameKingdom({ KingdomId: 10 }, 27), false);
assert.equal(sameKingdom({ KingdomId: 0 }, 0), false, 'unknown kingdom is never "same"');
assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36'), 'Chrome on Windows');
assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0'), 'Edge on Windows');
assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'), 'Chrome on Android');
assert.equal(deviceLabel('x'), 'Unknown on Unknown');

assert.equal(toCsv(['A', 'B'], [['x,y', 'say "hi"'], ['line\nbreak', null]]), 'A,B\r\n"x,y","say ""hi"""\r\n"line\nbreak",\r\n', 'csv quoting');
assert.equal(toCsv(['A'], [['=HYPERLINK("x")'], ['-1+1'], ['@me'], ['Sir =Bob']]), 'A\r\n"\'=HYPERLINK(""x"")"\r\n\'-1+1\r\n\'@me\r\nSir =Bob\r\n', 'csv formulas neutralised');

assert.equal(carriesSecret('call=Authorization%2FAuthorize&request%5BUserName%5D=a&request%5BPassword%5D=b'), true, 'password');
assert.equal(carriesSecret('call=X&request%5BToken%5D=t'), true, 'token in request');
assert.equal(carriesSecret('call=SearchService%2FPlayer&type=All&Token=t'), true, 'top-level token');
assert.equal(carriesSecret('call=Park%2FGetParkShortInfo&request%5BParkId%5D=1'), false, 'plain read stays GET');
assert.equal(carriesSecret('call=X&search=request%5BToken%5D%3D'), false, 'text that merely mentions Token');
assert.equal(carriesSecret(undefined), false);
console.log('ok');
