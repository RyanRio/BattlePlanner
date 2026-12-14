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

// Calculator reference models 16014505: personal PowerBoost / Sync / opponent HindranceActive.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
// checkCondition accepts any active hindrance; getPassiveMultipliers filters scope;
// resolvePassiveSum adds PowerBoost values. Independently implemented below.
// https://pomatools.site/assets/index-C82dByet.js
// SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
const variants = [[16014505, 5, 0.5, 150]] as const;
const source = (id: number, rank: number) => ({ id, name: `Interference Sync ${rank}`,
  description: 'Powers up the user\u2019s sync move against targets that are flinching, confused, or trapped.',
  childIds: [] as number[] });

test('Interference Sync decodes only sourced variants and complete descriptions', () => {
  for (const [id, rank, additive] of variants) {
    const passive = source(id, rank);
    const expected = [{ kind: 'damage-boost', scope: 'sync', additive,
      condition: { kind: 'target-condition-any', conditions: ['flinching', 'confused', 'trapped'] } }];
    assert.deepEqual(decodeKnownDamagePassive(passive), expected);
    assert.deepEqual(decodeKnownDamagePassive({ ...passive,
      description: passive.description.replace('\u2019', "'") }), expected);
  }
  const passive = source(16014505, 5);
  for (const change of [
    { description: passive.description + ' Powers up moves by 20%.' },
    { description: passive.description.replace('sync move', 'moves') },
    { description: passive.description.replace('the user\u2019s', 'all allies\u2019') },
    { description: passive.description.replace('targets', 'allies') },
    { description: passive.description.replace('flinching, confused, or trapped', 'burned') },
    { description: '' }, { childIds: [16014505] }, { name: 'Interference Sync 9' },
    { id: 16014504, name: 'Interference Sync 4' }, { id: 42 }, { name: 'Other skill' },
  ]) {
    const decoded = decodeKnownDamagePassive({ ...passive, ...change });
    assert.equal(decoded.length, 1);
    assert.equal(decoded[0]?.kind, 'unsupported');
  }
});

test('Interference Sync replay covers base and grid activation, all hindrance combinations and additive stacking', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  for (const pairId of ['10142000000', '10016500000', '10128100000']) {
    const original = data.pairs.find(pair => pair.id === pairId);
    assert.ok(original, 'relevant pair exists');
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
    const cell = { ...center, cellId: center.cellId + 1, abilityId: 'interference-sync-fixture',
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
    const evaluate = (id: number, effects: TypedMechanic[], conditions: string[] = [],
      origin: 'base' | 'grid' | 'unselected' = 'base', action = sync) => evaluateActionDamage(state, action, {
      builds: [{ ...build, pair: { ...pair, passiveSkillIds: origin === 'base' ? [id] : [] },
        selectedGridCellIds: origin === 'grid' ? [cell.cellId] : [] }, builds[1], builds[2]],
      mechanics: { gridAbilities: new Map([[cell.abilityId, { kind: 'passive-reference', passiveSkillId: id }]]),
        passives: new Map([[id, effects]]) },
      weaknessTypeId: 5, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0,
        typeRebuffRanks: {}, conditions },
    })!;
    for (const [id, rank, , expectedPower] of variants) {
      const effects = decodeKnownDamagePassive(source(id, rank));
      for (const origin of ['base', 'grid'] as const) {
        for (const conditions of [['flinching'], ['confused'], ['trapped'], ['Trapped'], ['flinching', 'confused'], ['flinching', 'trapped'], ['confused', 'trapped'], ['flinching', 'confused', 'trapped']]) {
          assert.equal(evaluate(id, effects, conditions, origin).damage.movePower, expectedPower);
          assert.equal(evaluate(id, effects, conditions, origin, move).damage.movePower, 100);
        }
        for (const conditions of [[], ['burned'], ['poisoned'], ['paralyzed'], ['asleep'], ['not trapped'], ['confusion']]) {
          assert.equal(evaluate(id, effects, conditions, origin).damage.movePower, 100);
        }
      }
      assert.equal(evaluate(id, effects, ['trapped'], 'unselected').damage.movePower, 100);
    }
    const stacked = [...decodeKnownDamagePassive(source(16014505, 5)),
      { kind: 'damage-boost', scope: 'sync', additive: 0.3, condition: { kind: 'always' } } as TypedMechanic];
    assert.equal(evaluate(16014505, stacked, ['flinching', 'confused', 'trapped']).damage.movePower, 180,
      '50% plus 30% is 180 power, not multiplicative 195');
    assert.equal(evaluate(16014505, stacked).damage.movePower, 130);
    const trappedOnly: TypedMechanic[] = [{ kind: 'damage-boost', scope: 'sync', additive: 0.3,
      condition: { kind: 'target-condition-any', conditions: ['trapped'] } }];
    assert.equal(evaluate(16014505, trappedOnly, ['trapped']).damage.movePower, 130);
    assert.equal(evaluate(16014505, trappedOnly, ['confused']).damage.movePower, 100);
  }
});

test('any-of target conditions validate structured parameters without dropping clauses', () => {
  const effect = { kind: 'damage-boost', scope: 'sync', additive: 0.3,
    condition: { kind: 'target-condition-any', conditions: ['flinching', 'confused', 'trapped'] } };
  assert.deepEqual(parseMechanicList(JSON.stringify([effect])), [effect]);
  for (const conditions of [[], ['burned'], ['trapped', 'trapped'], ['Trapped'], [null], 'trapped']) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effect,
      condition: { ...effect.condition, conditions } }])));
  }
  for (const change of [{ scope: 'other' }, { additive: -0.1 }, { additive: '0.3' },
    { chance: 0.5 }, { condition: { ...effect.condition, duration: 3 } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effect, ...change }])));
  }
});
