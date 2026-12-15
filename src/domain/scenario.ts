import type { DamageResult } from '../engine/damage.js';
import type { TeamSkillResolution } from '../engine/team-skills.js';
import type { StructuredPair } from './structured-pair.js';
import type { ResolvedPairGear } from './gear.js';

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
  /**
   * The pair's share of its team's gear set (engine/gear.ts resolvePairGear). When present it replaces `gear`: its
   * stats are added and its damage effects are evaluated per action. `gear` stays the manual / older input.
   */
  resolvedGear?: ResolvedPairGear;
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
  /** The enemy has a passive that protects it against critical hits (bypassed by e.g. Piercing Blows). */
  criticalProtection?: boolean;
  /**
   * Enemy passives that reduce damage taken (Sterner Stuff: physical, 10% per rank). Several multiply (user decision);
   * attackers that ignore damage-reduction passives skip them all.
   */
  damageReductions?: Array<{ category: 'physical' | 'special' | 'all'; fraction: number }>;
  /** Recorded only (no enemy HP / accuracy model): the simulator lists which pairs get past them. */
  enduring?: boolean;
  canMakeMovesMiss?: boolean;
}

export interface AttackState {
  /** Explicit user HP percentage; omitted means full HP. */
  currentHPPercent?: number;
  /** The attacker's own status conditions (battle state); omitted means none. Read by gear effects. */
  userStatusConditions?: string[];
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
  /** The attacker's Sync Tera type from battle state (spec passives such as "1st S-Move: Grass S-Tera"). */
  syncTeraTypeId?: number;
  /** Sync moves the attacker has used before this action (battle replay); omitted = none yet (battle start). */
  syncsUsed?: number;
  /** Hits of a Multistrike move (the user's pick); omitted = its certain minimum. */
  hits?: number;
  /** Opponent weakness; required to recompute super-effectiveness when a passive changes the move's type. */
  weaknessTypeId?: number;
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
  /** Hits of a Multistrike move; each is a full damage calculation, summed in scoreRolls. */
  hits: number;
  activeGridCellIds: number[];
  /** Where the gear numbers came from and, for a gear set, which damage effects applied to this action. */
  gear: {
    source: 'gear-set' | 'manual';
    /** Flat bonus to the offensive stat used. */
    stat: number;
    /** Move or sync damage gear % used for this action. */
    damagePercent: number;
    applied: string[];
    notApplied: string[];
  };
  assumptions: string[];
  warnings: ScenarioWarning[];
}
