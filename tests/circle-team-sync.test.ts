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

// Models 16017302/03: party Sync PowerBoost 0.2/0.3, BattleCircleActive.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
// checkCondition checks any active circle; these are fixed additive power coefficients.
// https://pomatools.site/assets/index-C82dByet.js
// SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
const source = (rank: 2 | 3) => ({ id: 16017300 + rank, name: `Circle: Team S-Moves \u2191 ${rank}`,
  description: 'Powers up the sync moves of all allied sync pairs when a circle applies to the allied field of play.', childIds: [] as number[] });

test('circle team sync decoder preserves the complete sourced clause and rank', () => {
  for (const rank of [2, 3] as const) {
    const passive = source(rank);
    assert.deepEqual(decodeKnownDamagePassive(passive), [{ kind: 'damage-boost', scope: 'sync',
      additive: rank / 10, target: 'all-allies', condition: { kind: 'allied-circle-active' } }]);
    for (const change of [{ description: passive.description + ' Raises Attack.' },
      { description: passive.description.replace('sync moves', 'moves') },
      { description: passive.description.replace('allied field', 'opposing field') },
      { description: passive.description.replace('all allied sync pairs', 'the user') },
      { childIds: [123] }, { name: source(rank === 2 ? 3 : 2).name }, { id: 42 },
      { id: 16017304, name: 'Circle: Team S-Moves \u2191 4' }]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
    }
  }
});

test('circle team sync works for every owner, selected grid and unlocked superawakening', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const ids = ['10360000000', '10366000000', '10162900000', '10365000000'];
  const pairs = ids.map(id => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original, `relevant pair ${id}`);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100;
    const move = pair.moves.find(candidate => candidate.basePower > 0)!;
    assert.ok(move); move.basePower = 100;
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'circle-grid', energyCost: 5, x: 1, z: -1 }];
    return pair;
  });
  for (const focalPair of pairs) {
    const others = pairs.filter(pair => pair.id !== focalPair.id).slice(0, 2);
    const makeBuild = (pair: StructuredPair): PairBuildSelection => ({
      pair: structuredClone(pair), moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 },
    });
    const firstPartner = others[0];
    const secondPartner = others[1];
    assert.ok(firstPartner);
    assert.ok(secondPartner);
    const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
      makeBuild(focalPair), makeBuild(firstPartner), makeBuild(secondPartner),
    ];
    const actions = actionsForBuilds(builds);
    const sync = actions.find(action => action.actorPairId === focalPair.id && action.kind === 'sync')!;
    const move = actions.find(action => action.actorPairId === focalPair.id && action.kind === 'move' && action.damageCategory)!;
    assert.ok(sync); assert.ok(move);
    const initial = initialBattleState(builds.map(build => build.pair.id));
    const circle: TimedField = { kind: 'circle', id: 'Unova Circle (Physical)', side: 'allies', remainingActions: null, remainingDurationSeconds: 10 };
    for (const rank of [2, 3] as const) for (const owner of [0, 1, 2]) for (const origin of ['grid', 'superawakening'] as const) {
      const selected = structuredClone(builds);
      const ownerBuild = selected[owner]!;
      if (origin === 'grid') ownerBuild.selectedGridCellIds = [1];
      else { ownerBuild.pair.superawakening = { maxLevel: 5, passiveId: source(rank).id, passiveSkillIds: [source(rank).id] }; ownerBuild.superawakeningLevel = 5; }
      const effects = decodeKnownDamagePassive(source(rank));
      const mechanics = { gridAbilities: new Map<string, TypedMechanic>([['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
        ['circle-grid', { kind: 'passive-reference', passiveSkillId: source(rank).id }]]), passives: new Map([[source(rank).id, effects]]) };
      const context = { builds: selected, mechanics, weaknessTypeId: 99, opponentCount: 1 as const,
        enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
      const power = (fields: TimedField[], action = sync) => evaluateActionDamage({ ...initial, fields }, action, context)!.damage.movePower;
      const base = power([]);
      assert.equal(power([circle]), Math.floor(base * (1 + rank / 10)));
      assert.equal(power([{ ...circle, id: 'Pasio Circle (Defensive)' }]), Math.floor(base * (1 + rank / 10)));
      assert.equal(power([{ ...circle, side: 'opponents' }]), base);
      assert.equal(power([{ ...circle, remainingActions: 0 }]), base);
      assert.equal(power([{ ...circle, remainingDurationSeconds: 0 }]), base);
      assert.equal(power(advanceBattleTime({ ...initial, fields: [circle] }, 10).fields), base);
      assert.equal(power([circle], move), power([], move));
      if (origin === 'grid') ownerBuild.selectedGridCellIds = [];
      else ownerBuild.superawakeningLevel = 4;
      assert.equal(power([circle]), power([]), 'unselected or locked passive stays inactive');
    }
    builds[0].pair.passiveSkillIds = [16017302]; builds[1].pair.passiveSkillIds = [16017303];
    const stacked = evaluateActionDamage({ ...initial, fields: [circle] }, sync, {
      builds, mechanics: { gridAbilities: new Map(), passives: new Map([
        [16017302, decodeKnownDamagePassive(source(2))], [16017303, decodeKnownDamagePassive(source(3))],
      ]) }, weaknessTypeId: 99, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
    })!;
    assert.equal(stacked.damage.movePower, 150, '20% + 30%, each owner once');
  }
});

test('circle targeted boost override validation rejects malformed parameters', () => {
  const mechanic = decodeKnownDamagePassive(source(3))[0]!;
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic])), [mechanic]);
  for (const change of [{ additive: -1 }, { additive: '0.3' }, { scope: 'trainer' },
    { target: 'opponents' }, { condition: { kind: 'allied-circle-active', circle: 'Unova' } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, ...change }])));
  }
});
