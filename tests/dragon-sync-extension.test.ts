import assert from 'node:assert/strict';
import test from 'node:test';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { advanceBattleTime, applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';

const passive = {
  id: 19068703, name: '1st S-Move: Dragon Zone & Extension 3', childIds: [],
  description: 'Turns the field of play\u2019s zone into a Dragon Zone the first time the user\u2019s sync move is used each battle. (A Dragon Zone powers up Dragon-type attacks.) Extends the duration of the Dragon Zone when the zone turns into a Dragon Zone while the user is on the field.',
};
const expected: TypedMechanic[] = [
  { kind: 'first-sync-field', field: { kind: 'zone', id: 'Dragon Zone' }, usesPerBattle: 1 },
  { kind: 'field-duration-extension', field: 'Dragon Zone', seconds: 30 },
];
const sync: PlannerAction = { id: 'sync', label: 'Sync', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] };
const initial = () => ({ ...initialBattleState(['owner', 'ally']), syncCountdown: 0 });
const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', expected], ['ally', []]]);

test('Dragon sync extension decodes both clauses and preserves user-confirmed ranks', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: passive.description.replaceAll('\u2019', "'") }), expected);
  assert.deepEqual(parseMechanicList(JSON.stringify(expected)), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, name: passive.name.replace('3', '5') }), [
    expected[0], { kind: 'field-duration-extension', field: 'Dragon Zone', seconds: 50 },
  ]);
  for (const description of [
    passive.description + ' Raises Speed by one rank.',
    passive.description.replace('first time', 'every time'),
    passive.description.replace('sync move', 'attack move'),
    passive.description.replace('each battle', 'each turn'),
    passive.description.replace('Dragon-type', 'Rock-type'),
    passive.description.replace('while the user is on the field', 'while the user is off the field'),
    passive.description.replace('when the zone turns into a Dragon Zone', 'when the zone turns into a Rock Zone'),
    passive.description.split(' Extends')[0]!,
  ]) assert.ok(decodeKnownDamagePassive({ ...passive, description }).some(m => m.kind === 'unsupported'));
  assert.ok(decodeKnownDamagePassive({ ...passive, childIds: [1] }).some(m => m.kind === 'unsupported'));
  assert.ok(decodeKnownDamagePassive({ ...passive, name: passive.name.replace('3', '?') }).some(m => m.kind === 'unsupported'));
});

test('Dragon Zone activates only on owner first sync, lasts 80 seconds and resets each battle', () => {
  for (const action of [{ ...sync, actorPairId: 'ally' }, { ...sync, kind: 'move' as const }, { ...sync, kind: 'trainer-move' as const }]) {
    assert.equal(applyActionWithTeamTriggers(initial(), action, mechanics, [action]).fields.length, 0);
  }
  const after = applyActionWithTeamTriggers(initial(), sync, mechanics, [sync]);
  assert.equal(after.fields[0]?.id, 'Dragon Zone');
  assert.equal(after.fields[0]?.remainingDurationSeconds, 80);
  assert.equal(after.fields[0]?.applications, 1);
  const expired = advanceBattleTime(after, 81);
  assert.equal(expired.fields.length, 0);
  assert.equal(applyActionWithTeamTriggers({ ...expired, syncCountdown: 0 }, sync, mechanics, [sync]).fields.length, 0);
  assert.equal(applyActionWithTeamTriggers(initial(), sync, mechanics, [sync]).fields[0]?.remainingDurationSeconds, 80);
});

const fieldAction = (id: string): PlannerAction => ({
  id: 'field', label: 'Field', actorPairId: 'ally', kind: 'trainer-move', gaugeCost: 0,
  effects: [{ kind: 'apply-field', field: { kind: 'zone', id, side: 'allies', remainingActions: null } }],
});

test('Dragon extension applies on every matching field creation, including allies, with additive stacking', () => {
  const action = fieldAction('Dragon Zone');
  const after = applyActionWithTeamTriggers(initial(), action, mechanics, [action]);
  assert.equal(after.fields[0]?.remainingDurationSeconds, 80);
  const refreshed = applyActionWithTeamTriggers(advanceBattleTime(after, 20), action, mechanics, [action]);
  assert.equal(refreshed.fields[0]?.remainingDurationSeconds, 120, '60 left, 30 for setting it again and 30 of the extension');
  const stacked = new Map<string, readonly TypedMechanic[]>([
    ['owner', expected], ['ally', [{ kind: 'field-duration-extension', field: 'Dragon Zone', seconds: 20 }]],
  ]);
  assert.equal(applyActionWithTeamTriggers(initial(), action, stacked, [action]).fields[0]?.remainingDurationSeconds, 100);
  const other = fieldAction('Rock Zone');
  assert.equal(applyActionWithTeamTriggers(initial(), other, mechanics, [other]).fields[0]?.remainingDurationSeconds, 50);
  const absent = new Map<string, readonly TypedMechanic[]>([['ally', []]]);
  assert.equal(applyActionWithTeamTriggers(initial(), action, absent, [action]).fields[0]?.remainingDurationSeconds, 50);
  const duplicates = new Map<string, readonly TypedMechanic[]>([['owner', [expected[0]!, ...expected]]]);
  const once = applyActionWithTeamTriggers(initial(), sync, duplicates, [sync]);
  assert.equal(once.fields[0]?.applications, 1);
  assert.equal(once.fields[0]?.remainingDurationSeconds, 80);
});
