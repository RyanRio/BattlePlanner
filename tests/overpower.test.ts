import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';

const source = { id: 13011901, name: 'Overpower', description:
  'The more the target\u2019s Sp. Atk is lowered, the more it powers up the user\u2019s moves.', childIds: [] as number[] };
const effects = decodeKnownDamagePassive(source);

test('Overpower decodes only the complete sourced personal move rule', () => {
  assert.deepEqual(effects, [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'move', subject: 'target',
    direction: 'lowered', stats: ['specialAttack'], multipliers: [0, .05, .1, .15, .2, .25, .3] }]);
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replaceAll('\u2019', "'") }), effects);
  for (const description of [source.description + ' Raises Attack by one rank.',
    source.description.replace('target', 'user'), source.description.replace('lowered', 'raised'),
    source.description.replace('moves', 'sync move'), source.description.replace('Sp. Atk', 'Sp. Def'),
    source.description.replace('Sp. Atk is', 'stats are'), source.description.replace('user', 'team')]) {
    assert.equal(decodeKnownDamagePassive({ ...source, description })[0]?.kind, 'unsupported');
  }
  for (const change of [{ id: 123 }, { name: 'Overpower 2' }, { childIds: [123] }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
});

test('target rank scaling validates move scope and rejects invalid parameters', () => {
  for (const change of [{ scope: 'all' }, { scope: 'max' }, { subject: 'user' }, { direction: 'raised' },
    { stats: ['hp'] }, { stats: [] }, { stats: ['specialAttack', 'specialAttack'] },
    { multipliers: [0] }, { multipliers: [1, 2] }, { multipliers: [0, -1] },
    { multipliers: [0, null] }, { chance: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])), /invalid total stat rank/);
  }
});

test('relevant selected grids scale target Sp. Atk for physical and special moves only', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  for (const id of ['10301000000', '10245400000', '10119100000', '10128100000']) {
    const original = data.pairs.find(pair => pair.id === id)!;
    assert.ok(original, `relevant pair ${id} exists`);
    const damagingMove = original.moves.find(move => move.basePower > 0)!;
    assert.ok(damagingMove);
    assert.ok(original.syncMove);
    for (const category of ['Physical', 'Special'] as const) {
      // Isolate this family and exercise both damage categories on relevant pair fixtures.
      const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
        moves: [{ ...damagingMove, category, basePower: 100, description: null }],
        syncMove: { ...original.syncMove!, basePower: 100, description: null },
        grid: [{ cellId: 1, abilityId: 'center-fixture', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
          { cellId: 2, abilityId: 'overpower-fixture', energyCost: 10, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
      delete pair.superawakening; delete pair.forms;
      const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [2], gear: { attack: 0, specialAttack: 0 } };
      const partner = (partnerId: string): PairBuildSelection => ({ ...build, pair: { ...pair, id: partnerId } });
      const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('partner-1'), partner('partner-2')];
      const actions = actionsForBuilds(builds);
      const move = actions.find(action => action.kind === 'move' && action.actorPairId === id)!;
      const sync = actions.find(action => action.kind === 'sync' && action.actorPairId === id)!;
      assert.ok(move); assert.ok(sync);
      const state = { ...initialBattleState(builds.map(b => b.pair.id)), syncCountdown: 0, enforceGauge: false };
      state.pairStates[id]!.attackRank = -6;
      state.pairStates[id]!.specialAttackRank = -6;
      const evaluate = (ranks: Partial<import('../src/domain/scenario.js').EnemyState> = {}, action = move,
        enabled = true, extra: TypedMechanic[] = [], omitSpecialAttackRank = false) => {
        const enemy = { defense: 100, specialDefense: 100, defenseRank: 0, specialAttackRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, ...ranks };
        // Exercise older runtime data without assigning undefined to a typed field.
        if (omitSpecialAttackRank) Reflect.deleteProperty(enemy, 'specialAttackRank');
        return evaluateActionDamage(state, action, {
        builds: [{ ...build, selectedGridCellIds: enabled ? [2] : [] }, builds[1], builds[2]],
        mechanics: { gridAbilities: new Map<string, TypedMechanic>([
          ['center-fixture', { kind: 'stat-add', stat: 'hp', value: 0 }],
          ['overpower-fixture', { kind: 'passive-reference', passiveSkillId: 13011901 }]]),
          passives: new Map([[13011901, [...effects, ...extra]]]) },
        weaknessTypeId: 5, opponentCount: 1,
        enemy })!;
      };
      const expectedPowers = [100, 105, 110, 115, 120, 125, 130];
      for (let rank = 0; rank <= 6; rank++) {
        assert.equal(evaluate({ specialAttackRank: -rank }).damage.movePower, expectedPowers[rank]);
        assert.equal(evaluate({ specialAttackRank: -rank }).exact, true);
        assert.equal(evaluate({ specialAttackRank: rank }).damage.movePower, 100);
      }
      for (const key of ['attackRank', 'defenseRank', 'specialDefenseRank', 'speedRank', 'accuracyRank', 'evasivenessRank', 'criticalRateRank']) {
        assert.equal(evaluate({ [key]: -6 }).damage.movePower, 100, key);
      }
      assert.equal(evaluate({ specialAttackRank: -9 }).damage.movePower, 130);
      assert.equal(evaluate({ specialAttackRank: Number.NaN }).damage.movePower, 100);
      assert.equal(evaluate({}, move, true, [], true).damage.movePower, 100, 'missing target Sp. Atk rank contributes zero');
      assert.equal(evaluate({ specialAttackRank: -6 }, move, false).damage.movePower, 100, 'ally grids do not grant personal scaling');
      assert.equal(evaluate({ specialAttackRank: -6 }, sync).damage.movePower, 100);
      assert.equal(evaluate({ specialAttackRank: -6 }, move, true, [{ kind: 'damage-boost', scope: 'move', additive: .2,
        condition: { kind: 'always' } }]).damage.movePower, 150);
    }
  }
});
