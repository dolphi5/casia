// Run: node test.mjs   (waiver matching: php test-waiver.php)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { sameKingdom, officerPark } = createRequire(import.meta.url)('./match.js');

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
