import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';

// Calculator model 13081402: party Move PowerBoost, Abnormal/opponent poison, 0.2.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const source = { id: 13081402, name: 'Opp Poisoned: Team Moves \u2191 2',
  description: 'Powers up the moves of all allied sync pairs when attacking a target that is poisoned or badly poisoned.',
  childIds: [] as number[] };

test('poison team decoder preserves the complete clause and rejects unsourced variants', () => {
  assert.deepEqual(decodeKnownDamagePassive(source), [{ kind: 'damage-boost', scope: 'move',
    target: 'all-allies', additive: 0.2, condition: { kind: 'target-status', status: 'poisoned' } }]);
  for (const change of [
    { id: 42 }, { id: 13081403, name: 'Opp Poisoned: Team Moves \u2191 3' },
    { name: 'Opp Poisoned: Team Moves \u2191 9' }, { childIds: [123] },
    { description: source.description + ' Raises Attack.' },
    { description: source.description.replace('moves of all allied sync pairs', 'user\u2019s moves') },
    { description: source.description.replace('the moves', 'the moves and sync moves') },
    { description: source.description.replace('poisoned or badly poisoned', 'burned') },
    { description: source.description.replace('a target', 'the user') },
    { description: source.description.replace('poisoned or badly poisoned', 'poisoned') },
  ]) assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
});

test('poison team numerical replay covers target states, every ally, grid, superawakening and stacking', async () => {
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
  const mechanics = {
    gridAbilities: new Map<string, TypedMechanic>([['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
      ['boost', { kind: 'passive-reference', passiveSkillId: source.id }]]),
    passives: new Map<number, TypedMechanic[]>([[source.id, decodeKnownDamagePassive(source)]]),
  };
  for (const owner of [0, 1, 2]) for (const origin of ['base', 'grid', 'superawakening'] as const) {
    const selected = structuredClone(builds);
    const provider = selected[owner]!;
    if (origin === 'base') provider.pair.passiveSkillIds = [source.id];
    if (origin === 'grid') provider.selectedGridCellIds = [1];
    if (origin === 'superawakening') {
      provider.moveLevel = 5;
      provider.pair.superawakening = { maxLevel: 5, passiveId: source.id, passiveSkillIds: [source.id] };
      provider.superawakeningLevel = 5;
    }
    const power = (action: typeof actions[number], conditions: string[]) => evaluateActionDamage(initial, action, {
      builds: selected, mechanics, weaknessTypeId: 99, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions },
    })!.damage.movePower;
    for (const build of builds) for (const kind of ['move', 'sync']) {
      const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
      assert.ok(action);
      const baseline = power(action, []);
      if (origin !== 'superawakening') assert.equal(baseline, 100);
      for (const conditions of [['burned'], ['paralyzed'], ['trapped']]) assert.equal(power(action, conditions), baseline);
      for (const status of ['poisoned', 'badly poisoned']) assert.equal(power(action, [status]), kind === 'move' ? Math.floor(baseline * 1.2) : baseline);
      if (origin === 'grid') {
        provider.selectedGridCellIds = [];
        assert.equal(power(action, ['poisoned']), 100);
        provider.selectedGridCellIds = [1];
      }
      if (origin === 'superawakening') {
        provider.superawakeningLevel = 0;
        assert.equal(power(action, ['poisoned']), power(action, []));
        provider.superawakeningLevel = 5;
      }
    }
    selected.forEach(build => { build.pair.passiveSkillIds = []; build.selectedGridCellIds = []; build.moveLevel = 1; build.superawakeningLevel = 0; delete build.pair.superawakening; });
    selected[0].pair.passiveSkillIds = [source.id]; selected[1].pair.passiveSkillIds = [source.id];
    const move = actions.find(action => action.kind === 'move' && action.damageCategory)!;
    assert.equal(power(move, ['poisoned']), 140);
    assert.equal(power(move, ['badly poisoned']), 140);
    assert.equal(power(move, []), 100);
  }
});
