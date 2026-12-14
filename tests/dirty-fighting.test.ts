import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

// Model 13012103: personal PowerBoost / Move / 0.3. Target requirement: source description.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const passive = { id: 13012103, name: 'Dirty Fighting 3',
  description: 'Powers up the user\u2019s moves against targets that are affected by a status condition.',
  childIds: [] as number[] };

test('Dirty Fighting accepts only the sourced rank and complete personal move clause', () => {
  const expected = [{ kind: 'damage-boost', scope: 'move', additive: 0.3,
    condition: { kind: 'target-status-any' } }];
  assert.deepEqual(decodeKnownDamagePassive(passive), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive,
    description: passive.description.replace('\u2019', "'") }), expected);
  for (const change of [
    { id: 13012102, name: 'Dirty Fighting 2' }, { id: 42 }, { name: 'Other skill' },
    { name: 'Dirty Fighting 9' }, { childIds: [13012103] }, { description: '' },
    { description: passive.description + ' Also raises Attack.' },
    { description: passive.description.replace('moves', 'sync moves') },
    { description: passive.description.replace('the user\u2019s', 'all allies\u2019') },
    { description: passive.description.replace('a status condition', 'confusion') },
  ]) assert.equal(decodeKnownDamagePassive({ ...passive, ...change })[0]?.kind, 'unsupported');
});

test('any-status condition validates its scope, amount and parameter-free shape', () => {
  const effect = decodeKnownDamagePassive(passive)[0]!;
  assert.deepEqual(parseMechanicList(JSON.stringify([effect])), [effect]);
  for (const change of [
    { scope: 'invalid' }, { additive: -0.3 }, { additive: '0.3' },
    { condition: { kind: 'target-status-any', status: 'burned' } },
    { target: 'opponents' }, { unexpected: true },
  ]) assert.throws(() => parseMechanicList(JSON.stringify([{ ...effect, ...change }])));
});

test('Dirty Fighting boosts selected personal moves once for any status and stacks additively', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find(pair => pair.id === '10000800001');
  assert.ok(original);
  const pair = structuredClone(original);
  pair.passiveSkillIds = [];
  pair.teamSkills = [];
  delete pair.superawakening; delete pair.forms;
  assert.ok(pair.syncMove);
  pair.syncMove.basePower = 100;
  const damagingMove = pair.moves.find(move => move.basePower > 0)!;
  assert.ok(damagingMove);
  damagingMove.basePower = 100;
  const center = { ...pair.grid[0]!, abilityId: 'fixture-center', energyCost: 0, x: 0, y: 0, z: 0 };
  const cell = { ...center, cellId: center.cellId + 1, abilityId: 'dirty-fighting-fixture',
    energyCost: 5, x: 1, y: 0, z: -1 };
  pair.grid = [center, cell];
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string): PairBuildSelection => ({ ...build, pair: { ...pair, id } });
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('fixture-1'), partner('fixture-2')];
  const actions = actionsForBuilds(builds);
  const sync = actions.find(action => action.kind === 'sync')!;
  const move = actions.find(action => action.kind === 'move' && Number(action.id) === damagingMove.id)!;
  assert.ok(sync); assert.ok(move);
  const state = { ...initialBattleState(builds.map(entry => entry.pair.id)), syncCountdown: 0, enforceGauge: false };
  const effects = decodeKnownDamagePassive(passive);
  const evaluate = (conditions: string[], origin: 'base' | 'grid' | 'unselected' = 'grid',
    action = move, mechanics: TypedMechanic[] = effects) => evaluateActionDamage(state, action, {
    builds: [{ ...build, pair: { ...pair, passiveSkillIds: origin === 'base' ? [passive.id] : [] },
      selectedGridCellIds: origin === 'grid' ? [cell.cellId] : [] }, builds[1], builds[2]],
    mechanics: { gridAbilities: new Map([[cell.abilityId, { kind: 'passive-reference', passiveSkillId: passive.id }]]),
      passives: new Map([[passive.id, mechanics]]) },
    weaknessTypeId: 5, opponentCount: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0,
      typeRebuffRanks: {}, conditions },
  })!;
  for (const origin of ['base', 'grid'] as const) {
    for (const status of ['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen', ' BURNED ']) {
      assert.equal(evaluate([status], origin).damage.movePower, 130);
      assert.equal(evaluate([status], origin, sync).damage.movePower, 100);
    }
    for (const conditions of [[], ['flinching'], ['confused'], ['trapped'], ['not poisoned'], ['unknown']]) {
      assert.equal(evaluate(conditions, origin).damage.movePower, 100);
    }
  }
  assert.equal(evaluate(['burned', 'poisoned', 'trapped']).damage.movePower, 130);
  assert.equal(evaluate(['burned'], 'unselected').damage.movePower, 100);
  const stacked: TypedMechanic[] = [...effects,
    { kind: 'damage-boost', scope: 'move', additive: 0.2, condition: { kind: 'always' } }];
  assert.equal(evaluate(['burned'], 'grid', move, stacked).damage.movePower, 150);
  assert.equal(evaluate([], 'grid', move, stacked).damage.movePower, 120);
});
