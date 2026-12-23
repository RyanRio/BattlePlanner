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

// Calculator models 13084303/05: PowerBoost, MoveAndSync, self, Zone, 0.3/0.5.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const source = (rank: 3 | 5) => ({ id: 13084300 + rank,
  name: `Dragon Zone: P-Moves \u2191 & S-Moves \u2191 ${rank}`,
  description: 'Powers up the user\u2019s moves and sync move when the zone is a Dragon Zone.', childIds: [] as number[] });

test('Dragon Zone ranks preserve both personal scopes and reject incomplete matches', () => {
  for (const rank of [3, 5] as const) {
    const passive = source(rank);
    const expected = ['move', 'sync'].map(scope => ({ kind: 'damage-boost', scope, target: 'self',
      additive: rank === 3 ? 0.3 : 0.5, condition: { kind: 'zone', zone: 'Dragon' } }));
    assert.deepEqual(decodeKnownDamagePassive(passive), expected);
    assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: passive.description.replace('\u2019', "'") }), expected);
    assert.deepEqual(parseMechanicList(JSON.stringify(expected)), expected);
    for (const change of [{ description: passive.description + ' Raises Speed.' },
      { description: passive.description.replace('Dragon Zone', 'Fairy Zone') },
      { description: passive.description.replace('the user\u2019s', 'all allies\u2019') },
      { description: passive.description.replace('moves and sync move', 'moves') },
      { childIds: [123] }, { id: 42 }, { name: source(rank === 3 ? 5 : 3).name },
      { id: 13084304, name: 'Dragon Zone: P-Moves \u2191 & S-Moves \u2191 4' }]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
    }
    for (const condition of [{ kind: 'zone' }, { kind: 'zone', zone: 'unknown' },
      { kind: 'zone', zone: 15 }, { kind: 'zone', zone: 'Dragon', chance: 0.5 }]) {
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...expected[0], condition }])));
    }
    for (const change of [{ additive: -1 }, { additive: null }, { scope: 'trainer' }, { target: 'opponents' }]) {
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...expected[0], ...change }])));
    }
  }
});

test('selected grid boosts only its owner in active Dragon Zone, with additive stacking and move binding', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const makeBuild = (id: string): PairBuildSelection => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100; pair.syncMove.description = null;
    for (const move of pair.moves) if (move.basePower > 0) { move.basePower = 100; move.description = null; }
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'dragon-grid', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    makeBuild('10116900000'), makeBuild('10000400000'), makeBuild('10000400000'),
  ];
  // A duplicate synthetic control fills the simulator's three-pair team slot.
  builds[2].pair.id = 'control';
  const actions = actionsForBuilds(builds);
  const initial = initialBattleState(builds.map(build => build.pair.id));
  const dragon: TimedField = { kind: 'zone', id: 'Dragon Zone', side: 'allies', remainingActions: null, remainingDurationSeconds: 10 };
  for (const rank of [3, 5] as const) for (const owner of [0, 1]) {
    const selected = structuredClone(builds);
    selected[owner]!.selectedGridCellIds = [1];
    const effects = decodeKnownDamagePassive(source(rank));
    const gridAbilities = new Map<string, TypedMechanic>([
      ['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
      ['dragon-grid', { kind: 'passive-reference', passiveSkillId: source(rank).id }],
    ]);
    const context = { builds: selected, mechanics: { gridAbilities, passives: new Map([[source(rank).id, effects]]) },
      weaknessTypeId: 99, opponentCount: 1 as const,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
    for (const build of builds) for (const kind of ['move', 'sync']) {
      const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
      assert.ok(action);
      const power = (fields: TimedField[]) => evaluateActionDamage({ ...initial, fields }, action, context)!.damage.movePower;
      assert.equal(power([]), 100);
      assert.equal(power([dragon]), build.pair.id === selected[owner]!.pair.id ? (rank === 3 ? 130 : 150) : 100);
      assert.equal(power([{ ...dragon, variant: 'ex' }]), power([dragon]));
      assert.equal(power([{ ...dragon, id: 'Fairy Zone' }]), 100);
      assert.equal(power([{ ...dragon, remainingActions: 0 }]), 100);
      assert.equal(power([{ ...dragon, remainingDurationSeconds: 0 }]), 100);
      assert.equal(power(advanceBattleTime({ ...initial, fields: [dragon] }, 10).fields), 100);
    }
    const sync = actions.find(action => action.actorPairId === selected[owner]!.pair.id && action.kind === 'sync')!;
    effects.push({ kind: 'damage-boost', scope: 'sync', target: 'self', additive: 0.2, condition: { kind: 'always' } });
    assert.equal(evaluateActionDamage({ ...initial, fields: [dragon] }, sync, context)!.damage.movePower, rank === 3 ? 150 : 170);
    effects.pop();
    const move = actions.find(action => action.actorPairId === selected[owner]!.pair.id && action.kind === 'move' && action.damageCategory)!;
    gridAbilities.set('dragon-grid', { kind: 'additional-move-effect', moveId: Number(move.id), passiveSkillId: source(rank).id });
    assert.equal(evaluateActionDamage({ ...initial, fields: [dragon] }, move, context)!.damage.movePower, rank === 3 ? 130 : 150);
    assert.equal(evaluateActionDamage({ ...initial, fields: [dragon] }, sync, context)!.damage.movePower, 100);
    selected[owner]!.selectedGridCellIds = [];
    assert.equal(evaluateActionDamage({ ...initial, fields: [dragon] }, move, context)!.damage.movePower, 100);
  }
});
