import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';

// Calculator reference: generated_passive_models.json, IDs 13010401/02/03/05/09.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
// PowerBoost / Move / SuperEffective; fixed additive values, no party targeting.
const variants = [
  [13010401, 1, 0.1, 110], [13010402, 2, 0.2, 120], [13010403, 3, 0.3, 130],
  [13010405, 5, 0.5, 150], [13010409, 9, 0.9, 190],
] as const;
const source = (id: number, rank: number) => ({ id, name: `Superduper Effective ${rank}`,
  description: 'Powers up moves that are super effective.', childIds: [] as number[] });

test('Superduper Effective decodes every sourced rank with move-only scope', () => {
  for (const [id, rank, additive] of variants) {
    assert.deepEqual(decodeKnownDamagePassive(source(id, rank)), [
      { kind: 'damage-boost', scope: 'move', additive, condition: { kind: 'super-effective' } },
    ]);
  }
});

test('Superduper Effective rejects unverified variants, scopes, targets and compound clauses', () => {
  const passive = source(13010405, 5);
  for (const change of [
    { description: passive.description + ' Powers up moves by 20%.' },
    { description: 'Powers up moves and sync moves that are super effective.' },
    { description: 'Powers up the moves of all allied sync pairs that are super effective.' },
    { description: 'Powers up moves that are not very effective.' },
    { description: '' }, { childIds: [13010401] }, { name: 'Superduper Effective 9' },
    { id: 13010404, name: 'Superduper Effective 4' }, { id: 42 }, { name: 'Other skill' },
  ]) {
    const decoded = decodeKnownDamagePassive({ ...passive, ...change });
    assert.equal(decoded.length, 1);
    assert.equal(decoded[0]?.kind, 'unsupported');
  }
});

test('selected grid boosts activate only on super-effective moves and stack additively in replay', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find(pair => pair.id === '10158000000');
  assert.ok(original, 'relevant Diantha pair exists');
  // Isolate this family on a relevant pair; a 100-power fixture gives independent numeric expectations.
  const pair = structuredClone(original);
  pair.passiveSkillIds = [];
  pair.teamSkills = [];
  delete pair.superawakening; delete pair.forms;
  pair.moves[0]!.basePower = 100;
  // Zero-energy cells activate automatically, so use a paid tile to test deselection.
  const center = { ...pair.grid[0]!, abilityId: 'fixture-center', energyCost: 0,
    x: 0, y: 0, z: 0 };
  const cell = { ...center, cellId: center.cellId + 1, abilityId: 'superduper-fixture',
    energyCost: 5, x: 1, y: 0, z: -1 };
  pair.grid = [center, cell];
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [cell.cellId],
    gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string): PairBuildSelection => ({ ...build, selectedGridCellIds: [],
    pair: { ...pair, id } });
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('fixture-1'), partner('fixture-2')];
  const actions = actionsForBuilds(builds);
  const move = actions.find(action => action.kind === 'move' && Number(action.id) === pair.moves[0]!.id)!;
  const sync = actions.find(action => action.kind === 'sync')!;
  assert.ok(move); assert.ok(sync);
  const state = { ...initialBattleState(builds.map(entry => entry.pair.id)), syncCountdown: 0, enforceGauge: false };
  const evaluate = (id: number, effects: TypedMechanic[], weak = true, action = move, selected = true) =>
    evaluateActionDamage(state, action, {
      builds: [{ ...build, selectedGridCellIds: selected ? [cell.cellId] : [] }, builds[1], builds[2]],
      mechanics: { gridAbilities: new Map([[cell.abilityId, { kind: 'passive-reference', passiveSkillId: id }]]),
        passives: new Map([[id, effects]]) },
      weaknessTypeId: weak ? pair.moves[0]!.typeId : 2, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
    })!;
  for (const [id, rank, , expectedPower] of variants) {
    const effects = decodeKnownDamagePassive(source(id, rank));
    assert.equal(evaluate(id, effects).damage.movePower, expectedPower);
    assert.equal(evaluate(id, effects, false).damage.movePower, 100);
    assert.equal(evaluate(id, effects, true, move, false).damage.movePower, 100);
    assert.equal(evaluate(id, effects, true, sync).damage.movePower, evaluate(id, [], true, sync).damage.movePower);
  }
  const stacked = [...decodeKnownDamagePassive(source(13010405, 5)),
    ...decodeKnownDamagePassive(source(13010403, 3))];
  assert.equal(evaluate(13010405, stacked).damage.movePower, 180, '50% + 30% gives 180, not multiplicative 195');
  assert.equal(evaluate(13010405, stacked, false).damage.movePower, 100);
});
