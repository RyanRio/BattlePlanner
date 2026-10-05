import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { applyActionWithTeamTriggers, initialBattleState, type AttackTargetRebuffContext } from '../src/engine/battle-state.js';

const description = 'Lowers the target\u2019s Fairy Type Rebuff by one rank the first time the user\u2019s attack move is successful each battle.';
const passive = { id: 17066701, name: '1st Hit: Fairy Rebuff \u2193', description, childIds: [] };
const mechanic: TypedMechanic = { kind: 'first-attack-target-rebuff', target: 'attack-target', type: 'fixed', typeId: 18, ranks: -1, usesPerBattle: 1 };
const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', [mechanic]], ['ally', [mechanic]]]);
const attack: PlannerAction = { id: '100', label: 'Attack', actorPairId: 'owner', kind: 'move', gaugeCost: 0, damageCategory: 'special', effects: [] };
const target: AttackTargetRebuffContext = { targetId: 'enemy', weaknessTypeId: 5, typeRebuffRanks: { 5: -1, 18: 1 } };
const apply = (state: ReturnType<typeof initialBattleState>, action = attack, targets: AttackTargetRebuffContext | readonly AttackTargetRebuffContext[] = target) =>
  applyActionWithTeamTriggers(state, action, mechanics, [action], targets);

test('Fairy decoder preserves every clause and rejects partial or compound matches', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [mechanic]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: description.replaceAll('\u2019', "'") }), [mechanic]);
  for (const text of [description + ' Raises Speed by one rank.', description.replace('one rank', 'two ranks'),
    description.replace('Fairy', 'Fire'), description.replace('first time', 'every time'),
    description.replace('attack move', 'move'), description.replace('is successful', 'is used'),
    description.replace('target\u2019s', 'all opponents\u2019'), description.replace('each battle', 'each turn')]) {
    assert.ok(decodeKnownDamagePassive({ ...passive, description: text }).every(m => m.kind === 'unsupported'), text);
  }
  assert.ok(decodeKnownDamagePassive({ ...passive, childIds: [42] }).every(m => m.kind === 'unsupported'));
});

test('fixed-type validation enforces type IDs, scope, rank and limit', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic])), [mechanic]);
  for (const change of [{ typeId: 0 }, { typeId: 19 }, { typeId: 1.5 }, { typeId: '18' },
    { typeId: undefined }, { type: 'move-type' }, { target: 'opponents' }, { ranks: -2 },
    { usesPerBattle: 2 }, { chance: 0.5 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, ...change }])), /invalid first attack target rebuff/);
  }
});

test('first successful attack changes Fairy only, once, with immutable state and battle reset', () => {
  const initial = initialBattleState(['owner', 'ally']);
  const first = apply(initial);
  assert.deepEqual(first.opponentRebuffRanks?.enemy, { 5: -1, 18: 0 });
  assert.equal(first.pairStates.owner?.firstAttackTargetRebuffUsed, true);
  assert.equal(first.pairStates.ally?.firstAttackTargetRebuffUsed, undefined);
  assert.deepEqual(first.pairStates.owner?.typeRebuffRanks, {});
  assert.equal(initial.opponentRebuffRanks, undefined);
  assert.equal(target.typeRebuffRanks[18], 1);
  assert.equal(apply(first).opponentRebuffRanks?.enemy?.[18], 0);
  assert.equal(apply(first, attack, { targetId: 'other', typeRebuffRanks: {} }).opponentRebuffRanks?.other?.[18], undefined);
  assert.equal(apply(initialBattleState(['owner', 'ally'])).opponentRebuffRanks?.enemy?.[18], 0);
  assert.equal(apply(initial, attack, { targetId: 'unknown-weakness', typeRebuffRanks: {} }).opponentRebuffRanks?.['unknown-weakness']?.[18], -1);
});

test('failed attacks, trainer moves, status moves, allied targets and syncs do not consume Fairy rebuff', () => {
  const { damageCategory: omitted, ...status } = attack;
  for (const action of [{ ...attack, successful: false }, { ...attack, kind: 'trainer-move' as const },
    status, { ...attack, targetPairId: 'ally' }, { ...attack, kind: 'sync' as const }]) {
    const state = apply({ ...initialBattleState(['owner', 'ally']), syncCountdown: 0 }, action);
    assert.equal(state.opponentRebuffRanks?.enemy?.[18], 1);
    assert.equal(state.pairStates.owner?.firstAttackTargetRebuffUsed, undefined);
    assert.equal(apply(state).opponentRebuffRanks?.enemy?.[18], 0);
  }
  const missed = apply(initialBattleState(['owner', 'ally']), attack, { ...target, successful: false });
  assert.equal(missed.pairStates.owner?.firstAttackTargetRebuffUsed, undefined);
  assert.equal(apply(missed).opponentRebuffRanks?.enemy?.[18], 0);
});

test('independent owners stack Fairy ranks with cap; only successful attack targets are affected', () => {
  const first = apply(initialBattleState(['owner', 'ally']), attack, [target,
    { targetId: 'capped', typeRebuffRanks: { 18: -3 } },
    { targetId: 'missed', typeRebuffRanks: {}, successful: false }]);
  assert.equal(first.opponentRebuffRanks?.enemy?.[18], 0);
  assert.equal(first.opponentRebuffRanks?.capped?.[18], -3);
  assert.equal(first.opponentRebuffRanks?.missed?.[18], undefined);
  const stacked = apply(first, { ...attack, actorPairId: 'ally', damageCategory: 'physical' });
  assert.equal(stacked.opponentRebuffRanks?.enemy?.[18], -1);
  assert.equal(stacked.opponentRebuffRanks?.enemy?.[5], -1);
  assert.equal(stacked.pairStates.ally?.firstAttackTargetRebuffUsed, true);
  assert.equal(apply(stacked, { ...attack, actorPairId: 'ally' }).opponentRebuffRanks?.enemy?.[18], -1);
});

test('fixed type validates the affected rank and requires an explicit opponent', () => {
  assert.throws(() => applyActionWithTeamTriggers(initialBattleState(['owner']), attack, mechanics, [attack]), /explicit opponent/);
  assert.throws(() => apply(initialBattleState(['owner']), attack, { ...target, typeRebuffRanks: { 18: -4 } }), /Invalid target type rebuff rank/);
});
