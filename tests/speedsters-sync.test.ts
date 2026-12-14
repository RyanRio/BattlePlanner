import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeGridAbility, decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';

// Calculator reference models 16015803/09: personal Sync PowerBoost, StatChange.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
// checkCondition / StatChange checks current named rank > 0 (fixed boost).
// https://pomatools.site/assets/index-C82dByet.js
// SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
const variants = [[16015803, 3, 0.3, 130, 150], [16015809, 9, 0.9, 190, 210]] as const;
const source = (id: number, rank: number) => ({ id, name: `Speedster\u2019s Sync ${rank}`,
  description: 'Powers up the user\u2019s sync move when its Speed is raised.', childIds: [] as number[] });

test('Speedster sync accepts only complete sourced variants and validates step tables', () => {
  for (const [id, rank, boost] of variants) {
    const passive = source(id, rank);
    const effects = decodeKnownDamagePassive(passive);
    assert.deepEqual(effects, [{ kind: 'stat-rank-scaled-damage-boost', scope: 'sync', subject: 'user',
      stat: 'speed', direction: 'raised', multipliers: [0, boost, boost, boost, boost, boost, boost] }]);
    assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
    assert.deepEqual(decodeKnownDamagePassive({ ...passive, name: passive.name.replace('\u2019', "'"),
      description: passive.description.replace('\u2019', "'") }), effects);
    for (const change of [
      { description: passive.description + ' Raises Speed by one rank.' },
      { description: passive.description.replace('Speed', 'Sp. Atk') },
      { description: passive.description.replace('Speed', 'Attack') },
      { description: passive.description.replace('raised', 'lowered') },
      { description: passive.description.replace('sync move', 'moves') },
      { description: passive.description.replace('its Speed', 'the target\u2019s Speed') },
      { description: passive.description.replace('the user\u2019s', 'all allies\u2019') },
      { description: '' }, { childIds: [16015803] }, { id: 42 }, { name: 'Other skill' },
      { id: 16015805, name: 'Speedster\u2019s Sync 5' }, { name: `Speedster\u2019s Sync ${rank === 3 ? 9 : 3}` },
    ]) assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
  }
});

test('Speedster sync selected grid effects use current self Speed and fixed additive sync power', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  for (const pairId of ['10099400000', '10119100000']) {
    const original = data.pairs.find(pair => pair.id === pairId);
    assert.ok(original); assert.ok(original.syncMove);
    const originalMove = original.moves.find(move => move.category !== 'Status' && move.basePower > 0);
    assert.ok(originalMove);
    const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
      moves: [{ ...originalMove, basePower: 100, description: null }],
      syncMove: { ...original.syncMove, basePower: 100, description: null },
      grid: [{ cellId: 1, abilityId: 'center-fixture', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
        { cellId: 2, abilityId: 'speedster-fixture', energyCost: 5, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
    delete pair.superawakening; delete pair.forms;
    const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [2], gear: { attack: 0, specialAttack: 0 } };
    const partner = (id: string): PairBuildSelection => ({ ...build, selectedGridCellIds: [], pair: { ...pair, id } });
    const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('ally-1'), partner('ally-2')];
    const actions = actionsForBuilds(builds);
    const sync = actions.find(action => action.kind === 'sync' && action.actorPairId === pair.id)!;
    const move = actions.find(action => action.kind === 'move' && action.actorPairId === pair.id)!;
    const allySync = actions.find(action => action.kind === 'sync' && action.actorPairId === 'ally-1')!;
    assert.ok(sync); assert.ok(move); assert.ok(allySync);
    const state = { ...initialBattleState(builds.map(b => b.pair.id)), syncCountdown: 0, enforceGauge: false };
    for (const [id, rank, , expected, stacked] of variants) {
      const effects = decodeKnownDamagePassive(source(id, rank));
      const reference = decodeGridAbility({ abilityId: 'speedster-fixture', type: 7, passiveId: id, moveId: 0, value: 0 });
      assert.deepEqual(reference, { kind: 'passive-reference', passiveSkillId: id });
      const evaluate = (speed: number | undefined, specialAttack = 0, action = sync, selected = true, extra: TypedMechanic[] = []) => {
        const ranked = structuredClone(state);
        if (speed === undefined) Reflect.deleteProperty(ranked.pairStates[pair.id]!, 'speedRank');
        else ranked.pairStates[pair.id]!.speedRank = speed;
        ranked.pairStates[pair.id]!.specialAttackRank = specialAttack;
        ranked.pairStates[pair.id]!.attackRank = 6;
        ranked.pairStates['ally-1']!.speedRank = 6;
        return evaluateActionDamage(ranked, action, {
          builds: [{ ...build, selectedGridCellIds: selected ? [2] : [] }, builds[1], builds[2]],
          mechanics: { gridAbilities: new Map<string, TypedMechanic>([
            ['center-fixture', { kind: 'stat-add', stat: 'hp', value: 0 }], ['speedster-fixture', reference]]),
            passives: new Map([[id, [...effects, ...extra]]]) },
          weaknessTypeId: 5, opponentCount: 1,
          enemy: { defense: 100, specialDefense: 100, defenseRank: 6, specialDefenseRank: 6, speedRank: 6, typeRebuffRanks: {} },
        })!;
      };
      for (let speed = -6; speed <= 6; speed++) {
        const result = evaluate(speed, speed <= 0 ? 6 : 0);
        assert.equal(result.exact, true);
        assert.equal(result.damage.movePower, speed > 0 ? expected : 100);
        assert.equal(result.damage.attack, evaluate(speed, speed <= 0 ? 6 : 0, sync, false).damage.attack, 'does not buff attacking stats');
      }
      assert.equal(evaluate(undefined, 6).damage.movePower, 100);
      assert.equal(evaluate(6, -6).damage.movePower, expected, 'Sp. Atk does not control activation');
      assert.equal(evaluate(6, 0, sync, false).damage.movePower, 100);
      assert.equal(evaluate(6, 0, move).damage.movePower, 100);
      assert.equal(evaluate(6, 0, allySync).damage.movePower, 100);
      const extra: TypedMechanic[] = [{ kind: 'damage-boost', scope: 'sync', additive: 0.2, condition: { kind: 'always' } }];
      assert.equal(evaluate(6, 0, sync, true, extra).damage.movePower, stacked);
      assert.equal(evaluate(0, 0, sync, true, extra).damage.movePower, 120);
    }
  }
});
