import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { PlannerAction, PlannerBattleState } from '../src/domain/battle-state.js';
import type { PairBuildSelection, EnemyState } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { actionsForBuilds, evaluateActionDamage, evaluateActionDamageAcross, type ActionDamageContext, type EnemyTarget } from '../src/engine/action-damage.js';
import { initialBattleState, applyActionWithTeamTriggers, applyStatusInfliction, advanceBattleTime } from '../src/engine/battle-state.js';
import { recalculateStartingSyncBuffs } from '../src/engine/recalculate-sync-buffs.js';

const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
const build = (id: string): PairBuildSelection => ({
  pair: pairs.find(pair => pair.id === id)!, moveLevel: 5, selectedGridCellIds: [],
  gear: { attack: 0, specialAttack: 0 }, isEx: true, exRoleUnlocked: true,
});
const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
  build('10360000000'), build('10116900000'), build('10162900000'),
];
const context: ActionDamageContext = { builds, mechanics: { passives: new Map(), gridAbilities: new Map() },
  weaknessTypeId: 15, opponentCount: 3, enemy: { defense: 100, specialDefense: 100,
    defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] } };
const actions = actionsForBuilds(builds);
const attack = actions.find(a => a.actorPairId === builds[0].pair.id && a.damageCategory && a.kind === 'move')!;
const sync: PlannerAction = { ...actions.find(a => a.actorPairId === builds[1].pair.id && a.kind === 'sync')!, syncRoles: ['support'] };
interface Entry {
  action: PlannerAction; before: PlannerBattleState; after: PlannerBattleState; enemiesBefore: EnemyTarget[]; targetId: string | null;
  rolls: Array<{ roll: number; damage: number }>; perEnemy: Array<{ targetId: string; range: [number, number]; rolls: Array<{ roll: number; damage: number }> }>;
  calculatedDamage: number; range: [number, number] | null; observedDamage: number | null; selectedOutcomeIds: string[]; note: string; durationSeconds: number;
}

function sequence(startingBuffs: number) {
  const initial = { ...initialBattleState(builds.map(b => b.pair.id)), enforceGauge: false, syncBuffRanks: startingBuffs, syncCountdown: 0 };
  let current = structuredClone(initial);
  const history: Entry[] = [];
  const record = (action: PlannerAction, manual = false) => {
    const before = structuredClone(current);
    const enemy: EnemyTarget = { ...structuredClone(context.enemy), id: 'enemy', specialDefenseRank: history.length >= 2 ? -2 : 0 };
    const damage = action.damageCategory ? evaluateActionDamageAcross(before, action, context, [enemy], 'enemy') : null;
    current = manual ? applyStatusInfliction(current, builds[2].pair.id, 'Burned', new Map())
      : applyActionWithTeamTriggers(current, action, new Map(), actions);
    current = advanceBattleTime(current, 3);
    const rolls = damage?.total.map(r => ({ ...r })) ?? [];
    const perEnemy = (damage?.perEnemy ?? []).map((hit) => ({ targetId: hit.targetId, rolls: hit.rolls, range: [hit.rolls[0]!.damage, hit.rolls.at(-1)!.damage] as [number, number] }));
    history.push({ action, before, after: structuredClone(current), enemiesBefore: [enemy], targetId: 'enemy', perEnemy, rolls,
      calculatedDamage: rolls.at(-1)?.damage ?? 0, range: rolls.length ? [rolls[0]!.damage, rolls.at(-1)!.damage] : null,
      observedDamage: damage ? 12345 : null, selectedOutcomeIds: ['confirmed-proc'], note: 'Keep this observation', durationSeconds: 3 });
  };
  record({ id: 'boost', label: 'Boost', actorPairId: builds[0].pair.id, kind: 'trainer-move', gaugeCost: 0,
    effects: [{ kind: 'grant-next', next: 'special', ranks: 2, target: 'self' },
      { kind: 'apply-field', field: { kind: 'zone', id: 'Dragon Zone', side: 'allies', remainingActions: null, baseDurationSeconds: 50 } }] });
  record(attack);
  record({ ...sync, syncRoles: ['support'] });
  record({ id: 'status-infliction', label: 'Burned', actorPairId: builds[2].pair.id, kind: 'trainer-move', gaugeCost: 0, effects: [] }, true);
  record(attack);
  return { initial, current, history };
}

test('all ticket presets reproduce a fresh sequence with the same outcomes and earned support sync buffs', () => {
  const baseline = sequence(0);
  const original = structuredClone(baseline);
  for (const buffs of [0, 2, 5]) {
    const revised = recalculateStartingSyncBuffs(baseline.initial, baseline.current, baseline.history, buffs, context);
    assert.deepEqual(revised, sequence(buffs));
    assert.equal(revised.current.syncBuffRanks, buffs + 2);
    assert.equal(revised.history[2]!.before.syncBuffRanks, buffs, 'sync damage uses buffs before the sync');
    assert.equal(revised.history[2]!.after.syncBuffRanks, buffs + 2);
    assert.equal(revised.history[3]!.after.actionIndex, revised.history[3]!.before.actionIndex, 'manual events consume no turn');
    assert.equal(revised.history[1]!.observedDamage, 12345);
    assert.deepEqual(revised.history[1]!.selectedOutcomeIds, ['confirmed-proc']);
    if (buffs) assert.ok(revised.history[4]!.calculatedDamage > baseline.history[4]!.calculatedDamage);
  }
  assert.deepEqual(baseline, original, 'recalculation leaves all original snapshots intact');
});

test('switching back and forth has no drift and Undo snapshots retain the chosen starting buffs', () => {
  const original = sequence(0);
  let result = original;
  for (const buffs of [2, 5, 2, 0]) result = recalculateStartingSyncBuffs(result.initial, result.current, result.history, buffs, context);
  assert.deepEqual(result, original);
  const five = recalculateStartingSyncBuffs(original.initial, original.current, original.history, 5, context);
  const undone = five.history[2]!.before;
  assert.equal(undone.syncBuffRanks, 5);
  assert.equal(evaluateActionDamageAcross(undone, sync, context, five.history[2]!.enemiesBefore, 'enemy')!.total.at(-1)!.damage,
    five.history[2]!.calculatedDamage);
});

test('empty histories, custom starting buffs, and invalid values', () => {
  const initial = initialBattleState(builds.map(b => b.pair.id));
  const result = recalculateStartingSyncBuffs(initial, initial, [], 3, context);
  assert.equal(result.initial.syncBuffRanks, 3);
  assert.equal(result.current.syncBuffRanks, 3);
  assert.deepEqual(result.history, []);
  for (const invalid of [-1, 0.5, NaN, Infinity]) assert.throws(() => recalculateStartingSyncBuffs(initial, initial, [], invalid, context), /nonnegative integer/);
});
