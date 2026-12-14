import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';

// Models 16017702/03: party Move PowerBoost, Rebuff-any, fixed 0.2/0.3.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
// checkCondition/Rebuff, getPassiveMultipliers, resolvePassiveSum:
// https://pomatools.site/assets/index-C82dByet.js
// SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
const source = (rank: 2 | 3) => ({ id: 16017700 + rank,
  name: `Opp Rebuff \u2193: Team Moves \u2191 ${rank}`,
  description: 'Powers up the moves of all allied sync pairs when attacking a target with a lowered Type Rebuff.',
  childIds: [] as number[] });

test('rebuff team decoder and mechanic validation preserve the complete sourced clause', () => {
  for (const rank of [2, 3] as const) {
    const passive = source(rank);
    const effects = decodeKnownDamagePassive(passive);
    assert.deepEqual(effects, [{ kind: 'damage-boost', scope: 'move', target: 'all-allies',
      additive: rank === 2 ? 0.2 : 0.3, condition: { kind: 'target-rebuff-lowered' } }]);
    assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
    for (const change of [{ description: passive.description + ' Raises Attack.' },
      { description: passive.description.replace('lowered', 'raised') },
      { description: passive.description.replace('moves of all allied sync pairs', 'user\u2019s moves') },
      { description: passive.description.replace('the moves', 'the moves and sync moves') },
      { childIds: [123] }, { id: 42 }, { name: source(rank === 2 ? 3 : 2).name },
      { id: 16017704, name: 'Opp Rebuff \u2193: Team Moves \u2191 4' }]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
    }
    for (const change of [{ additive: -1 }, { scope: 'trainer' }, { target: 'opponents' },
      { condition: { kind: 'target-rebuff-lowered', typeId: 5 } },
      { condition: { kind: 'target-rebuff-lowered', ranks: -1 } }]) {
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])));
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], target: undefined, ...change }])));
    }
  }
});

test('rebuff team numerical replay covers all relevant allies, grids, scope, stacking and entry order', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const builds = ['10089900000', '10337000000', '10304000000'].map(id => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100; pair.syncMove.description = '';
    for (const move of pair.moves) if (move.basePower > 0) { move.basePower = 100; move.description = ''; }
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'boost', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } } as PairBuildSelection;
  }) as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  const actions = actionsForBuilds(builds);
  const initial = initialBattleState(builds.map(build => build.pair.id));
  for (const rank of [2, 3] as const) for (const owner of [0, 1, 2]) for (const origin of ['base', 'grid', 'bound'] as const) {
    const selected = structuredClone(builds);
    if (origin === 'base') selected[owner]!.pair.passiveSkillIds = [source(rank).id];
    else selected[owner]!.selectedGridCellIds = [1];
    const boundMove = selected[owner]!.pair.moves.find(move => move.basePower > 0)!;
    const gridEffect: TypedMechanic = origin === 'bound'
      ? { kind: 'additional-move-effect', moveId: boundMove.id, passiveSkillId: source(rank).id }
      : { kind: 'passive-reference', passiveSkillId: source(rank).id };
    const mechanics = { gridAbilities: new Map<string, TypedMechanic>([['center', { kind: 'stat-add', stat: 'attack', value: 0 }], ['boost', gridEffect]]),
      passives: new Map<number, TypedMechanic[]>([[source(rank).id, decodeKnownDamagePassive(source(rank))]]) };
    const power = (action: typeof actions[number], rebuffs: Record<number, number>) => evaluateActionDamage(initial, action, {
      builds: selected, mechanics, weaknessTypeId: 99, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: rebuffs },
    })!.damage.movePower;
    for (const build of builds) for (const kind of ['move', 'sync']) {
      const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
      assert.ok(action);
      const moveId = Number(action.id.split('@')[0]);
      const move = build.pair.moves.find(move => move.id === moveId) ?? build.pair.syncMove!;
      const unrelatedType = move.typeId === 5 ? 2 : 5;
      const active = kind === 'move' && (origin !== 'bound' || moveId === boundMove.id);
      for (const rebuffs of [{}, { [unrelatedType]: 0 }, { [unrelatedType]: 1 }]) assert.equal(power(action, rebuffs), 100);
      for (const depth of [-1, -2, -3]) assert.equal(power(action, { [unrelatedType]: depth }), active ? (rank === 2 ? 120 : 130) : 100);
      // The actor's own lowered rebuff is never the activation subject.
      initial.pairStates[build.pair.id]!.typeRebuffRanks[unrelatedType] = -1;
      assert.equal(power(action, {}), 100);
      if (origin !== 'base') {
        selected[owner]!.selectedGridCellIds = [];
        assert.equal(power(action, { [unrelatedType]: -1 }), 100);
        selected[owner]!.selectedGridCellIds = [1];
      }
    }
    // Two distinct owners add 20% + 30%, not multiplicative 56%.
    selected.forEach(build => { build.pair.passiveSkillIds = []; build.selectedGridCellIds = []; });
    selected[0]!.pair.passiveSkillIds = [16017702]; selected[1]!.pair.passiveSkillIds = [16017703];
    mechanics.passives.set(16017702, decodeKnownDamagePassive(source(2)));
    mechanics.passives.set(16017703, decodeKnownDamagePassive(source(3)));
    const action = actions.find(action => action.kind === 'move' && action.damageCategory)!;
    assert.equal(power(action, { 18: -1 }), 150);
    // An unrelated entry reduction must activate even if listed after the boost.
    mechanics.passives.set(42, [{ kind: 'type-rebuff-change', target: 'opponents', type: 'Fairy', ranks: -1, trigger: 'entry' }]);
    selected[1]!.pair.passiveSkillIds = [];
    for (const ids of [[16017702, 42], [42, 16017702]]) {
      selected[0]!.pair.passiveSkillIds = ids;
      assert.equal(power(action, {}), 120);
      assert.equal(power(action, { 18: 1 }), 100);
    }
  }
});
