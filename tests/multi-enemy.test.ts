import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { upgradeBattleReference, type BattleReferenceV1 } from '../src/domain/battle-reference.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { actionTargetIds, evaluateActionDamageAcross, type ActionDamageContext, type EnemyTarget } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';

const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category === 'Special'))!;
const base = { ...original.moves.find((m) => m.basePower > 0 && m.category === 'Special')!, basePower: 100, description: null, group: 'Move', tags: 'none', typeId: 2 };
const single = { ...base, id: 901, target: 'OpponentSingle' };
const all = { ...base, id: 902, target: 'OpponentAll' };
const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [], grid: [], moves: [single, all] };
delete pair.superawakening; delete pair.forms;
const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
const builds = [build, { ...build, pair: { ...pair, id: 'a' } }, { ...build, pair: { ...pair, id: 'b' } }] as ActionDamageContext['builds'];
const enemy = (id: string, extra: Partial<EnemyTarget> = {}): EnemyTarget => ({ id, defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, ...extra });
const context: ActionDamageContext = { builds, mechanics: { gridAbilities: new Map(), passives: new Map() }, enemy: enemy('enemy'), weaknessTypeId: 1, opponentCount: 3 };
const act = (id: number): PlannerAction => ({ id: String(id), label: 'm', actorPairId: pair.id, kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'special', moveTarget: id === 902 ? 'OpponentAll' : 'OpponentSingle' });
const state = initialBattleState(builds.map((b) => b.pair.id));

test('single-target attacks hit the selected enemy; all-target attacks hit every enemy with its own state', () => {
  const three = [enemy('enemy'), enemy('enemy-2', { typeRebuffRanks: { 2: -2 } }), enemy('enemy-3')];
  const one = evaluateActionDamageAcross(state, act(901), context, three, 'enemy-2')!;
  assert.deepEqual(one.hitIds, ['enemy-2']);
  const spread = evaluateActionDamageAcross(state, act(902), context, three, 'enemy')!;
  assert.deepEqual(spread.hitIds, ['enemy', 'enemy-2', 'enemy-3']);
  const max = (id: string) => spread.perEnemy.find((hit) => hit.targetId === id)!.rolls.at(-1)!.damage;
  assert.ok(max('enemy-2') > max('enemy'), 'Fire rebuff −2 on enemy 2 only');
  assert.equal(max('enemy'), max('enemy-3'));
  assert.equal(spread.total.at(-1)!.damage, max('enemy') * 2 + max('enemy-2'));
  // Fewer enemies on the field: less multi-target decay per target.
  const two = evaluateActionDamageAcross(state, act(902), context, [enemy('enemy'), enemy('enemy-3')], 'enemy')!;
  assert.ok(two.perEnemy[0]!.rolls.at(-1)!.damage > max('enemy'));
  // Non-damaging actions: all-target status moves reach every enemy.
  assert.deepEqual(actionTargetIds({ ...act(902), damageCategory: undefined } as never, three, 'enemy-3'), ['enemy', 'enemy-2', 'enemy-3']);
  assert.deepEqual(actionTargetIds(act(901), three, 'enemy-3'), ['enemy-3']);
});

test('version 1 battle references load as one enemy', () => {
  const v1 = { schemaVersion: 1, createdAt: 'x', app: 'BattlePlanner', stage: { weaknessTypeId: 1, opponentCount: 1 }, builds: [] as never,
    initial: { battle: state, enemy: { ...enemy('x'), conditions: [], attackRank: 0, specialAttackRank: 0 } },
    turns: [{ turn: 1, actorPairId: 'p', actionId: '1', actionLabel: 'm', targetPairId: null, selectedOutcomeIds: [], outcomeLabels: [],
      predictedDamageRange: [10, 12], predictedDamageRolls: [{ roll: 0.9, damage: 10 }, { roll: 1, damage: 12 }], calculatedDamage: 12, observedDamage: null,
      durationSeconds: 0, note: '', before: { battle: state, enemy: { ...enemy('x'), conditions: [], attackRank: 0, specialAttackRank: 0 } },
      after: { battle: state, enemy: { ...enemy('x'), conditions: [], attackRank: 0, specialAttackRank: 0 } } }],
    totals: { calculatedDamage: 12, observedDamage: null, elapsedSeconds: 0 } } as unknown as BattleReferenceV1;
  const v2 = upgradeBattleReference(v1);
  assert.equal(v2.schemaVersion, 2);
  assert.deepEqual(v2.initial.enemies.map((e) => [e.id, e.label]), [['enemy', 'Enemy 1']]);
  assert.deepEqual(v2.turns[0]!.perEnemyDamage, [{ targetId: 'enemy', range: [10, 12], rolls: [{ roll: 0.9, damage: 10 }, { roll: 1, damage: 12 }] }]);
});
