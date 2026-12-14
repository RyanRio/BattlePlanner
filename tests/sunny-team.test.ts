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

// Calculator reference models 13082802/03: PowerBoost, MoveAndSync, party, Weather, 0.2/0.3.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const source = (rank: 2 | 3) => ({ id: 13082800 + rank,
  name: `Sunny: Team P-Moves \u2191 & S-Moves \u2191 ${rank}`,
  description: 'Powers up the moves and sync moves of all allied sync pairs when the weather is sunny.', childIds: [] as number[] });

test('sunny team decoder preserves ranks, scopes and complete clause', () => {
  for (const rank of [2, 3] as const) {
    const passive = source(rank);
    const effects = decodeKnownDamagePassive(passive);
    assert.deepEqual(effects, ['move', 'sync'].map(scope => ({ kind: 'damage-boost', scope,
      additive: rank / 10, target: 'all-allies', condition: { kind: 'weather', weather: 'sun' } })));
    assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
    for (const change of [{ description: passive.description + ' Raises Attack.' },
      { description: passive.description.replace('sunny', 'rainy') },
      { description: passive.description.replace('all allied sync pairs', 'the user') },
      { description: passive.description.replace('moves and sync moves', 'moves') },
      { childIds: [123] }, { id: 42 }, { name: source(rank === 2 ? 3 : 2).name },
      { id: 13082804, name: 'Sunny: Team P-Moves \u2191 & S-Moves \u2191 4' }]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
    }
    for (const change of [{ additive: -1 }, { scope: 'trainer' }, { target: 'opponents' }]) {
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])));
    }
  }
});

test('sunny team replay applies once per owner to all allies, base and selected grid, only in active sun', async () => {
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
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'sun-grid', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    makeBuild('10284000000'), makeBuild('10019900000'), makeBuild('10289100000'),
  ];
  const actions = actionsForBuilds(builds);
  const initial = initialBattleState(builds.map(build => build.pair.id));
  const sun: TimedField = { kind: 'weather', id: 'sunny', side: 'allies', remainingActions: null, remainingDurationSeconds: 10 };
  for (const rank of [2, 3] as const) for (const owner of [0, 1, 2]) for (const origin of ['base', 'grid'] as const) {
    const selected = structuredClone(builds);
    if (origin === 'base') selected[owner]!.pair.passiveSkillIds = [source(rank).id];
    else selected[owner]!.selectedGridCellIds = [1];
    const context = { builds: selected, mechanics: {
      gridAbilities: new Map<string, TypedMechanic>([['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
        ['sun-grid', { kind: 'passive-reference', passiveSkillId: source(rank).id }]]),
      passives: new Map([[source(rank).id, decodeKnownDamagePassive(source(rank))]]),
    }, weaknessTypeId: 99, opponentCount: 1 as const,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
    for (const build of builds) for (const kind of ['move', 'sync']) {
      const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
      assert.ok(action);
      const power = (fields: TimedField[]) => evaluateActionDamage({ ...initial, fields }, action, context)!.damage.movePower;
      assert.equal(power([]), 100);
      assert.equal(power([sun]), rank === 2 ? 120 : 130);
      assert.equal(power([{ ...sun, variant: 'ex' }]), rank === 2 ? 120 : 130);
      for (const id of ['rain', 'sandstorm', 'hail', 'unknown']) assert.equal(power([{ ...sun, id }]), 100);
      assert.equal(power([{ ...sun, remainingActions: 0 }]), 100);
      assert.equal(power([{ ...sun, remainingDurationSeconds: 0 }]), 100);
      assert.equal(power(advanceBattleTime({ ...initial, fields: [sun] }, 10).fields), 100);
    }
    if (origin === 'grid') {
      selected[owner]!.selectedGridCellIds = [];
      const action = actions.find(action => action.kind === 'sync')!;
      assert.equal(evaluateActionDamage({ ...initial, fields: [sun] }, action, context)!.damage.movePower, 100);
    }
  }
  builds[0].pair.passiveSkillIds = [13082802];
  builds[1].pair.passiveSkillIds = [13082803];
  const mechanics = { gridAbilities: new Map<string, TypedMechanic>(), passives: new Map([
    [13082802, decodeKnownDamagePassive(source(2))], [13082803, decodeKnownDamagePassive(source(3))],
  ]) };
  const sync = actions.find(action => action.kind === 'sync')!;
  const stacked = evaluateActionDamage({ ...initial, fields: [sun] }, sync, { builds, mechanics,
    weaknessTypeId: 99, opponentCount: 1, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } });
  assert.equal(stacked!.damage.movePower, 150);
});
