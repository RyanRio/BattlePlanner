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

// Models 16030505/09: personal Sync PowerBoost 0.5/0.9, BattleCircleActive.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
// Calculator checkCondition; fixed values, no dynamic scaling table.
// https://pomatools.site/assets/index-C82dByet.js
// SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
const source = (rank: 5 | 9) => ({ id: 16030500 + rank, name: `Circle: S-Moves \u2191 ${rank}`,
  description: 'Powers up the user\u2019s sync move when a circle applies to the allied field of play.', childIds: [] as number[] });

test('personal circle sync decodes only the complete sourced ranks and clause', () => {
  for (const rank of [5, 9] as const) {
    const passive = source(rank);
    const expected = [{ kind: 'damage-boost', scope: 'sync', additive: rank === 5 ? 0.5 : 0.9,
      target: 'self', condition: { kind: 'allied-circle-active' } }];
    assert.deepEqual(decodeKnownDamagePassive(passive), expected);
    assert.deepEqual(parseMechanicList(JSON.stringify(expected)), expected);
    assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: passive.description.replace('\u2019', "'") }), expected);
    for (const change of [{ description: passive.description + ' Raises Attack.' },
      { description: passive.description.replace('sync move', 'moves') },
      { description: passive.description.replace('allied field', 'opposing field') },
      { description: passive.description.replace('user\u2019s sync move', 'sync moves of all allied sync pairs') },
      { childIds: [123] }, { id: 42 }, { name: source(rank === 5 ? 9 : 5).name },
      { id: 16030504, name: 'Circle: S-Moves \u2191 4' }]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
    }
  }
});

test('personal circle sync activates only for its owner through base and selected grid sources', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const builds = ['10360000000', '10366000000', '10365000000'].map(id => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100;
    const damagingMove = pair.moves.find(move => move.basePower > 0);
    assert.ok(damagingMove); damagingMove.basePower = 100;
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'circle-grid', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } } as PairBuildSelection;
  }) as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  const initial = initialBattleState(builds.map(build => build.pair.id));
  const circle: TimedField = { kind: 'circle', id: 'Pasio Circle (Defensive)', side: 'allies', remainingActions: null, remainingDurationSeconds: 10 };
  for (const rank of [5, 9] as const) for (const owner of [0, 1, 2]) for (const origin of ['base', 'grid'] as const) {
    const selected = structuredClone(builds);
    const ownerBuild = selected[owner]!;
    if (origin === 'base') ownerBuild.pair.passiveSkillIds = [source(rank).id];
    else ownerBuild.selectedGridCellIds = [1];
    const mechanics = { gridAbilities: new Map<string, TypedMechanic>([
      ['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
      ['circle-grid', { kind: 'passive-reference', passiveSkillId: source(rank).id }],
    ]), passives: new Map([[source(rank).id, decodeKnownDamagePassive(source(rank))]]) };
    const context = { builds: selected, mechanics, weaknessTypeId: 99, opponentCount: 1 as const,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
    for (const build of selected) {
      const actions = actionsForBuilds(selected);
      const sync = actions.find(action => action.actorPairId === build.pair.id && action.kind === 'sync');
      const move = actions.find(action => action.actorPairId === build.pair.id && action.kind === 'move' && action.damageCategory);
      assert.ok(sync); assert.ok(move);
      const power = (fields: TimedField[], action = sync) => evaluateActionDamage({ ...initial, fields }, action, context)!.damage.movePower;
      assert.equal(power([]), 100);
      const expected = build.pair.id === ownerBuild.pair.id ? (rank === 5 ? 150 : 190) : 100;
      assert.equal(power([circle]), expected);
      assert.equal(power([{ ...circle, id: 'Unova Circle (Physical)' }]), expected);
      assert.equal(power([circle, { ...circle, id: 'Unova Circle (Special)' }]), expected, 'multiple circles do not multiply activation');
      assert.equal(power([{ ...circle, side: 'opponents' }]), 100);
      assert.equal(power([{ ...circle, remainingActions: 0 }]), 100);
      assert.equal(power([{ ...circle, remainingDurationSeconds: 0 }]), 100);
      assert.equal(power(advanceBattleTime({ ...initial, fields: [circle] }, 10).fields), 100);
      assert.equal(power([circle], move), power([], move));
      if (build.pair.id === ownerBuild.pair.id) {
        mechanics.passives.set(source(rank).id, [...decodeKnownDamagePassive(source(rank)),
          { kind: 'damage-boost', scope: 'sync', additive: 0.2, target: 'self', condition: { kind: 'always' } }]);
        assert.equal(power([circle]), rank === 5 ? 170 : 210, 'power boosts stack additively');
        mechanics.passives.set(source(rank).id, decodeKnownDamagePassive(source(rank)));
      }
    }
    ownerBuild.pair.passiveSkillIds = []; ownerBuild.selectedGridCellIds = [];
    const sync = actionsForBuilds(selected).find(action => action.actorPairId === ownerBuild.pair.id && action.kind === 'sync');
    assert.ok(sync);
    assert.equal(evaluateActionDamage({ ...initial, fields: [circle] }, sync, context)!.damage.movePower, 100);
  }
});
