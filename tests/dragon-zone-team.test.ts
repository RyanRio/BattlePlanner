import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TimedField } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { advanceBattleTime, initialBattleState } from '../src/engine/battle-state.js';

// Calculator reference model 13083702: party Move PowerBoost 0.2, Zone logic.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const source = { id: 13083702, name: 'Dragon Zone: Team Moves \u2191 2', childIds: [] as number[],
  description: 'Powers up the moves of all allied sync pairs when the zone is a Dragon Zone.' };

test('Dragon Zone team moves decodes only the evidenced rank and complete clause', () => {
  const effects = decodeKnownDamagePassive(source);
  assert.deepEqual(effects, [{ kind: 'damage-boost', scope: 'move', target: 'all-allies', additive: 0.2,
    condition: { kind: 'zone', zone: 'Dragon' } }]);
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  for (const change of [{ id: 42 }, { id: 13083703, name: 'Dragon Zone: Team Moves \u2191 3' },
    { name: 'Dragon Zone: Team Moves \u2191 1' }, { childIds: [123] },
    { description: source.description + ' Raises Attack.' },
    { description: source.description.replace('Dragon Zone', 'Flying Zone') },
    { description: source.description.replace('all allied sync pairs', 'the user') },
    { description: source.description.replace('the moves', 'the moves and sync moves') }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
});

test('Dragon Zone team moves activates for every ally, stacks by owner and excludes sync', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const makeBuild = (id: string): PairBuildSelection => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100;
    const move = pair.moves.find(candidate => candidate.basePower > 0);
    assert.ok(move); move.basePower = 100;
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'dragon-grid', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    makeBuild('10284000000'), makeBuild('10019900000'), makeBuild('10289100000'),
  ];
  const actions = actionsForBuilds(builds);
  const initial = initialBattleState(builds.map(build => build.pair.id));
  const zone: TimedField = { kind: 'zone', id: 'Dragon Zone', side: 'allies', remainingActions: null, remainingDurationSeconds: 10 };
  const mechanics = {
    gridAbilities: new Map<string, TypedMechanic>([['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
      ['dragon-grid', { kind: 'passive-reference', passiveSkillId: source.id }]]),
    passives: new Map([[source.id, decodeKnownDamagePassive(source)]]),
  };
  const context = { builds, mechanics, weaknessTypeId: 99, opponentCount: 1 as const,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
  for (const owner of [0, 1, 2]) for (const origin of ['base', 'grid'] as const) {
    const selected = structuredClone(builds);
    if (origin === 'base') selected[owner]!.pair.passiveSkillIds = [source.id];
    else selected[owner]!.selectedGridCellIds = [1];
    for (const build of builds) for (const kind of ['move', 'sync']) {
      const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
      assert.ok(action);
      const power = (fields: TimedField[]) => evaluateActionDamage({ ...initial, fields }, action, { ...context, builds: selected })!.damage.movePower;
      assert.equal(power([]), 100);
      assert.equal(power([zone]), kind === 'move' ? 120 : 100);
      assert.equal(power([{ ...zone, variant: 'ex' }]), kind === 'move' ? 120 : 100);
      for (const id of ['Flying Zone', 'Rock Zone', 'Fairy Zone', 'unknown']) assert.equal(power([{ ...zone, id }]), 100);
      assert.equal(power([{ ...zone, remainingActions: 0 }]), 100);
      assert.equal(power([{ ...zone, remainingDurationSeconds: 0 }]), 100);
      assert.equal(power(advanceBattleTime({ ...initial, fields: [zone] }, 10).fields), 100);
      if (origin === 'grid') {
        selected[owner]!.selectedGridCellIds = [];
        assert.equal(power([zone]), 100);
        selected[owner]!.selectedGridCellIds = [1];
      }
    }
  }
  builds[0].pair.passiveSkillIds = [source.id];
  builds[1].selectedGridCellIds = [1];
  for (const build of builds) for (const kind of ['move', 'sync']) {
    const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
    assert.ok(action);
    assert.equal(evaluateActionDamage({ ...initial, fields: [zone] }, action, context)!.damage.movePower, kind === 'move' ? 140 : 100);
  }
});
