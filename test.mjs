// Run: node test.mjs   (waiver matching: php test-waiver.php)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { sameKingdom, officerPark, parseBulk, exactPlayer, findClass } = createRequire(import.meta.url)('./match.js');

assert.deepEqual(parseBulk('Kismit,Healer\r\n\n# note\n  Bayrd , Wizard , 3 \nLonely'), [
  { persona: 'Kismit', className: 'Healer', credits: null },
  { persona: 'Bayrd', className: 'Wizard', credits: 3 },
  { persona: 'Lonely', className: '', credits: null },
], 'bulk lines: trims, skips blanks/comments, optional credits');
assert.equal(parseBulk('A,B,0')[0].credits, null, 'zero credits falls back to the default');
const found = [{ MundaneId: 1, Persona: 'Kismit' }, { MundaneId: 2, Persona: 'Kismet' }];
assert.equal(exactPlayer(found, ' kismit ')?.MundaneId, 1, 'exact persona match');
assert.equal(exactPlayer(found, 'Kis'), null, 'partial is not a match');
assert.equal(exactPlayer([...found, { MundaneId: 3, Persona: 'KISMIT' }], 'Kismit'), null, 'duplicates need a manual choice');
assert.equal(findClass([{ ClassId: 7, ClassName: 'Healer' }], 'healer')?.ClassId, 7, 'class by name');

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
console.log('ok');
