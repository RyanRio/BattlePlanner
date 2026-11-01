import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';

const description = 'Increases the Special Moves \u2191 Next effect of all allied sync pairs by one rank the first time the user\u2019s move is used each battle.';
const passive = { id: 17082801, name: '1st Move Use: Team Special Boost 1', description, childIds: [] };
const mechanic: TypedMechanic = { kind: 'first-move-next', next: 'special', ranks: 1, target: 'all-allies', usesPerBattle: 1 };
const move: PlannerAction = { id: 'test-move', label: 'Move', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [] };
const trigger = (state: ReturnType<typeof initialBattleState>, action: PlannerAction, effects: readonly TypedMechanic[] = [mechanic]) =>
  applyActionWithTeamTriggers(state, action, new Map([['owner', effects], ['ally', []], ['third', []]]), [action]);

test('full description decodes with exact scope, rank and trigger; altered clauses remain unsupported', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [mechanic]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: description.replaceAll('\u2019', "'") }), [mechanic]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, id: 999, name: 'Other source' }), [mechanic]);
  for (const text of [description + ' Raises Speed by one rank.', description.replace('one rank', 'two ranks'),
    description.replace('all allied sync pairs', 'the user'), description.replace('first time', 'every time'),
    description.replace('move is used', 'attack move is successful'), description.replace('Special Moves', 'Physical Moves'),
    description.replace('each battle', 'each turn')]) {
    assert.ok(decodeKnownDamagePassive({ ...passive, description: text }).some(m => m.kind === 'unsupported'));
  }
  assert.ok(decodeKnownDamagePassive({ ...passive, childIds: [1] }).some(m => m.kind === 'unsupported'));
});

test('override validation rejects unsupported rank, scope, category, frequency and extra parameters', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic])), [mechanic]);
  for (const invalid of [{ ...mechanic, ranks: 2 }, { ...mechanic, ranks: 0 }, { ...mechanic, next: 'physical' },
    { ...mechanic, target: 'self' }, { ...mechanic, usesPerBattle: 2 }, { ...mechanic, chance: 0.5 },
    { ...mechanic, moveId: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([invalid])), /invalid first move next/);
  }
});

test('first use grants one rank to the whole team, stacks with existing ranks and deduplicates execution', () => {
  const initial = initialBattleState(['owner', 'ally', 'third']);
  initial.pairStates.ally!.specialMovesUpNext = 3;
  const state = trigger(initial, move, [mechanic, mechanic]);
  assert.deepEqual(['owner', 'ally', 'third'].map(id => state.pairStates[id]!.specialMovesUpNext), [1, 4, 1]);
  for (const id of ['owner', 'ally', 'third']) {
    assert.equal(state.pairStates[id]!.physicalMovesUpNext, 0);
    assert.equal(state.pairStates[id]!.syncMoveUpNext, 0);
  }
  assert.equal(initial.pairStates.owner!.firstMoveNextUsed, undefined);
  assert.equal(initial.pairStates.owner!.specialMovesUpNext, 0);
  assert.equal(trigger(state, move).pairStates.ally!.specialMovesUpNext, 4);
  assert.equal(trigger(initialBattleState(['owner']), move).pairStates.owner!.specialMovesUpNext, 1);
});

test('Trainer, status, damaging and unsuccessful move uses activate; other actors, sync and max do not', () => {
  for (const action of [move, { ...move, kind: 'trainer-move' as const },
    { ...move, successful: false }, { ...move, damageCategory: 'special' as const },
    { ...move, damageCategory: 'physical' as const }]) {
    const state = trigger(initialBattleState(['owner', 'ally']), action);
    assert.equal(state.pairStates.owner!.specialMovesUpNext, 1);
    assert.equal(state.pairStates.ally!.specialMovesUpNext, 1);
    assert.equal(state.pairStates.owner!.firstMoveNextUsed, true);
  }
  for (const action of [{ ...move, actorPairId: 'ally' }, { ...move, kind: 'sync' as const },
    { ...move, kind: 'max' as const }]) {
    const state = trigger({ ...initialBattleState(['owner', 'ally']), syncCountdown: 0 }, action);
    assert.equal(state.pairStates.owner!.specialMovesUpNext, 0);
    assert.equal(state.pairStates.owner!.firstMoveNextUsed, undefined);
    assert.equal(trigger(state, move).pairStates.owner!.specialMovesUpNext, 1);
  }
});

test('new ranks survive the triggering attack and are consumed normally without regranting', () => {
  const attack = { ...move, damageCategory: 'special' as const };
  const initial = initialBattleState(['owner', 'ally']);
  initial.pairStates.owner!.specialMovesUpNext = 2;
  const first = trigger(initial, attack);
  assert.equal(first.pairStates.owner!.specialMovesUpNext, 1);
  assert.equal(trigger(first, attack).pairStates.owner!.specialMovesUpNext, 0);
  assert.equal(trigger(first, attack).pairStates.ally!.specialMovesUpNext, 1);
});

test('separate owners each contribute their one team rank', () => {
  const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', [mechanic]], ['ally', [mechanic]]]);
  const first = applyActionWithTeamTriggers(initialBattleState(['owner', 'ally']), move, mechanics, [move]);
  const allyMove = { ...move, actorPairId: 'ally' };
  const second = applyActionWithTeamTriggers(first, allyMove, mechanics, [allyMove]);
  assert.equal(second.pairStates.owner!.specialMovesUpNext, 2);
  assert.equal(second.pairStates.ally!.specialMovesUpNext, 2);
});

test('Drayton build resolves the selected grid reference once and retains sibling effects', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find(pair => pair.id === '10360000000');
  assert.ok(original);
  // Controlled grid isolates build selection and passive-reference expansion from catalog regeneration.
  const center = { ...original.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
  const pair = { ...original, grid: [center, { ...center, cellId: 1, abilityId: 'first-move', energyCost: 5, x: 1, z: -1 }] };
  const build: PairBuildSelection = { pair, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const sibling: TypedMechanic = { kind: 'move-success-self-stat', stat: 'criticalRate', ranks: 1 };
  const lookup = { passives: new Map<number, TypedMechanic[]>([
    [passive.id, decodeKnownDamagePassive(passive)], [pair.passiveSkillIds[0]!, [sibling]],
  ]), gridAbilities: new Map<string, TypedMechanic>([
    ['center', { kind: 'stat-add', stat: 'attack', value: 5 }],
    ['first-move', { kind: 'passive-reference', passiveSkillId: passive.id }],
  ]) };
  const action = { ...move, actorPairId: pair.id };
  const apply = (effects: TypedMechanic[]) => applyActionWithTeamTriggers(initialBattleState([pair.id, 'ally']), action,
    new Map([[pair.id, effects]]), [action]);
  assert.equal(apply(mechanicsForBuild(build, lookup)).pairStates.ally!.specialMovesUpNext, 0);
  build.selectedGridCellIds = [1];
  const effects = mechanicsForBuild(build, lookup);
  assert.equal(effects.filter(m => m.kind === 'first-move-next').length, 1);
  assert.ok(effects.includes(sibling));
  const state = apply(effects);
  assert.equal(state.pairStates[pair.id]!.specialMovesUpNext, 1);
  assert.equal(state.pairStates.ally!.specialMovesUpNext, 1);
  assert.equal(state.pairStates[pair.id]!.criticalRateRank, 1);
  const again = applyActionWithTeamTriggers(state, action, new Map([[pair.id, effects]]), [action]);
  assert.equal(again.pairStates.ally!.specialMovesUpNext, 1);
  assert.equal(again.pairStates[pair.id]!.criticalRateRank, 2);
});
