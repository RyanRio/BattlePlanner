import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { ResolvedPassiveText, TypedMechanic } from '../src/domain/mechanics.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyAction, applyActionWithTeamTriggers, effectiveAttackGaugeCost, initialBattleState } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';

const passive: ResolvedPassiveText = { id: 17064009, name: 'Shocked Hit Freebie 9',
  description: 'Applies the Free Move Next effect to the user when its attack move is successful against a paralyzed opponent.', childIds: [] };
const mechanics = decodeKnownDamagePassive(passive);
const attack: PlannerAction = { id: '77', actorPairId: 'user', label: 'Attack', kind: 'move', damageCategory: 'special', gaugeCost: 3, effects: [] };
const statusAction = (): PlannerAction => {
  const action = { ...attack, pokemonStatusMove: true };
  delete action.damageCategory;
  return action;
};
const target = { targetId: 'enemy', typeRebuffRanks: {}, conditions: ['paralyzed'] };
const initial = () => initialBattleState(['user', 'ally']);
const run = (state = initial(), action = attack, effects = mechanics, targets = [target]) =>
  applyActionWithTeamTriggers(state, action, new Map([['user', effects]]), [action], targets);

test('full description decodes and validates; altered scope, trigger and extra clauses do not', () => {
  assert.deepEqual(mechanics, [{ kind: 'attack-success-free-move-next', target: 'self', condition: { kind: 'target-status', status: 'paralyzed' } }]);
  assert.deepEqual(parseMechanicList(JSON.stringify(mechanics)), mechanics);
  for (const description of [passive.description.replace('paralyzed', 'poisoned'), passive.description.replace('the user', 'all allies'),
    passive.description.replace('attack move', 'sync move'), passive.description + ' Raises Speed.']) {
    assert.equal(decodeKnownDamagePassive({ ...passive, description })[0]?.kind, 'unsupported');
  }
  assert.equal(decodeKnownDamagePassive({ ...passive, childIds: [1] })[0]?.kind, 'unsupported');
  for (const bad of [{ ...mechanics[0], target: 'all-allies' }, { ...mechanics[0], chance: 1 },
    { ...mechanics[0], moveId: 0 }, { ...mechanics[0], condition: { kind: 'always' } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([bad])));
  }
});

test('qualifying attack pays normally, grants self only, and next move is free even at zero gauge', () => {
  const before = initial();
  const granted = run(before);
  assert.equal(granted.moveGauge, 3);
  assert.equal(granted.pairStates.user!.freeMoveNext, true);
  assert.equal(granted.pairStates.ally!.freeMoveNext, undefined);
  assert.equal(before.pairStates.user!.freeMoveNext, undefined);
  const consumed = run({ ...granted, moveGauge: 0 }, attack, [], [target]);
  assert.equal(consumed.moveGauge, 0);
  assert.equal(consumed.pairStates.user!.freeMoveNext, false);
  assert.throws(() => applyAction(consumed, attack), /gauge/);
});

test('consumption precedes reapplication; multiple targets and sources do not accumulate charges', () => {
  const granted = run(initial(), attack, [...mechanics, ...mechanics], [target, { ...target, targetId: 'second' }]);
  const repeated = run(granted);
  assert.equal(repeated.moveGauge, 3);
  assert.equal(repeated.pairStates.user!.freeMoveNext, true);
  const spent = run(repeated, attack, [], [target]);
  assert.equal(spent.moveGauge, 3);
  assert.equal(run(spent, attack, [], [target]).moveGauge, 0);
});

test('free cost overrides a gauge cost increase without changing the action or other resources', () => {
  const granted = run();
  const modifiers: TypedMechanic[] = [{ kind: 'attack-move-gauge-cost-add', amount: 1 }];
  assert.equal(effectiveAttackGaugeCost(attack, modifiers), 4);
  assert.equal(effectiveAttackGaugeCost(attack, modifiers, granted), 0);
  const limited = { ...attack, maximumUses: 2 };
  const after = run({ ...granted, moveGauge: 0 }, limited, modifiers);
  assert.equal(after.moveGauge, 0);
  assert.equal(after.pairStates.user!.remainingUses['77'], 1);
  assert.equal(after.pairStates.user!.freeMoveNext, false);
  assert.equal(attack.gaugeCost, 3);
});

