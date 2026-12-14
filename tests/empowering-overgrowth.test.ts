import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TimedField } from '../src/domain/battle-state.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import { evaluateAttack, type MechanicsLookup } from '../src/engine/scenario.js';

const source = { id: 13018505, name: 'Empowering Overgrowth 5', childIds: [] as number[],
  description: 'Powers up the user\u2019s moves when the terrain is Grassy Terrain.' };
const effects = decodeKnownDamagePassive(source);

test('Empowering Overgrowth requires verified identity, rank and complete self move clause', () => {
  assert.deepEqual(effects, [{ kind: 'damage-boost', scope: 'move', additive: 0.5, target: 'self',
    condition: { kind: 'terrain', terrain: 'Grassy Terrain' } }]);
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replace('\u2019', "'") }), effects);
  for (const change of [{ id: 13018504, name: 'Empowering Overgrowth 4' }, { id: 1 },
    { name: 'Empowering Overgrowth 4' }, { name: 'Other Skill' }, { childIds: [123] },
    { description: source.description + ' Raises Attack by one rank.' },
    { description: source.description.replace('Grassy', 'Electric') },
    { description: source.description.replace('moves', 'moves and sync move') },
    { description: source.description.replace('moves', 'sync move') },
    { description: source.description.replace('user', 'ally') }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
});

test('selected grid Empowering Overgrowth applies 50% only to personal moves in active Grassy Terrain', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  for (const id of ['10286400000', '10282100000']) {
    const original = data.pairs.find(pair => pair.id === id)!;
    assert.ok(original); assert.ok(original.syncMove);
    const originalMove = original.moves.find(move => move.category !== 'Status' && move.basePower > 0)!;
    assert.ok(originalMove);
    const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
      moves: [{ ...originalMove, basePower: 100, description: null }],
      syncMove: { ...original.syncMove, basePower: 100, description: null },
      grid: [{ cellId: 1, abilityId: 'center', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
        { cellId: 2, abilityId: 'overgrowth', energyCost: 10, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
    delete pair.superawakening; delete pair.forms;
    const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [2], gear: { attack: 0, specialAttack: 0 } };
    const partner = (id: string): PairBuildSelection => ({ ...build, selectedGridCellIds: [], pair: { ...pair, id } });
    const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('ally1'), partner('ally2')];
    const lookup = (extra: TypedMechanic[] = []): MechanicsLookup => ({ gridAbilities: new Map<string, TypedMechanic>([
      ['center', { kind: 'stat-add', stat: 'hp', value: 0 }],
      ['overgrowth', { kind: 'passive-reference', passiveSkillId: 13018505 }]]),
      passives: new Map([[13018505, [...effects, ...extra]]]) });
    const actions = actionsForBuilds(builds);
    const move = actions.find(action => action.kind === 'move' && action.actorPairId === id)!;
    const sync = actions.find(action => action.kind === 'sync' && action.actorPairId === id)!;
    assert.ok(move); assert.ok(sync);
    const state = { ...initialBattleState(builds.map(build => build.pair.id)), enforceGauge: false, syncCountdown: 0 };
    const enemy = { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} };
    const field: TimedField = { kind: 'terrain', id: 'Grassy Terrain', side: 'allies', remainingActions: null };
    const evaluate = (fields: TimedField[], action = move, selected = true, extra: TypedMechanic[] = []) =>
      evaluateActionDamage({ ...state, fields }, action, { builds: [{ ...build, selectedGridCellIds: selected ? [2] : [] }, builds[1], builds[2]],
        mechanics: lookup(extra), weaknessTypeId: 5, opponentCount: 1, enemy })!;
    assert.equal(evaluate([field]).exact, true);
    assert.equal(evaluate([field]).damage.movePower, 150);
    for (const fields of [[], [{ ...field, id: 'Electric Terrain' }], [{ ...field, remainingActions: 0 }],
      [{ ...field, remainingDurationSeconds: 0 }], [{ ...field, kind: 'effect' as const }]]) {
      assert.equal(evaluate(fields).damage.movePower, 100);
    }
    assert.equal(evaluate([field], sync).damage.movePower, 100);
    assert.equal(evaluate([field], move, false).damage.movePower, 100);
    const allyMove = actions.find(action => action.kind === 'move' && action.actorPairId === 'ally1')!;
    assert.ok(allyMove);
    assert.equal(evaluate([field], allyMove).damage.movePower, 100);
    assert.equal(evaluate([field], move, true, [{ kind: 'damage-boost', scope: 'move', additive: 0.2,
      condition: { kind: 'always' } }]).damage.movePower, 170);
    const attackState = { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0,
      weather: 'none' as const, terrainTypeId: 5, zoneTypeId: null, superEffective: false,
      superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0,
      targetCount: 1 as const, ignoreAoeDecay: false };
    for (const terrainTypeId of [null, 4, 11, 18, 5]) {
      assert.equal(evaluateAttack({ focal: build, partners: [builds[1], builds[2]], moveId: originalMove.id,
        enemy, state: { ...attackState, terrainTypeId } }, lookup()).damage.movePower, terrainTypeId === 5 ? 150 : 100);
    }
  }
});
