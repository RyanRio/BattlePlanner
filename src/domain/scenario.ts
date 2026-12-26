import type { DamageResult } from '../engine/damage.js';
import type { TeamSkillResolution } from '../engine/team-skills.js';
import type { StructuredPair } from './structured-pair.js';
import type { RankStat } from './mechanics.js';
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

/**
 * A battle rule that changes the damage opponents take (Pasio Gym Battle rules), typed from the rule's text by the caller.
 * "Attacks" are moves, sync moves and max moves alike.
 */
export type EnemyDamageRule =
  /** "Opponents take zero damage from special attacks." */
  | { kind: 'no-damage-from-category'; category: 'physical' | 'special' }
  /**
   * "Opponents only take damage from Normal-type attacks or supereffective attacks" (exceptTypeIds [1]) / "Opponents take
   * zero damage from attacks that are not supereffective" (no exceptTypeIds).
   */
  | { kind: 'super-effective-only'; exceptTypeIds?: number[] }
  /** "Opponents take zero damage from attacks when they are unaffected by a status condition or interference." */
  | { kind: 'no-damage-unless-affected' }
  /**
   * "Increases the damage allies deal with supereffective attacks by 50%" (additive 0.5): adds to the attack's other
   * power boosts instead of multiplying the damage (user-confirmed, December 22, 2026).
   */
  | { kind: 'super-effective-power-bonus'; additive: number }
  /** A cheer from a player who went before (+50%, additive 0.5): added to every attack's other power boosts, as PoMaTools does. */
  | { kind: 'cheer'; additive: number };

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
  /** Remaining HP %; omitted = not recorded. */
  currentHPPercent?: number;
  /** The opponents' sync buffs; omitted = not recorded. */
  syncBuffRanks?: number;
  /** Share of a lowered Def / Sp. Def that is undone (0.5 = 50%). `statReductionMitigations` sets one stat on its own and wins. */
  statReductionMitigation?: number;
  statReductionMitigations?: Partial<Record<'defense' | 'specialDefense', number>>;
  conditions?: string[];
  /** The enemy has a passive that protects it against critical hits (bypassed by e.g. Piercing Blows). */
  criticalProtection?: boolean;
  /**
   * Enemy passives that reduce damage taken (Sterner Stuff: physical, 10% per rank). Several multiply (user decision);
   * attackers that ignore damage-reduction passives skip them all.
   */
  damageReductions?: Array<{ category: 'physical' | 'special' | 'all'; fraction: number;
    /**
     * `field`: a Physical/Special Damage Reduction effect on the opponents' field of play. Attackers that ignore
     * damage-reduction passives (Piercing Blows) do not get past it; Unhindered does. Omitted = a passive.
     */
    source?: 'passive' | 'field';
    /** `move`: only attack moves ("when hit by an attack move": Sterner Stuff, Sunscreen), not sync moves. Omitted = both. */
    scope?: 'move';
    /** Only while this weather is active (Sunscreen: sun). */
    weather?: 'rain' | 'sun' | 'sandstorm' | 'hail' }>;
  /** Battle rules on the damage this enemy takes. */
  damageRules?: EnemyDamageRule[];
  /** Stats of this enemy that cannot be lowered ("Defense cannot be lowered": Unbending). */
  statDropImmunities?: RankStat[];
  /** Conditions this enemy cannot get, lower case ("paralyzed": Lithe; "flinching": Unflappable). */
  conditionImmunities?: string[];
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
  accuracyRank?: number;
  criticalRateRank?: number;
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
  /** Other effects on the opponents' field, e.g. a damage reduction. */
  opponentFieldEffects?: string[];
  /** Fainted Pokémon on the user's team; omitted = none. */
  faintedAllies?: number;
  /** Move gauge slots spent by a move that uses up to six; omitted = not recorded. */
  moveGaugeUsed?: number;
  /** MP snapshot before damage, indexed by the resource move's name. */
  moveUsesByName?: Record<string, number>;
  /** How often the user has used this move this battle, before this use. */
  moveUses?: number;
  targetMoveBreaks?: Partial<Record<'physical' | 'special', number>>;
  physicalDamageReduction?: boolean;
  specialDamageReduction?: boolean;
  movePowerMultiplier?: number;
  /** The attacker's Sync Tera type from battle state (spec passives such as "1st S-Move: Grass S-Tera"). */
  syncTeraTypeId?: number;
  /** Sync moves the attacker has used before this action (battle replay); omitted = none yet (battle start). */
  syncsUsed?: number;
  /** The enemy's rebuff ranks already include the entry passives' drops; omitted = the attacker's own is added to them. */
  entryRebuffsApplied?: boolean;
  /** The attacker's own confused / flinching / trapped conditions; omitted = none. */
  userInterference?: string[];
  /** The attacker's in-battle form; omitted = its base form. */
  userForm?: string;
  /** Every other pair of the team has fainted. */
  lastAllyStanding?: boolean;
  /** Effects on the allied field other than circles, e.g. "Move Gauge Acceleration". */
  alliedFieldEffects?: string[];
  /** Per group of the attacker's limited moves (berry, status, …): out of MP, some left, or null without such a move. Omitted = none used yet. */
  moveGroupsMp?: Partial<Record<string, 'zero' | 'left' | null>>;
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
