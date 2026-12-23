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

// Calculator reference models 16014803/05: personal Sync PowerBoost 0.3/0.5.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
// Supplied StatChange models describe raised Attack; fixed coefficients, no stat buff.
// https://pomatools.site/assets/index-C82dByet.js
// SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
const variants = [[16014803, 3, 0.3, 130], [16014805, 5, 0.5, 150]] as const;
const source = (id: number, rank: number) => ({ id, name: `Brawn Sync ${rank}`,
  description: 'Powers up the user\u2019s sync move when its Attack is raised.', childIds: [] as number[] });

test('Brawn Sync decodes only complete sourced variants into existing mechanic language', () => {
  for (const [id, rank, additive] of variants) {
    const passive = source(id, rank);
    const effects = decodeKnownDamagePassive(passive);
    assert.deepEqual(effects, [{ kind: 'damage-boost', scope: 'sync', target: 'self', additive,
      condition: { kind: 'stat-rank', subject: 'user', stat: 'attack', direction: 'raised' } }]);
    assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
    assert.deepEqual(decodeKnownDamagePassive({ ...passive,
      description: passive.description.replace('\u2019', "'") }), effects);
    for (const change of [
      { description: passive.description + ' Raises Attack by one rank.' },
      { description: passive.description.replace('Attack', 'Sp. Atk') },
      { description: passive.description.replace('Attack', 'Speed') },
      { description: passive.description.replace('raised', 'lowered') },
      { description: passive.description.replace('sync move', 'moves') },
      { description: passive.description.replace('the user\u2019s', 'all allies\u2019') },
      { description: passive.description.replace('its Attack', 'the target\u2019s Attack') },
      { description: '' }, { childIds: [16014803] }, { name: 'Brawn Sync 9' },
      { id: 16014804, name: 'Brawn Sync 4' }, { id: 42 }, { name: 'Other skill' },
    ]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
    }
  }
});

test('Brawn Sync selected grid effects use only current user Attack, with fixed additive sync power', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  for (const pairId of ['10215400000', '10290000000']) {
    const original = data.pairs.find(pair => pair.id === pairId);
    assert.ok(original, 'supplied relevant pair exists');
    const originalMove = original.moves.find(move => move.basePower > 0);
    assert.ok(originalMove);
    assert.ok(original.syncMove);
    for (const category of ['Physical', 'Special'] as const) {
      // Synthetic categories isolate scope from damage category; no pair-specific rules.
      const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
        moves: [{ ...originalMove, category, basePower: 100, description: null }],
        // Its own text also raises its power, which is not calculated; drop it to test the passive alone.
        syncMove: { ...original.syncMove, basePower: 100, description: null },
        grid: [{ cellId: 1, abilityId: 'center-fixture', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
          { cellId: 2, abilityId: 'brawn-sync-fixture', energyCost: 5, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
      delete pair.superawakening; delete pair.forms;
      const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [2], gear: { attack: 0, specialAttack: 0 } };
      const partner = (id: string): PairBuildSelection => ({ ...build, selectedGridCellIds: [], pair: { ...pair, id } });
      const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('fixture-ally-1'), partner('fixture-ally-2')];
      const actions = actionsForBuilds(builds);
      const move = actions.find(action => action.kind === 'move' && action.actorPairId === pair.id)!;
      const sync = actions.find(action => action.kind === 'sync' && action.actorPairId === pair.id)!;
      const allySync = actions.find(action => action.kind === 'sync' && action.actorPairId === 'fixture-ally-1')!;
      assert.ok(move); assert.ok(sync); assert.ok(allySync);
      const state = { ...initialBattleState(builds.map(b => b.pair.id)), syncCountdown: 0, enforceGauge: false };
      for (const [id, rank, , expectedPower] of variants) {
        const effects = decodeKnownDamagePassive(source(id, rank));
        const reference = decodeGridAbility({ abilityId: 'brawn-sync-fixture', type: 7, passiveId: id, moveId: 0, value: 0 });
        assert.deepEqual(reference, { kind: 'passive-reference', passiveSkillId: id });
        const evaluate = (attackRank: number, specialAttackRank = 0, action = sync, selected = true, extra: TypedMechanic[] = []) => {
          const ranked = structuredClone(state);
          ranked.pairStates[pair.id]!.attackRank = attackRank;
          ranked.pairStates[pair.id]!.specialAttackRank = specialAttackRank;
          ranked.pairStates['fixture-ally-1']!.attackRank = 6;
          return evaluateActionDamage(ranked, action, {
            builds: [{ ...build, selectedGridCellIds: selected ? [2] : [] }, builds[1], builds[2]],
            mechanics: { gridAbilities: new Map<string, TypedMechanic>([
              ['center-fixture', { kind: 'stat-add', stat: 'hp', value: 0 }], ['brawn-sync-fixture', reference]]),
              passives: new Map([[id, [...effects, ...extra]]]) },
            weaknessTypeId: 5, opponentCount: 1,
            enemy: { defense: 100, specialDefense: 100, defenseRank: 6, specialDefenseRank: 6, typeRebuffRanks: {} },
          })!;
        };
        for (const userRank of [-6, -1, 0]) {
          assert.equal(evaluate(userRank, 6).damage.movePower, 100, 'Sp. Atk, ally and target ranks do not activate this effect');
        }
        for (const userRank of [1, 2, 3, 4, 5, 6]) {
          const result = evaluate(userRank);
          assert.equal(result.exact, true);
          assert.equal(result.damage.movePower, expectedPower, 'fixed boost at every positive rank');
          assert.equal(result.damage.attack, evaluate(userRank, 0, sync, false).damage.attack, 'does not buff attacking stats');
        }
        assert.equal(evaluate(6, 0, sync, false).damage.movePower, 100, 'unselected grid does not activate');
        assert.equal(evaluate(6, 0, move).damage.movePower, 100, 'ordinary moves excluded');
        assert.equal(evaluate(6, 0, allySync).damage.movePower, 100, 'self targeting excludes allies');
        const extra: TypedMechanic[] = [{ kind: 'damage-boost', scope: 'sync', additive: 0.2, condition: { kind: 'always' } }];
        assert.equal(evaluate(6, 0, sync, true, extra).damage.movePower, rank === 3 ? 150 : 170, 'power boosts stack additively');
        assert.equal(evaluate(0, 0, sync, true, extra).damage.movePower, 120, 'other boost remains active');
      }
    }
  }
});