test('misses, healthy opponents, other action kinds and other actors never grant; binding is respected', () => {
  for (const action of [{ ...attack, successful: false }, { ...attack, kind: 'max' as const },
    { ...attack, kind: 'trainer-move' as const }, { ...attack, actorPairId: 'ally' },
    statusAction(), { ...attack, targetPairId: 'ally' }]) {
    assert.equal(run(initial(), action).pairStates.user!.freeMoveNext, undefined);
  }
  for (const targets of [[{ ...target, conditions: [] }], [{ ...target, successful: false }]]) {
    assert.equal(run(initial(), attack, mechanics, targets).pairStates.user!.freeMoveNext, undefined);
  }
  const bound: TypedMechanic[] = [{ ...mechanics[0]!, moveId: 78 } as TypedMechanic];
  assert.equal(run(initial(), attack, bound).pairStates.user!.freeMoveNext, undefined);
  assert.equal(run(initial(), { ...attack, id: '78' }, bound).pairStates.user!.freeMoveNext, true);
  assert.throws(() => run(initial(), attack, mechanics, []), /explicit opponent/);
});

test('only the owner Pokemon move consumes; status and failed moves consume too', () => {
  const granted = run();
  for (const action of [{ ...attack, kind: 'trainer-move' as const, gaugeCost: 0 },
    { ...attack, kind: 'max' as const, gaugeCost: 0 },
    { ...attack, kind: 'sync' as const, gaugeCost: 0 }, { ...attack, actorPairId: 'ally', gaugeCost: 0 }]) {
    assert.equal(applyAction({ ...granted, syncCountdown: 0 }, action).pairStates.user!.freeMoveNext, true);
  }
  for (const action of [{ ...attack, successful: false }, statusAction()]) {
    const after = applyAction(granted, action);
    assert.equal(after.moveGauge, 3);
    assert.equal(after.pairStates.user!.freeMoveNext, false);
  }
});

test('Drayton grid build expands once, preserves sibling effects and binds additional move effects', async () => {
  const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  const pair = pairs.find(p => p.id === '10360000000')!;
  assert.ok(pair);
  const gridAbilities = new Map<string, TypedMechanic>(catalog.gridAbilities.map((entry: { abilityId: string; mechanic: TypedMechanic }) => [entry.abilityId, entry.mechanic]));
  const cell = pair.grid.find(c => {
    const m = gridAbilities.get(c.abilityId);
    return (m?.kind === 'passive-reference' || m?.kind === 'additional-move-effect') && m.passiveSkillId === passive.id;
  });
  assert.ok(cell);
  const sibling: TypedMechanic = { kind: 'attack-success-target-stat', stat: 'attack', ranks: -2, condition: { kind: 'target-status', status: 'paralyzed' } };
  const build: PairBuildSelection = { pair, selectedGridCellIds: [cell.cellId], moveLevel: 5, gear: { attack: 0, specialAttack: 0 } };
  const lookup = { gridAbilities, passives: new Map([[passive.id, mechanics]]) };
  const selected = mechanicsForBuild(build, lookup);
  assert.equal(selected.filter(m => m.kind === 'attack-success-free-move-next').length, 1);
  assert.equal(mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup).some(m => m.kind === 'attack-success-free-move-next'), false);
  const gridMechanic = gridAbilities.get(cell.abilityId);
  const gridAttack = gridMechanic?.kind === 'additional-move-effect' ? { ...attack, id: String(gridMechanic.moveId) } : attack;
  const state = run(initial(), gridAttack, [...selected, sibling]);
  assert.equal(state.pairStates.user!.freeMoveNext, true);
  assert.equal(state.opponentStatRanks?.enemy?.attack, -2);
  if (gridMechanic?.kind === 'additional-move-effect') {
    assert.ok(selected.some(m => m.kind === 'attack-success-free-move-next' && m.moveId === gridMechanic.moveId));
    const otherMove = { ...attack, id: String(gridMechanic.moveId + 1) };
    assert.equal(run(initial(), otherMove, selected).pairStates.user!.freeMoveNext, undefined);
  }
  const bound = mechanicsForBuild(build, { ...lookup, gridAbilities: new Map([[cell.abilityId,
    { kind: 'additional-move-effect', moveId: 78, passiveSkillId: passive.id } as TypedMechanic]]) });
  assert.ok(bound.some(m => m.kind === 'attack-success-free-move-next' && m.moveId === 78));
});
