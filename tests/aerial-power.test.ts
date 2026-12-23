import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TimedField } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { advanceBattleTime, initialBattleState } from '../src/engine/battle-state.js';

// Calculator model 13018703: PowerBoost, Move, self, Zone, 0.3.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const source = { id: 13018703, name: 'Aerial Power 3',
  description: 'Powers up the user\u2019s moves when the zone is a Flying Zone.', childIds: [] as number[] };
const expected: TypedMechanic[] = [{ kind: 'damage-boost', scope: 'move', target: 'self', additive: 0.3,
  condition: { kind: 'zone', zone: 'Flying' } }];

test('Aerial Power preserves the evidenced rank, condition, owner and move scope', () => {
  assert.deepEqual(decodeKnownDamagePassive(source), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replace('\u2019', "'") }), expected);
  assert.deepEqual(parseMechanicList(JSON.stringify(expected)), expected);
  for (const change of [{ id: 42 }, { id: 13018702, name: 'Aerial Power 2' },
    { id: 13018704, name: 'Aerial Power 4' }, { name: 'Aerial Power 5' }, { childIds: [123] },
    { description: source.description + ' Raises Speed.' },
    { description: source.description.replace('Flying Zone', 'Dragon Zone') },
    { description: source.description.replace('moves', 'moves and sync move') },
    { description: source.description.replace('the user\u2019s', 'all allies\u2019') }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
  for (const condition of [{ kind: 'zone', zone: 'Flying Zone' }, { kind: 'zone', zone: 10 },
    { kind: 'zone', zone: 'Flying', chance: 0.5 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...expected[0], condition }])));
  }
});

test('selected Aerial Power boosts owner moves only in active Flying Zone and stacks additively', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const makeBuild = (id: string): PairBuildSelection => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100; pair.syncMove.description = null;
    for (const move of pair.moves) if (move.basePower > 0) { move.basePower = 100; move.description = null; }
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'aerial-grid', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    makeBuild('10116900000'), makeBuild('10000400000'), makeBuild('10000400000'),
  ];
  builds[2].pair.id = 'control';
  const actions = actionsForBuilds(builds);
  const initial = initialBattleState(builds.map(build => build.pair.id));
  const flying: TimedField = { kind: 'zone', id: 'Flying Zone', side: 'allies', remainingActions: null, remainingDurationSeconds: 10 };
  for (const owner of [0, 1]) {
    const selected = structuredClone(builds);
    selected[owner]!.selectedGridCellIds = [1];
    const effects = decodeKnownDamagePassive(source);
    const gridAbilities = new Map<string, TypedMechanic>([
      ['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
      ['aerial-grid', { kind: 'passive-reference', passiveSkillId: source.id }],
    ]);
    const context = { builds: selected, mechanics: { gridAbilities, passives: new Map([[source.id, effects]]) },
      weaknessTypeId: 99, opponentCount: 1 as const,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
    for (const build of builds) for (const kind of ['move', 'sync']) {
      const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
      assert.ok(action);
      const power = (fields: TimedField[]) => evaluateActionDamage({ ...initial, fields }, action, context)!.damage.movePower;
      assert.equal(power([]), 100);
      assert.equal(power([flying]), build.pair.id === selected[owner]!.pair.id && kind === 'move' ? 130 : 100);
      assert.equal(power([{ ...flying, variant: 'ex' }]), power([flying]));
      assert.equal(power([{ ...flying, id: 'Dragon Zone' }]), 100);
      assert.equal(power([{ ...flying, remainingActions: 0 }]), 100);
      assert.equal(power([{ ...flying, remainingDurationSeconds: 0 }]), 100);
      assert.equal(power(advanceBattleTime({ ...initial, fields: [flying] }, 10).fields), 100);
    }
    const move = actions.find(action => action.actorPairId === selected[owner]!.pair.id && action.kind === 'move' && action.damageCategory)!;
    effects.push({ kind: 'damage-boost', scope: 'move', target: 'self', additive: 0.2, condition: { kind: 'always' } });
    assert.equal(evaluateActionDamage({ ...initial, fields: [flying] }, move, context)!.damage.movePower, 150);
    effects.pop();
    selected[owner]!.selectedGridCellIds = [];
    assert.equal(evaluateActionDamage({ ...initial, fields: [flying] }, move, context)!.damage.movePower, 100);
  }
});
