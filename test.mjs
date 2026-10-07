// Run: node test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { findWaiver, sameKingdom } = createRequire(import.meta.url)('./match.js');

const sub = (id, answers, status = 'ACTIVE') => ({ id, status, answers });
const subs = [
  sub('a', { 2: { text: "Participant's Printed Name", answer: { first: 'Jane', last: 'Doe' }, prettyFormat: 'Jane  Doe' },
             22: { text: 'Amtgard Name (or "NONE")', answer: 'NONE' } }),
  sub('b', { 2: { text: "Participant's Printed Name", answer: 'Sam Smith' },
             22: { text: 'Amtgard Name (or "NONE")', answer: ' Bayrd ' } }),
  sub('c', { 22: { text: 'Amtgard Name (or "NONE")', answer: 'Ghost' } }, 'DELETED'),
  sub('d', { 17: { text: "Parent/Guardian's Printed Name", answer: 'Pat Parent' } }),
];

assert.equal(findWaiver(subs, { Persona: 'bayrd' })?.id, 'b', 'persona match, case/space-insensitive');
assert.equal(findWaiver(subs, { Persona: 'x', GivenName: 'jane', Surname: 'DOE' })?.id, 'a', 'printed-name match');
assert.equal(findWaiver(subs, { Persona: 'Ghost' }), null, 'deleted submissions ignored');
assert.equal(findWaiver(subs, { Persona: 'x', GivenName: 'Pat', Surname: 'Parent' }), null, 'guardian name is not the participant');
assert.equal(findWaiver(subs, { Persona: '', GivenName: '', Surname: '' }), null, 'blank player never matches');

assert.equal(sameKingdom({ KingdomId: 27 }, '27'), true);
assert.equal(sameKingdom({ KingdomId: 10 }, 27), false);
assert.equal(sameKingdom({ KingdomId: 0 }, 0), false, 'unknown kingdom is never "same"');
console.log('ok');
