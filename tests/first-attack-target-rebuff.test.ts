import { replaySequence } from '../src/search/replay-sequence.js';
import { searchActionSequences } from '../src/search/sequence-search.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlannerAction, PlannerBattleState } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { applyActionWithTeamTriggers, initialBattleState, type AttackTargetRebuffContext } from '../src/engine/battle-state.js';

const description = 'Lowers the target\u2019s Type Rebuff of its weakness type by one rank the first time the user\u2019s attack move is successful each battle.';
const passive = { id: 17063101, name: 'Rebuff Reducing Hit (Weakness)', description, childIds: [] };
const mechanic: TypedMechanic = { kind: 'first-attack-target-rebuff', target: 'attack-target', type: 'target-weakness', ranks: -1, usesPerBattle: 1 };
const attack: PlannerAction = { id: '100', label: 'Attack', actorPairId: 'owner', kind: 'move', gaugeCost: 0, damageCategory: 'physical', effects: [] };
const target: AttackTargetRebuffContext = { targetId: 'opponent-a', weaknessTypeId: 5, typeRebuffRanks: { 5: 0, 1: -2 } };
const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', [mechanic]], ['ally', []]]);
const apply = (state: PlannerBattleState, action: PlannerAction = attack, context: AttackTargetRebuffContext = target) =>
  applyActionWithTeamTriggers(state, action, mechanics, [action], context);
const nextTarget = (state: PlannerBattleState): AttackTargetRebuffContext => ({ ...target,
  typeRebuffRanks: state.opponentRebuffRanks?.[target.targetId] ?? target.typeRebuffRanks });

test('weakness rebuff decoder preserves the complete clause and rank', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [mechanic]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: description.replaceAll('\u2019', "'") }), [mechanic]);
  for (const text of [description + ' Raises Speed by one rank.', description.replace('one rank', 'two ranks'),
    description.replace('first time', 'every time'), description.replace('attack move', 'move'),
    description.replace('is successful', 'is used'), description.replace('its weakness type', 'the move type'),
    description.replace('target\u2019s', 'all opponents\u2019'), description.replace('each battle', 'each turn')]) {
    assert.ok(decodeKnownDamagePassive({ ...passive, description: text }).every(m => m.kind === 'unsupported'), text);
  }
  assert.ok(decodeKnownDamagePassive({ ...passive, childIds: [42] }).every(m => m.kind === 'unsupported'));
});

test('validation accepts only the supported target, type, rank and battle limit', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic])), [mechanic]);
  for (const value of [{ ...mechanic, ranks: 1 }, { ...mechanic, ranks: -2 }, { ...mechanic, usesPerBattle: 2 },
    { ...mechanic, type: 'move-type' }, { ...mechanic, target: 'opponents' }, { ...mechanic, chance: 0.5 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([value])), /invalid first attack target rebuff/);
  }
});

test('failed, allied, trainer, status and sync actions do not activate or consume the effect', () => {
  let state = initialBattleState(['owner', 'ally']);
  const { damageCategory: ignoredCategory, ...statusMove } = attack;
  for (const action of [{ ...attack, successful: false }, { ...attack, actorPairId: 'ally' },
    { ...attack, kind: 'trainer-move' as const }, statusMove, { ...attack, targetPairId: 'ally' }]) {
    state = apply(state, action);
    assert.equal(state.opponentRebuffRanks?.[target.targetId]?.[5], 0);
    assert.equal(state.pairStates.owner?.firstAttackTargetRebuffUsed, undefined);
  }
  state = apply({ ...state, syncCountdown: 0 }, { ...attack, kind: 'sync' });
  assert.equal(state.opponentRebuffRanks?.[target.targetId]?.[5], 0);
  state = apply(state, { ...attack, damageCategory: 'special', successful: true });
  assert.equal(state.opponentRebuffRanks?.[target.targetId]?.[5], -1);
});

test('one successful attack lowers only its target weakness; state is immutable and resets per battle', () => {
  const initial = initialBattleState(['owner', 'ally']);
  const first = apply(initial);
  assert.deepEqual(first.opponentRebuffRanks?.[target.targetId], { 5: -1, 1: -2 });
  assert.equal(first.pairStates.owner?.firstAttackTargetRebuffUsed, true);
  assert.deepEqual(first.pairStates.owner?.typeRebuffRanks, {});
  assert.deepEqual(first.pairStates.ally?.typeRebuffRanks, {});
  assert.equal(initial.opponentRebuffRanks, undefined);
  assert.equal(initial.pairStates.owner?.firstAttackTargetRebuffUsed, undefined);
  assert.equal(target.typeRebuffRanks[5], 0);
  const second = apply(first, attack, nextTarget(first));
  assert.equal(second.opponentRebuffRanks?.[target.targetId]?.[5], -1);
  const another = apply(second, attack, { targetId: 'opponent-b', weaknessTypeId: 10, typeRebuffRanks: {} });
  assert.equal(another.opponentRebuffRanks?.['opponent-b']?.[10], undefined);
  assert.equal(another.opponentRebuffRanks?.[target.targetId]?.[5], -1);
  assert.equal(apply(initialBattleState(['owner'])).opponentRebuffRanks?.[target.targetId]?.[5], -1);
});

