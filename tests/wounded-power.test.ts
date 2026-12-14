import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState, applyActionWithTeamTriggers } from '../src/engine/battle-state.js';
import type { MechanicsLookup } from '../src/engine/scenario.js';

const source = (rank: 3 | 9) => ({ id: 13018800 + rank, name: `Wounded Power ${rank}`,
  description: 'Powers up the user\u2019s moves when its HP is reduced.', childIds: [] as number[] });

test('Wounded Power preserves both verified ranks and rejects unverified clauses', () => {
  for (const rank of [3, 9] as const) {
    const passive = source(rank);
    const expected = [{ kind: 'damage-boost', scope: 'move', target: 'self', additive: rank / 10,
      condition: { kind: 'user-hp-below-full' } }];
    assert.deepEqual(decodeKnownDamagePassive(passive), expected);
    assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: passive.description.replace('\u2019', "'") }), expected);
    for (const change of [{ id: 13018805, name: 'Wounded Power 5' }, { name: 'Wounded Power 1' },
      { name: 'Other Skill' }, { childIds: [123] },
      { description: passive.description + ' Restores HP.' },
      { description: passive.description.replace('moves', 'moves and sync move') },
      { description: passive.description.replace('user', 'ally') },
      { description: passive.description.replace('reduced', 'full') }]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
    }
  }
});

test('HP condition validates self-only move scope and parameters', () => {
  const effects = decodeKnownDamagePassive(source(3));
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  for (const change of [{ scope: 'sync' }, { scope: 'all' }, { target: 'all-allies' },
    { target: undefined }, { additive: -0.3 },
    { condition: { kind: 'user-hp-below-full', threshold: 50 } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])));
  }
});

test('selected grid Wounded Power executes fixed boosts, HP boundaries, scope and stacking', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  for (const id of ['10245900000', '10282100000']) {
    const original = data.pairs.find(pair => pair.id === id)!;
    assert.ok(original); assert.ok(original.syncMove);
    const originalMove = original.moves.find(move => move.category !== 'Status' && move.basePower > 0)!;
    assert.ok(originalMove);
    const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
      moves: [{ ...originalMove, basePower: 100, description: null }],
      syncMove: { ...original.syncMove, basePower: 100, description: null },
      grid: [{ cellId: 1, abilityId: 'center', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
        { cellId: 2, abilityId: 'wounded', energyCost: 10, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
    delete pair.superawakening; delete pair.forms;
    const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [2], gear: { attack: 0, specialAttack: 0 } };
    const partner = (id: string): PairBuildSelection => ({ ...build, selectedGridCellIds: [], pair: { ...pair, id } });
    const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('ally1'), partner('ally2')];
    const actions = actionsForBuilds(builds);
    const move = actions.find(action => action.kind === 'move' && action.actorPairId === id)!;
    const sync = actions.find(action => action.kind === 'sync' && action.actorPairId === id)!;
    const allyMove = actions.find(action => action.kind === 'move' && action.actorPairId === 'ally1')!;
    assert.ok(move); assert.ok(sync); assert.ok(allyMove);
    const state = { ...initialBattleState(builds.map(build => build.pair.id)), enforceGauge: false, syncCountdown: 0 };
    const enemy = { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} };
    for (const rank of [3, 9] as const) {
      const effects = decodeKnownDamagePassive(source(rank));
      const lookup = (extra: TypedMechanic[] = []): MechanicsLookup => ({ gridAbilities: new Map<string, TypedMechanic>([
        ['center', { kind: 'stat-add', stat: 'hp', value: 0 }],
        ['wounded', { kind: 'passive-reference', passiveSkillId: source(rank).id }]]),
        passives: new Map([[source(rank).id, [...effects, ...extra]]]) });
      const evaluate = (hp: number | undefined, action = move, selected = true, extra: TypedMechanic[] = []) => {
        const before = structuredClone(state);
        if (hp !== undefined) before.pairStates[id]!.currentHPPercent = hp;
        // A wounded partner cannot activate the user's passive.
        before.pairStates.ally2!.currentHPPercent = 1;
        return evaluateActionDamage(before, action, { builds: [{ ...build, selectedGridCellIds: selected ? [2] : [] }, builds[1], builds[2]],
          mechanics: lookup(extra), weaknessTypeId: 5, opponentCount: 1, enemy })!;
      };
      for (const hp of [undefined, 100]) assert.equal(evaluate(hp).damage.movePower, 100);
      for (const hp of [99.9, 50, 1, 0]) assert.equal(evaluate(hp).damage.movePower, 100 + rank * 10);
      assert.equal(evaluate(50).exact, true);
      assert.equal(evaluate(50, sync).damage.movePower, 100);
      assert.equal(evaluate(50, allyMove).damage.movePower, 100);
      assert.equal(evaluate(50, move, false).damage.movePower, 100);
      assert.equal(evaluate(50, move, true, [{ kind: 'damage-boost', scope: 'move', target: 'self',
        additive: 0.2, condition: { kind: 'always' } }]).damage.movePower, 120 + rank * 10);
      assert.equal(evaluate(50, move, true, decodeKnownDamagePassive(source(rank === 3 ? 9 : 3))).damage.movePower, 220);
      for (const hp of [-1, 101, NaN, Infinity]) assert.throws(() => evaluate(hp), /HP percentage/);
      const before = structuredClone(state);
      before.pairStates[id]!.currentHPPercent = 50;
      const after = applyActionWithTeamTriggers(before,
        { id: 'observe', label: 'Observe', actorPairId: id, kind: 'trainer-move', gaugeCost: 0, effects: [] }, new Map(), actions);
      assert.equal(after.pairStates[id]!.currentHPPercent, 50);
      assert.equal(before.pairStates[id]!.currentHPPercent, 50);
    }
  }
});
