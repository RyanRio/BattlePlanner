import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { MechanicFamily } from '../src/development/mechanics-queue.js';
import { buildSpecContext, familyRequest, reviewSpec, specIneligibility } from '../src/development/spec-writer.js';

const family: MechanicFamily = {
  id: 'fam1', pattern: "powers up the user's moves when the target's speed is lowered.", sources: [], pairs: [],
  passives: [{ id: 13017403, name: 'Chase Down 3', description: 'Powers up the user’s moves when the target’s Speed is lowered.', childIds: [], mechanics: [] }],
};
const provenance = { author: 'claude' as const, model: 'sonnet', session: 's1', createdAt: '2026-12-03' };
const modifier = { kind: 'modifier', holder: 'self', while: [{ kind: 'target-stat-lowered', stat: 'speed' }],
  modifier: { kind: 'damage-boost', scope: 'move', amount: { source: 'pomatools', ref: 'passive-models.json#13017403', perPassive: { '13017403': 0.3 } } } };

test('reviewSpec takes passive identity from our data and records provenance', () => {
  const outcome = reviewSpec({ family: 'wrong', passives: [{ id: 1, name: 'x', text: 'made up' }], questions: [],
    clauses: [{ quote: 'Powers up the user’s moves when the target’s Speed is lowered.', rule: modifier }] }, family, provenance);
  assert.equal(outcome.status, 'accepted');
  assert.ok(outcome.status === 'accepted');
  assert.equal(outcome.spec.family, 'fam1');
  assert.deepEqual(outcome.spec.passives.map((p) => p.id), [13017403]);
  assert.equal(outcome.spec.provenance.session, 's1');
});

test('reviewSpec separates questions/missing blocks (pending) from malformed output (invalid)', () => {
  const quote = 'Powers up the user’s moves when the target’s Speed is lowered.';
  const pending = reviewSpec({ questions: [], clauses: [{ quote, needs: { block: 'x', why: 'y' } }] }, family, provenance);
  assert.equal(pending.status, 'pending');
  assert.ok(pending.status === 'pending' && /needs x/.test(pending.reason));
  const invalid = reviewSpec({ questions: [], clauses: [{ quote, rule: { ...modifier, holder: 'everyone' } }] }, family, provenance);
  assert.equal(invalid.status, 'invalid');
  assert.equal(reviewSpec(undefined, family, provenance).status, 'missing');
});

test('parents are skipped (their children get specs); requests carry PoMaTools models', () => {
  assert.equal(specIneligibility(family), null);
  assert.match(specIneligibility({ ...family, passives: [{ ...family.passives[0]!, childIds: [1] }] })!, /parent/);
  assert.match(familyRequest([family], { 13017403: { boost: 0.3 } }), /"boost": 0\.3/);
});

test('shared context includes the vocabulary, confirmed rules and accepted examples', async () => {
  const context = await buildSpecContext(fileURLToPath(new URL('..', import.meta.url)));
  for (const needle of ['export type SpecRule', "kind: 'target-condition-any'", 'rank x 10', '## Accepted example specs', '"kind": "modifier"', '"kind": "trigger"', 'incoming-damage', 'PoMaTools wins'])
    assert.ok(context.includes(needle), needle);
});

test('requests list the family pairs’ moves the text names, quoted or not', () => {
  const blades: MechanicFamily = { ...family, id: 'fam2', pairs: [{ id: 'p1', name: 'Bede' } as never],
    passives: [{ ...family.passives[0]!, description: 'Increases … when it uses Booster Energy or an ally turns the terrain into Electric Terrain.' }] };
  const pair = { id: 'p1', displayName: 'Bede', syncMove: null,
    moves: [{ id: 19170, name: 'Booster Energy' }, { id: 370, name: 'Close Combat' }, { id: 9, name: 'Energy' }] } as never;
  const request = familyRequest([blades], {}, [pair]);
  assert.match(request, /"moveId": 19170/);
  assert.doesNotMatch(request, /"moveId": (370|9)\b/);
});