test('independent owners stack with existing ranks and respect the existing minus-three cap', () => {
  const team = new Map<string, readonly TypedMechanic[]>([['owner', [mechanic, mechanic]], ['ally', [mechanic]]]);
  const run = (state: PlannerBattleState, action: PlannerAction, context: AttackTargetRebuffContext) =>
    applyActionWithTeamTriggers(state, action, team, [action], context);
  let state = run(initialBattleState(['owner', 'ally']), attack, { ...target, typeRebuffRanks: { 5: -1, 1: 2 } });
  assert.equal(state.opponentRebuffRanks?.[target.targetId]?.[5], -2, 'duplicate references share one activation');
  state = run(state, { ...attack, actorPairId: 'ally' }, nextTarget(state));
  assert.equal(state.opponentRebuffRanks?.[target.targetId]?.[5], -3);
  assert.equal(state.opponentRebuffRanks?.[target.targetId]?.[1], 2);
  const capped = run(initialBattleState(['owner']), attack, { ...target, typeRebuffRanks: { 5: -3 } });
  assert.equal(capped.opponentRebuffRanks?.[target.targetId]?.[5], -3);
  assert.equal(capped.pairStates.owner?.firstAttackTargetRebuffUsed, true);
  const positive = apply(initialBattleState(['owner']), attack, { ...target, typeRebuffRanks: { 5: 2 } });
  assert.equal(positive.opponentRebuffRanks?.[target.targetId]?.[5], 1);
});

test('missing or invalid target evidence is rejected without mutating or consuming state', () => {
  const initial = initialBattleState(['owner']);
  assert.throws(() => applyActionWithTeamTriggers(initial, attack, mechanics, [attack]), /explicit opponent/);
  for (const context of [{ ...target, targetId: '' }, { ...target, weaknessTypeId: 0 },
    { ...target, weaknessTypeId: 19 }, { ...target, weaknessTypeId: 1.5 }]) {
    assert.throws(() => apply(initial, attack, context), /explicit opponent|nonempty/);
  }
  assert.throws(() => apply(initial, attack, { ...target, typeRebuffRanks: { 5: -4 } }), /Invalid target type rebuff rank/);
  assert.equal(initial.pairStates.owner?.firstAttackTargetRebuffUsed, undefined);
  assert.equal(initial.actionIndex, 0);
});


test('first successful spread attack reduces each hit target once, using its own weakness and floor', () => {
  const targets = [target, { targetId: 'b', weaknessTypeId: 10, typeRebuffRanks: { 10: -3 } },
    { targetId: 'missed', weaknessTypeId: 2, typeRebuffRanks: {}, successful: false }];
  const initial = initialBattleState(['owner']);
  const first = applyActionWithTeamTriggers(initial, attack, mechanics, [attack], targets);
  assert.equal(first.opponentRebuffRanks?.[target.targetId]?.[5], -1);
  assert.equal(first.opponentRebuffRanks?.b?.[10], -3);
  assert.equal(first.opponentRebuffRanks?.missed?.[2], undefined);
  assert.equal(first.history.filter(entry => entry.startsWith('first-attack:target-rebuff')).length, 2);
  const second = applyActionWithTeamTriggers(first, attack, mechanics, [attack], targets);
  assert.equal(second.opponentRebuffRanks?.[target.targetId]?.[5], -1, 'stale initial context cannot overwrite battle state');
  assert.equal(initial.opponentRebuffRanks, undefined);
  const missed = applyActionWithTeamTriggers(initial, attack, mechanics, [attack], [{ ...target, successful: false }]);
  assert.equal(missed.pairStates.owner?.firstAttackTargetRebuffUsed, undefined);
  assert.equal(apply(missed).opponentRebuffRanks?.[target.targetId]?.[5], -1);
  assert.throws(() => applyActionWithTeamTriggers(initial, attack, mechanics, [attack], [target, target]), /unique/);
});


test('spread-target resolver works in replay and search; missing search context fails explicitly', () => {
  const targets = [target, { targetId: 'b', weaknessTypeId: 10, typeRebuffRanks: {} }];
  const resolver = () => targets;
  const initial = initialBattleState(['owner']);
  const steps = replaySequence(initial, [attack, attack], mechanics, (_before, _action, _after, score) => score + 1,
    [attack], resolver);
  assert.equal(steps[1]!.after.opponentRebuffRanks?.b?.[10], -1);
  assert.equal(steps[1]!.after.opponentRebuffRanks?.[target.targetId]?.[5], -1);
  const result = searchActionSequences(initial, [attack], mechanics, state => state.actionIndex,
    { maxActions: 2, attackTargets: resolver });
  assert.equal(result.actions.length, 2);
  assert.deepEqual(result.state.opponentRebuffRanks, steps[1]!.after.opponentRebuffRanks);
  assert.throws(() => searchActionSequences(initial, [attack], mechanics, () => 0, { maxActions: 2 }), /attackTargets resolver/);
});
