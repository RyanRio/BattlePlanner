export type Side = 'allies' | 'opponents';

export interface TimedField {
  kind: 'weather' | 'terrain' | 'zone' | 'circle' | 'effect';
  id: string;
  side: Side;
  remainingActions: number | null;
  variant?: 'normal' | 'ex';
  baseDurationSeconds?: number;
  extensionSeconds?: number;
  totalDurationSeconds?: number;
  remainingDurationSeconds?: number;
  appliedAtActionIndex?: number;
  appliedAtElapsedSeconds?: number;
  lastAppliedActionIndex?: number;
  applications?: number;
  actionsSinceApplication?: number;
}

export interface PlannerBattleState {
  actionIndex: number;
  elapsedSeconds: number;
  moveGauge: number;
  enforceGauge: boolean;
  syncCountdown: number;
  syncBuffRanks: number;
  pairStates: Record<string, PairBattleState>;
  fields: TimedField[];
  history: string[];
  opponentRebuffRanks?: Record<string, Partial<Record<number, number>>>;
}

export interface PairBattleState {
  /** Explicit HP input, retained across actions; no damage/healing is inferred. */
  currentHPPercent?: number;
  firstAttackFieldsUsed?: string[];
  firstAttackTargetRebuffUsed?: boolean;
  confused?: boolean;
  trapped?: boolean;
  interferenceCleanseUsed?: boolean;
  flinching?: boolean;
  statusConditions?: string[];
  statusCleanseUsed?: boolean;
  attackRank: number;
  specialAttackRank: number;
  speedRank: number;
  evasivenessRank?: number;
  criticalRateRank: number;
  physicalMovesUpNext: number;
  specialMovesUpNext: number;
  syncMoveUpNext: number;
  superEffectiveUpNext: boolean;
  remainingUses: Record<string, number>;
  actionUses: Record<string, number>;
  actionsTaken: number;
  transformed: boolean;
  typeRebuffRanks: Record<number, number>;
  syncsUsed: number;
}

export type EffectTarget = 'self' | 'all-allies' | { pairId: string };

export type BattleEffect =
  | { kind: 'reduce-sync-countdown'; ranks: number }
  | { kind: 'grant-next'; next: 'physical' | 'special' | 'sync'; ranks: number; target: EffectTarget }
  | { kind: 'grant-super-effective-up-next'; target: EffectTarget }
  | { kind: 'raise-stat'; stat: 'attack' | 'specialAttack' | 'speed' | 'criticalRate'; ranks: number; target: EffectTarget }
  | { kind: 'raise-type-rebuff'; typeId: number; ranks: number; target: EffectTarget }
  | { kind: 'apply-field'; field: TimedField };

export interface PlannerAction {
  id: string;
  label: string;
  actorPairId: string;
  kind: 'move' | 'trainer-move' | 'sync' | 'max';
  gaugeCost: number;
  successful?: boolean;
  selectedOutcomeIds?: string[];
  variableGauge?: {
    minimum: number;
    maximum: number;
    scaledEffects: Array<{ kind: 'raise-stat'; stat: 'attack' | 'specialAttack' | 'criticalRate';
      ranksPerGauge: number; target: EffectTarget }>;
  };
  targetPairId?: string;
  damageCategory?: 'physical' | 'special';
  maximumUses?: number;
  firstUseEffects?: BattleEffect[];
  requiresPriorActions?: number;
  requiresFieldPrefix?: string;
  transformsActor?: boolean;
  guaranteedCritical?: boolean;
  syncRoles?: Array<'strike' | 'support' | 'tech' | 'sprint' | 'field'>;
  syncField?: { kind: 'terrain' | 'zone' | 'weather'; id: string; side: Side; remainingActions: number | null };
  effects: BattleEffect[];
}
