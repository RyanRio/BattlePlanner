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
import { evaluateAttack, type MechanicsLookup } from '../src/engine/scenario.js';
import { emptyTeamLibrary, parseTeamLibrary, upsertTeam, upsertBuild, type SavedTeam } from '../src/domain/team-library.js';

const source = { id: 13012301, name: 'Ramming Speed', description:
  'The more the user\u2019s Speed is raised, the more it powers up the user\u2019s moves.', childIds: [] as number[] };
const effects = decodeKnownDamagePassive(source);

test('Ramming Speed requires the entire verified source and excludes compound clauses', () => {
  assert.deepEqual(effects, [{ kind: 'stat-rank-scaled-damage-boost', scope: 'move', subject: 'user', stat: 'speed',
    direction: 'raised', multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }]);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replaceAll('\u2019', "'") }), effects);
  for (const description of [source.description + ' Raises Speed by one rank.',
    source.description.replace('Speed', 'Attack'), source.description.replace('Speed', 'Sp. Atk'),
    source.description.replace('raised', 'lowered'), source.description.replace('moves', 'sync move'),
    source.description.replaceAll('user', 'target')]) {
    assert.equal(decodeKnownDamagePassive({ ...source, description })[0]?.kind, 'unsupported');
  }
  for (const change of [{ childIds: [123] }, { id: 13012302 }, { name: 'Unverified Speed Skill' }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
});

test('Speed rank scaling is valid mechanic language; invalid parameters still reject', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  for (const change of [{ scope: 'max' }, { subject: 'target' }, { stat: 'hp' }, { direction: 'any' },
    { multipliers: [0, 0.3] }, { multipliers: [1, 1, 1, 1, 1, 1, 1] },
    { multipliers: [0, -0.05, 0.1, 0.15, 0.2, 0.25, 0.3] },
    { multipliers: [0, null, 0.1, 0.15, 0.2, 0.25, 0.3] }, { chance: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])), /invalid stat rank/);
  }
});

test('selected grid Ramming Speed uses replay Speed for physical and special moves, not syncs or allies', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const reference = decodeGridAbility({ abilityId: 'ramming-speed-fixture', type: 7, passiveId: 13012301, moveId: 0, value: 0 });
  assert.deepEqual(reference, { kind: 'passive-reference', passiveSkillId: 13012301 });
  // Relevant Barry and Lillie fixtures isolate this family from unrelated passives.
  for (const [id, category] of [['10099400000', 'Physical'], ['10118420000', 'Special']]) {
    const original = data.pairs.find(pair => pair.id === id)!;
    assert.ok(original);
    const originalMove = original.moves.find(move => move.category === category && move.basePower > 0)!;
    assert.ok(originalMove);
    const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
      moves: [{ ...originalMove, basePower: 100, description: null }],
      syncMove: original.syncMove && { ...original.syncMove, description: null },
      grid: [{ cellId: 1, abilityId: 'center-fixture', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
        { cellId: 2, abilityId: 'ramming-speed-fixture', energyCost: 10, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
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
      gridAbilities: new Map<string, TypedMechanic>([['center-fixture', { kind: 'stat-add', stat: 'hp', value: 0 }], ['ramming-speed-fixture', reference]]),
      passives: new Map([[13012301, [...effects, ...extra]]]),
    });
    const enemy = { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} };
    const evaluate = (speed: number | undefined, attack = 0, specialAttack = 0, action = move, selected = true, extra: TypedMechanic[] = []): AttackEvaluation => {
      const ranked = structuredClone(state);
      if (speed === undefined) Reflect.deleteProperty(ranked.pairStates[pair.id]!, 'speedRank');
      else ranked.pairStates[pair.id]!.speedRank = speed;
      ranked.pairStates[pair.id]!.attackRank = attack;
      ranked.pairStates[pair.id]!.specialAttackRank = specialAttack;
      ranked.pairStates['fixture-partner-1']!.speedRank = 6;
      return evaluateActionDamage(ranked, action, { builds: [{ ...build, selectedGridCellIds: selected ? [2] : [] }, builds[1], builds[2]],
        mechanics: mechanics(extra), weaknessTypeId: 5, opponentCount: 1, enemy })!;
    };
    const expectedPowers = [100, 105, 110, 115, 120, 125, 130];
    for (let rank = 0; rank <= 6; rank++) {
      assert.equal(evaluate(rank).exact, true, 'selected grid effect executes without unsupported warnings');
      assert.equal(evaluate(rank).damage.movePower, expectedPowers[rank]);
      assert.equal(evaluate(rank).damage.attack, evaluate(0).damage.attack, 'this passive does not buff attacking stats');
    }
    for (const rank of [-6, -1, undefined, NaN]) assert.equal(evaluate(rank).damage.movePower, 100);
    assert.equal(evaluate(9).damage.movePower, 130);
    assert.equal(evaluate(0, 6, 6).damage.movePower, 100, 'Attack/Sp. Atk and ally Speed do not activate scaling');
    assert.equal(evaluate(6, 0, 0, move, false).damage.movePower, 100, 'unselected grid has no effect');
    assert.equal(evaluate(6, 0, 0, sync).damage.movePower, evaluate(0, 0, 0, sync).damage.movePower);
    assert.equal(evaluate(6, 0, 0, move, true, [{ kind: 'damage-boost', scope: 'move', additive: 0.2,
      condition: { kind: 'always' } }]).damage.movePower, 150, '30% + 20% is additive');
    const attackState = { attackRank: 6, specialAttackRank: 6, critical: false, syncBuffRanks: 0,
      weather: 'none' as const, terrainTypeId: null, zoneTypeId: null, superEffective: false,
      superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1 as const, ignoreAoeDecay: false };
    assert.equal(evaluateAttack({ focal: build, partners: [builds[1], builds[2]], moveId: originalMove.id,
      enemy, state: attackState }, mechanics()).damage.movePower, 100, 'older scenarios default missing Speed to zero');
  }
});

test('saved loadouts preserve Speed and accept older loadouts without Speed', () => {
  const loadout = { id: 'fixture', name: 'Speed setup', pairId: '10099400000', moveLevel: 1 as const, superawakeningLevel: 0 as const,
    isEx: false, exRoleUnlocked: false, gridUrl: '', gear: { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 },
    ranks: { attack: 0, specialAttack: 0, speed: 5, criticalRate: 0, physicalNext: 0, specialNext: 0, syncNext: 0 } };
  const team: SavedTeam = { id: 'fixture', name: 'Speed', updatedAt: '',
    slots: [0, 1, 2].map(() => ({ pairId: loadout.pairId, activeLoadoutId: loadout.id })) as SavedTeam['slots'],
    battle: { enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
      weaknessTypeId: 5, opponentCount: 1, syncCountdown: 0, syncBuffRanks: 0, enforceGauge: false, initialTerrain: 'none' } };
  const restored = parseTeamLibrary(JSON.stringify(upsertTeam(upsertBuild(emptyTeamLibrary(), loadout), team)));
  assert.equal(restored.builds[0]!.ranks.speed, 5);
  delete restored.builds[0]!.ranks.speed;
  assert.equal(parseTeamLibrary(JSON.stringify(restored)).builds[0]!.ranks.speed, undefined);
});
