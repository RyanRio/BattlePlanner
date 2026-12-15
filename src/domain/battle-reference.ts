import type { PairBattleState, PlannerBattleState } from './battle-state.js';
import type { EnemyState } from './scenario.js';
import type { ResolvedPairGear } from './gear.js';

export interface BattleReferenceEnemy extends EnemyState {
  /** 'enemy' for the first enemy (also every single-enemy battle), 'enemy-2', 'enemy-3'. */
  id: string;
  label: string;
  /** Max HP when entered (enemies share Def / Sp. Def / weakness but differ in HP). */
  maxHp?: number;
  fainted?: boolean;
  conditions: string[];
  attackRank: number;
  specialAttackRank: number;
}

export interface BattleReferenceBuild {
  pairId: string;
  pairName: string;
  level?: number;
  potential?: number;
  moveLevel: number;
  superawakeningLevel?: number;
  luckySkillId?: number | null;
  isEx: boolean;
  exRoleUnlocked: boolean;
  selectedGridCellIds: number[];
  gear: { attack: number; specialAttack: number; moveDamagePercent: number; syncDamagePercent: number };
  /** The pair's share of a team gear set, when the battle used one (replaces `gear`). */
  resolvedGear?: ResolvedPairGear;
  initialPairState: PairBattleState;
}

export interface BattleReferenceTurn {
  turn: number;
  actorPairId: string;
  actionId: string;
  actionLabel: string;
  targetPairId: string | null;
  selectedOutcomeIds: string[];
  outcomeLabels: string[];
  /** The selected target enemy (null when the action targets no opponent). */
  targetEnemyId: string | null;
  predictedDamageRange: [number, number] | null;
  predictedDamageRolls: Array<{ roll: number; damage: number }>;
  /** Damage per enemy hit: each target has its own roll and critical hit. */
  perEnemyDamage: Array<{ targetId: string; range: [number, number]; rolls: Array<{ roll: number; damage: number }> }>;
  calculatedDamage: number;
  observedDamage: number | null;
  durationSeconds: number;
  note: string;
  before: { battle: PlannerBattleState; enemies: BattleReferenceEnemy[] };
  after: { battle: PlannerBattleState; enemies: BattleReferenceEnemy[] };
}

export interface BattleReference {
  schemaVersion: 2;
  createdAt: string;
  app: 'BattlePlanner';
  stage: { weaknessTypeId: number; opponentCount: 1 | 2 | 3 };
  builds: [BattleReferenceBuild, BattleReferenceBuild, BattleReferenceBuild];
  initial: { battle: PlannerBattleState; enemies: BattleReferenceEnemy[] };
  turns: BattleReferenceTurn[];
  totals: { calculatedDamage: number; observedDamage: number | null; elapsedSeconds: number };
}

/** Version 1 (single enemy), still loaded from older autosaves and exports. */
export interface BattleReferenceV1 extends Omit<BattleReference, 'schemaVersion' | 'initial' | 'turns'> {
  schemaVersion: 1;
  initial: { battle: PlannerBattleState; enemy: Omit<BattleReferenceEnemy, 'id' | 'label'> };
  turns: Array<Omit<BattleReferenceTurn, 'before' | 'after' | 'targetEnemyId' | 'perEnemyDamage'> & {
    before: { battle: PlannerBattleState; enemy: Omit<BattleReferenceEnemy, 'id' | 'label'> };
    after: { battle: PlannerBattleState; enemy: Omit<BattleReferenceEnemy, 'id' | 'label'> };
  }>;
}

/** Read a version 1 or 2 reference as version 2 (a v1 enemy becomes enemy 'enemy'). */
export function upgradeBattleReference(reference: BattleReference | BattleReferenceV1): BattleReference {
  if (reference.schemaVersion === 2) return reference;
  if (reference.schemaVersion !== 1) throw new Error(`Unsupported battle reference version ${(reference as { schemaVersion: unknown }).schemaVersion}.`);
  const one = (enemy: Omit<BattleReferenceEnemy, 'id' | 'label'>): BattleReferenceEnemy[] => [{ ...enemy, id: 'enemy', label: 'Enemy 1' }];
  return { ...reference, schemaVersion: 2, initial: { battle: reference.initial.battle, enemies: one(reference.initial.enemy) },
    turns: reference.turns.map((turn) => ({ ...turn, targetEnemyId: turn.predictedDamageRange ? 'enemy' : null,
      perEnemyDamage: turn.predictedDamageRange ? [{ targetId: 'enemy', range: turn.predictedDamageRange, rolls: turn.predictedDamageRolls }] : [],
      before: { battle: turn.before.battle, enemies: one(turn.before.enemy) }, after: { battle: turn.after.battle, enemies: one(turn.after.enemy) } })) };
}
