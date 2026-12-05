import type { DamageResult } from '../engine/damage.js';
import type { TeamSkillResolution } from '../engine/team-skills.js';
import type { StructuredPair } from './structured-pair.js';

export interface PairBuildSelection {
  pair: StructuredPair;
  /** Pair level. Defaults to 200 for older saved builds. */
  level?: number;
  /** Power-up tickets used at the current rarity, from 0 through 20. */
  potential?: number;
  moveLevel: 1 | 2 | 3 | 4 | 5;
  /** Superawakening rank 0-5; PoMaTools displays these as bonus levels 5-10. */
  superawakeningLevel?: 0 | 1 | 2 | 3 | 4 | 5;
  luckySkillId?: number | null;
  selectedGridCellIds: number[];
  gear: {
    attack: number;
    specialAttack: number;
    moveDamagePercent?: number;
    syncDamagePercent?: number;
  };
  isEx?: boolean;
  exRoleUnlocked?: boolean;
}

export interface EnemyState {
  attackRank?: number;
  specialAttackRank?: number;
  speedRank?: number;
  accuracyRank?: number;
  evasivenessRank?: number;
  criticalRateRank?: number;
  defense: number;
  specialDefense: number;
  defenseRank: number;
  specialDefenseRank: number;
  typeRebuffRanks: Partial<Record<number, number>>;
  statReductionMitigation?: number;
  conditions?: string[];
}

export interface AttackState {
  /** Explicit user HP percentage; omitted means full HP. */
  currentHPPercent?: number;
  attackRank: number;
  specialAttackRank: number;
  defenseRank?: number;
  specialDefenseRank?: number;
  speedRank?: number;
  evasivenessRank?: number;
  critical: boolean;
  syncBuffRanks: number;
  weather: 'none' | 'rain' | 'sun' | 'sandstorm' | 'hail';
  weatherVariant?: 'normal' | 'ex';
  terrainTypeId: number | null;
  terrainVariant?: 'normal' | 'ex';
  zoneTypeId: number | null;
  zoneVariant?: 'normal' | 'ex';
  superEffective: boolean;
  superEffectiveUpNext: boolean;
  physicalMovesUpNext: number;
  specialMovesUpNext: number;
  syncMoveUpNext: number;
  targetCount: 1 | 2 | 3;
  ignoreAoeDecay: boolean;
  circleDamageBoost?: number;
  /** Presence of any active allied circle, independent of its ordinary damage bonus. */
  alliedCircleActive?: boolean;
  /** Ids of the active allied circles, e.g. "Johto Circle (Defensive)". */
  alliedCircleIds?: string[];
  /** Damage fields on the opponents' field, e.g. "Rock Damage Field". */
  opponentDamageFields?: string[];
  /** MP snapshot before damage, indexed by the resource move's name. */
  moveUsesByName?: Record<string, number>;
  targetMoveBreaks?: Partial<Record<'physical' | 'special', number>>;
  physicalDamageReduction?: boolean;
  specialDamageReduction?: boolean;
  movePowerMultiplier?: number;
}

export interface AttackScenario {
  focal: PairBuildSelection;
  partners: [PairBuildSelection, PairBuildSelection];
  moveId: number;
  enemy: EnemyState;
  state: AttackState;
}

export interface ScenarioWarning {
  code: string;
  message: string;
  sourceId?: string;
}

export interface AttackEvaluation {
  exact: boolean;
  pair: string;
  move: string;
  teamSkills: TeamSkillResolution;
  damage: DamageResult;
  scoreRolls: Array<{ roll: number; damage: number }>;
  targetsHit: number;
  activeGridCellIds: number[];
  assumptions: string[];
  warnings: ScenarioWarning[];
}
