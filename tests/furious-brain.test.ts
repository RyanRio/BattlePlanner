import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { AttackEvaluation, PairBuildSelection } from '../src/domain/scenario.js';
import { decodeGridAbility, decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import type { MechanicsLookup } from '../src/engine/scenario.js';


const source = { id: 13014901, name: 'Furious Brain', description:
  'The more the user\u2019s Sp. Atk is raised, the more it powers up the user\u2019s moves.', childIds: [] as number[] };
const effects = decodeKnownDamagePassive(source);

test('Furious Brain requires the entire verified source and excludes compound clauses', () => {
  assert.deepEqual(effects, [{ kind: 'stat-rank-scaled-damage-boost', scope: 'move', subject: 'user', stat: 'specialAttack',
    direction: 'raised', multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }]);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replaceAll('\u2019', "'") }), effects);
  for (const description of [source.description + ' Raises Sp. Atk by one rank.',
    source.description.replace('Sp. Atk', 'Attack'), source.description.replace('Sp. Atk', 'Speed'),
    source.description.replace('raised', 'lowered'), source.description.replace('moves', 'sync move'),
    source.description.replaceAll('user', 'target')]) {
    assert.equal(decodeKnownDamagePassive({ ...source, description })[0]?.kind, 'unsupported');
  }
  for (const change of [{ childIds: [123] }, { id: 13014902 }, { name: 'Unverified Sp. Atk Skill' }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
});

test('Sp. Atk rank scaling is valid mechanic language; invalid parameters still reject', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  for (const change of [{ scope: 'max' }, { subject: 'target' }, { stat: 'hp' }, { direction: 'any' },
    { multipliers: [0, 0.3] }, { multipliers: [1, 1, 1, 1, 1, 1, 1] },
    { multipliers: [0, -0.05, 0.1, 0.15, 0.2, 0.25, 0.3] },
    { multipliers: [0, null, 0.1, 0.15, 0.2, 0.25, 0.3] }, { chance: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])), /invalid stat rank/);
  }
});

test('selected grid Furious Brain uses replay Sp. Atk for physical and special moves, not syncs or allies', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const reference = decodeGridAbility({ abilityId: 'furious-brain-fixture', type: 7, passiveId: 13014901, moveId: 0, value: 0 });
  assert.deepEqual(reference, { kind: 'passive-reference', passiveSkillId: 13014901 });
  // Only the supplied relevant pairs; Physical is a synthetic category variant.
  // Normalize power and remove other effects to isolate this reusable grid mechanic.
  for (const id of ['10008410000', '10004000001', '10089000003', '10357100000']) {
    for (const category of ['Special', 'Physical']) {
      const original = data.pairs.find(pair => pair.id === id)!;
      assert.ok(original);
      const originalMove = original.moves.find(move => move.category === 'Special' && move.basePower > 0)!;
      assert.ok(originalMove);
      const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
        moves: [{ ...originalMove, category: category as 'Special' | 'Physical', basePower: 100, description: null }],
        syncMove: original.syncMove && { ...original.syncMove, description: null },
        grid: [{ cellId: 1, abilityId: 'center-fixture', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
          { cellId: 2, abilityId: 'furious-brain-fixture', energyCost: 10, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
      delete pair.superawakening; delete pair.forms;
      const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [2], gear: { attack: 0, specialAttack: 0 } };
      const partner = (id: string): PairBuildSelection => ({ ...build, selectedGridCellIds: [], pair: { ...pair, id } });
      const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('fixture-partner-1'), partner('fixture-partner-2')];
      const actions = actionsForBuilds(builds);
      const move = actions.find(action => action.kind === 'move' && action.actorPairId === pair.id)!;
      const sync = actions.find(action => action.kind === 'sync' && action.actorPairId === pair.id)!;
      assert.ok(move); assert.ok(sync);
      const state = { ...initialBattleState(builds.map(b => b.pair.id)), syncCountdown: 0, enforceGauge: false };
      const mechanics = (extra: TypedMechanic[] = []): MechanicsLookup => ({
        gridAbilities: new Map<string, TypedMechanic>([['center-fixture', { kind: 'stat-add', stat: 'hp', value: 0 }], ['furious-brain-fixture', reference]]),
        passives: new Map([[13014901, [...effects, ...extra]]]),
      });
      const enemy = { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} };
      const evaluate = (rank: number, attack = 0, speed = 0, action = move, selected = true, extra: TypedMechanic[] = []): AttackEvaluation => {
        const ranked = structuredClone(state);
        ranked.pairStates[pair.id]!.specialAttackRank = rank;
        ranked.pairStates[pair.id]!.attackRank = attack;
        ranked.pairStates[pair.id]!.speedRank = speed;
        ranked.pairStates['fixture-partner-1']!.specialAttackRank = 6;
        return evaluateActionDamage(ranked, action, { builds: [{ ...build, selectedGridCellIds: selected ? [2] : [] }, builds[1], builds[2]],
          mechanics: mechanics(extra), weaknessTypeId: 5, opponentCount: 1, enemy })!;
      };
      const expectedPowers = [100, 105, 110, 115, 120, 125, 130];
      for (let rank = 0; rank <= 6; rank++) {
        assert.equal(evaluate(rank).exact, true, 'selected grid effect executes without unsupported warnings');
        assert.equal(evaluate(rank).damage.movePower, expectedPowers[rank]);
        assert.equal(evaluate(rank).damage.attack, evaluate(rank, 0, 0, move, false).damage.attack, 'this passive does not buff attacking stats');
    }
    for (const rank of [-6, -1, NaN]) assert.equal(evaluate(rank).damage.movePower, 100);
    assert.equal(evaluate(9).damage.movePower, 130);
    assert.equal(evaluate(0, 6, 6).damage.movePower, 100, 'Attack/Speed and ally Sp. Atk do not activate scaling');
    assert.equal(evaluate(6, 0, 0, move, false).damage.movePower, 100, 'unselected grid has no effect');
    assert.equal(evaluate(6, 0, 0, sync).damage.movePower, evaluate(0, 0, 0, sync).damage.movePower);
    assert.equal(evaluate(6, 0, 0, move, true, [{ kind: 'damage-boost', scope: 'move', additive: 0.2,
      condition: { kind: 'always' } }]).damage.movePower, 150, '30% + 20% is additive');
    }
  }
});
