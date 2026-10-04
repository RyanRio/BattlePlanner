import type { PairBattleState, PlannerBattleState } from './battle-state.js';
import type { EnemyState } from './scenario.js';

export interface BattleReferenceEnemy extends EnemyState {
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
  predictedDamageRange: [number, number] | null;
  predictedDamageRolls: Array<{ roll: number; damage: number }>;
  calculatedDamage: number;
  observedDamage: number | null;
  durationSeconds: number;
  note: string;
  before: { battle: PlannerBattleState; enemy: BattleReferenceEnemy };
  after: { battle: PlannerBattleState; enemy: BattleReferenceEnemy };
}

export interface BattleReference {
  schemaVersion: 1;
  createdAt: string;
  app: 'BattlePlanner';
  stage: { weaknessTypeId: number; opponentCount: 1 | 3 };
  builds: [BattleReferenceBuild, BattleReferenceBuild, BattleReferenceBuild];
  initial: { battle: PlannerBattleState; enemy: BattleReferenceEnemy };
  turns: BattleReferenceTurn[];
  totals: { calculatedDamage: number; observedDamage: number | null; elapsedSeconds: number };
}
