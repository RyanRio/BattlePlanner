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

// Calculator observation 16014104: PowerBoost, Sync, self, Zone, 0.4.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const source = { id: 16014104, name: 'Draconic Sync 4', childIds: [] as number[],
  description: 'Powers up the user\u2019s sync move when the zone is a Dragon Zone.' };
const expected: TypedMechanic[] = [{ kind: 'damage-boost', scope: 'sync', target: 'self', additive: 0.4,
  condition: { kind: 'zone', zone: 'Dragon' } }];

test('Draconic Sync preserves rank, owner, condition and scope, rejecting unverified clauses', () => {
  assert.deepEqual(decodeKnownDamagePassive(source), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replace('\u2019', "'") }), expected);
  assert.deepEqual(parseMechanicList(JSON.stringify(expected)), expected);
  for (const change of [{ id: 42 }, { id: 16014103, name: 'Draconic Sync 3' },
    { name: 'Draconic Sync 5' }, { name: 'Other Sync 4' }, { childIds: [123] },
    { description: source.description + ' Raises Speed.' },
    { description: source.description.replace('Dragon Zone', 'Flying Zone') },
    { description: source.description.replace('sync move', 'moves and sync move') },
    { description: source.description.replace('sync move', 'moves') },
    { description: source.description.replace('the user\u2019s', 'all allies\u2019') }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
});

test('selected Draconic Sync adds 40% only to owner syncs in active Dragon Zone and stacks additively', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const makeBuild = (id: string): PairBuildSelection => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100; pair.syncMove.description = null;
    for (const move of pair.moves) if (move.basePower > 0) { move.basePower = 100; move.description = null; }
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'draconic-grid', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    makeBuild('10116900000'), makeBuild('10000400000'), makeBuild('10000400000'),
  ];
  builds[2].pair.id = 'control';
  const actions = actionsForBuilds(builds);
  const initial = initialBattleState(builds.map(build => build.pair.id));
  const dragon: TimedField = { kind: 'zone', id: 'Dragon Zone', side: 'allies', remainingActions: null, remainingDurationSeconds: 10 };
  for (const owner of [0, 1]) {
    const selected = structuredClone(builds);
    selected[owner]!.selectedGridCellIds = [1];
    const effects = decodeKnownDamagePassive(source);
    const gridAbilities = new Map<string, TypedMechanic>([
      ['center', { kind: 'stat-add', stat: 'attack', value: 0 }],
      ['draconic-grid', { kind: 'passive-reference', passiveSkillId: source.id }],
    ]);
    const context = { builds: selected, mechanics: { gridAbilities, passives: new Map([[source.id, effects]]) },
      weaknessTypeId: 99, opponentCount: 1 as const,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
    for (const build of builds) for (const kind of ['move', 'sync']) {
      const action = actions.find(action => action.actorPairId === build.pair.id && action.kind === kind && action.damageCategory);
      assert.ok(action);
      const power = (fields: TimedField[]) => evaluateActionDamage({ ...initial, fields }, action, context)!.damage.movePower;
      assert.equal(power([]), 100);
      assert.equal(power([dragon]), build.pair.id === selected[owner]!.pair.id && kind === 'sync' ? 140 : 100);
      assert.equal(power([{ ...dragon, variant: 'ex' }]), power([dragon]));
      assert.equal(power([{ ...dragon, id: 'Flying Zone' }]), 100);
      assert.equal(power([{ ...dragon, remainingActions: 0 }]), 100);
      assert.equal(power([{ ...dragon, remainingDurationSeconds: 0 }]), 100);
      assert.equal(power(advanceBattleTime({ ...initial, fields: [dragon] }, 10).fields), 100);
    }
    const sync = actions.find(action => action.actorPairId === selected[owner]!.pair.id && action.kind === 'sync' && action.damageCategory)!;
    effects.push({ kind: 'damage-boost', scope: 'sync', target: 'self', additive: 0.2, condition: { kind: 'always' } });
    assert.equal(evaluateActionDamage({ ...initial, fields: [dragon] }, sync, context)!.damage.movePower, 160);
    effects.pop();
    selected[owner]!.selectedGridCellIds = [];
    assert.equal(evaluateActionDamage({ ...initial, fields: [dragon] }, sync, context)!.damage.movePower, 100);
  }
});
