import type { EnemyClock } from '../engine/turn-order.js';
import type { RankStat, TypedMechanic } from './mechanics.js';

export type Side = 'allies' | 'opponents';

export interface TimedField {
  kind: 'weather' | 'terrain' | 'zone' | 'circle' | 'effect' | 'damage-field';
  id: string;
  side: Side;
  remainingActions: number | null;
  variant?: 'normal' | 'ex';
  baseDurationSeconds?: number;
  extensionSeconds?: number;
  /** What it adds when its weather, terrain or zone is already up; 30 when left out. */
  setAgainSeconds?: number;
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
  /** The weather is only there to wear off (a pair's Sunny Day over a boss's endless sun): it stays on the field, but no damage counts it. */
  weatherWearsOff?: true;
  history: string[];
  teamThemeCounts?: Record<string, number>;
  /** Pokémon on the opponents' field (the simulator's target count), for "while there is only one Pokémon on the opponent's field". */
  opponentsOnField?: number;
  /** Pairs that Sync Terastallized during the current step (transient; consumed by runFormChangedTriggers). */
  pendingTeraEvents?: string[];
  opponentRebuffRanks?: Record<string, Partial<Record<number, number>>>;
  /** Entry passives' rebuff drops (Meadow Judgment) are already part of the opponents' ranks: damage must not add them again. */
  opponentEntryRebuffsApplied?: boolean;
  opponentStatRanks?: Record<string, Partial<Record<RankStat, number>>>;
  /** Every field application in order (who applied what), read by field-applied spec triggers. */
  fieldApplications?: Array<{ pairId: string; kind: TimedField['kind']; id: string }>;
  /**
   * Conditions on each opponent (statuses, interference such as "Flinching"), seeded from the caller's target and
   * changed by spec effects. They never expire on their own: the user clears them.
   */
  opponentConditions?: Record<string, string[]>;
  /**
   * Chance procs and random picks the last action's spec triggers reached (ids for PlannerAction.selectedOutcomeIds).
   * Unpicked ones did not apply.
   */
  specChoices?: SpecChoiceOffer[];
  opponentBreaks?: Record<string, Partial<Record<'physical' | 'special', { multiplier: number; remainingMoves: number }>>>;
  /**
   * MP trick: `moves` (by pair, then move id) had MP when the last sync move was chosen and lost their last to a passive of their own pair reacting
   * to it. Queued behind that sync, they can still be used without costing MP. A pair queues one move, so it lasts until a pair in `acted` (at first
   * the one that used the sync move) acts again.
   */
  mpTrick?: { moves: Record<string, string[]>; acted: string[] };
  /** When the enemies move, which ends Move Breaks. Left out: they never do, unless an enemy action is recorded. */
  enemyClock?: EnemyClock;
}

export interface SpecChoiceOffer {
  id: string;
  label: string;
  /** Options of one random pick share a group: pick at most one. */
  group?: string;
}

export interface PairBattleState {
  /** Applied effect only; HP survival and consumption are not inferred. */
  enduring?: boolean;
  entryEnduringUsed?: boolean;
  entryFieldsUsed?: string[];
  entryStatsUsed?: string[];
  statLoweringImmunities?: RankStat[];
  typeMoveMultipliers?: Record<number, number>;
  /** Type the pair Sync Terastallized into through a mechanic spec (×1.5 to its ordinary moves of that type). */
  syncTeraTypeId?: number;
  /** Current in-battle form (pair-forms.json name); omitted = the base form. */
  form?: string;
  defenseRank?: number;
  specialDefenseRank?: number;
  firstStatusOpponentEffectsUsed?: string[];
  statusMoveCountdownUsed?: string[];
  statusMoveStatsUsed?: string[];
  mpExhaustionUsed?: string[];
  firstMoveMpRestoreUsed?: string[];
  /** Moves whose MP a sync move no longer takes: their "first time MP is zero" restore and an MP Refresh came together in an MP trick, which ends the passive. */
  syncMpStopped?: string[];
  /** Maximum MP of each move the pair has used (by move id), so MP restores never exceed it. */
  moveMaximumUses?: Record<string, number>;
  /** Ids of the pair's buddy moves seen so far. */
  buddyMoveIds?: string[];
  /** Ids of the pair's Quick Move-tagged moves seen so far. */
  quickMoveIds?: string[];
  /** Ids of the pair's limited-use moves by kind, recorded up front (recordMoveMaximums). */
  moveGroupIds?: Record<'berry' | 'status' | 'heals' | 'trainer' | 'buddy', string[]>;
  /** What passives do to changes of the pair's own stats: raises multiplied, drops turned into raises. */
  statRaiseMultiplier?: number;
  flippedStatDrops?: RankStat[];
  /** Ids of the pair's trainer moves seen so far. */
  trainerMoveIds?: string[];
  /** Explicit HP input, retained across actions; no damage/healing is inferred. */
  currentHPPercent?: number;
  firstAttackFieldsUsed?: string[];
  firstMoveNextUsed?: boolean;
  firstAttackTargetRebuffUsed?: boolean;
  /** Uses per mechanic-spec trigger (`family#index`), for per-battle limits. */
  specTriggerUses?: Record<string, number>;
  confused?: boolean;
  trapped?: boolean;
  interferenceCleanseUsed?: boolean;
  flinching?: boolean;
  statusConditions?: string[];
  statusCleanseUsed?: boolean;
  attackRank: number;
  specialAttackRank: number;
  speedRank: number;
  accuracyRank?: number;
  evasivenessRank?: number;
  criticalRateRank: number;
  physicalMovesUpNext: number;
  specialMovesUpNext: number;
  syncMoveUpNext: number;
  superEffectiveUpNext: boolean;
  /** Critical Hit Next: the next damaging move, sync or max move is a critical hit, on every opponent and with every hit, then it ends. */
  criticalNext?: boolean;
  freeMoveNext?: boolean;
  /** The pair has used its max move; it has one per battle in all, whichever of its max moves that is. */
  maxMoveUsed?: true;
  remainingUses: Record<string, number>;
  actionUses: Record<string, number>;
  actionsTaken: number;
  /** Per buddy move, the counts right after its last use: what counts towards its Activation Condition starts again from there. */
  countsAtLastUse?: Record<string, { syncs: number; teamSyncs: number; teamMax: number; actions: number; teamActions: number; uses: Record<string, number> }>;
  transformed: boolean;
  typeRebuffRanks: Record<number, number>;
  syncsUsed: number;
}

export type EffectTarget = 'self' | 'all-allies' | { pairId: string };

/** Explicit opponent event; damage is supplied rather than guessed from enemy stats. */
export interface OpponentAction {
  actorTargetId: string;
  kind: 'move' | 'sync' | 'max';
  damageCategory?: 'physical' | 'special';
  successful?: boolean;
  /** The target nullified the attack while in a defensive posture (it does no damage). */
  nullified?: boolean;
  targetPairId?: string;
  baseDamage?: number;
  /** Explicit critical outcome; baseDamage is the corresponding noncritical damage. */
  critical?: boolean;
  criticalDamage?: number;
  otherAdditiveReduction?: number;
  /** Chance procs / random picks of passives triggered by this hit (ids from the state's specChoices). */
  selectedOutcomeIds?: string[];
}

export type BattleEffect =
  | { kind: 'reduce-sync-countdown'; ranks: number }
  | { kind: 'grant-next'; next: 'physical' | 'special' | 'sync'; ranks: number; target: EffectTarget }
  | { kind: 'grant-super-effective-up-next'; target: EffectTarget }
  | { kind: 'grant-critical-next'; target: EffectTarget }
  | { kind: 'raise-stat'; stat: 'attack' | 'specialAttack' | 'defense' | 'specialDefense' | 'speed' | 'accuracy' | 'evasiveness' | 'criticalRate'; ranks: number; target: EffectTarget }
  | { kind: 'raise-type-rebuff'; typeId: number; ranks: number; target: EffectTarget }
  | { kind: 'apply-field'; field: TimedField }
  /** The effect once per two ranks the user's stat is raised or lowered, up to `max` times (see scaledTimes in battle-state.ts). */
  | { kind: 'per-stat-rank'; stat: RankStat; direction: 'raised' | 'lowered'; max: number; effect: Extract<BattleEffect, { kind: 'reduce-sync-countdown' | 'grant-next' }> }
  /** "The more the user's sync buff is raised, the more its sync move countdown is reduced": one per sync buff, up to `max`. */
  | { kind: 'reduce-sync-countdown-per-sync-buff'; max: number }
  /** "The more the user's Sync Move ↑ Next effect is increased, the more it reduces its sync move countdown" (see nextCountdownCut in battle-state.ts). */
  | { kind: 'reduce-sync-countdown-per-next'; next: 'physical' | 'special' | 'sync'; max: number }
  /** "Removes all of the user's Defense increases": raised ranks go back to 0, lowered ones stay. */
  | { kind: 'remove-stat-raises'; stats: RankStat[] }
  /** "Removes all of the user's Sync Move ↑ Next effect ranks." */
  | { kind: 'remove-next'; next: 'physical' | 'special' | 'sync' }
  /** "If the remaining MP for the user's Rock Wish is one or more, reduces those MP by one and turns …": `effects` only for the MP. */
  | { kind: 'spend-mp'; moveName: string; amount: number; effects: BattleEffect[] }
  /** What the engine turns a possible spend-mp into: the uses the move then has left. */
  | { kind: 'set-uses'; moveId: string; left: number };

export interface PlannerAction {
  moveName?: string;
  pokemonStatusMove?: boolean;
  /** The pair's buddy move. */
  buddyMove?: boolean;
  /** The move's type id (for form swaps "just before using its Water-type moves"). */
  typeId?: number;
  /** The move's own target (Self, AllySingle, OpponentSingle, …), for targeting changes. */
  moveTarget?: string;
  /** Multistrike moves (effect tag Continues): hits per use, from "Attacks twice / two to five times in a row". */
  multistrike?: { min: number; max: number; escalating?: true; /** A passive raised `min`. */ raised?: true };
  targetsOpponents?: boolean;
  effectTags?: string[];
  id: string;
  label: string;
  actorPairId: string;
  kind: 'move' | 'trainer-move' | 'sync' | 'max';
  gaugeCost: number;
  /** Slots it needs less while the user is in its Mega form (`mega`) or this terrain or zone is active. */
  gaugeCut?: { slots: number; while: string } | undefined;
  successful?: boolean;
  selectedOutcomeIds?: string[];
  variableGauge?: {
    minimum: number;
    maximum: number;
    scaledEffects: Array<{ kind: 'raise-stat'; stat: RankStat;
      ranksPerGauge: number; target: EffectTarget }>;
  };
  targetPairId?: string;
  damageCategory?: 'physical' | 'special';
  maximumUses?: number;
  firstUseEffects?: BattleEffect[];
  /** Replaces effects and firstUseEffects while the user's in-battle form ends with this name ("Stellar Form"). */
  formEffects?: { form: string; effects: BattleEffect[]; firstUseEffects: BattleEffect[]; textRules?: TypedMechanic[] };
  /** Effects of the move's own text with a condition, a chance on the user's side or a random pick, as spec triggers. */
  textRules?: TypedMechanic[];
  /** Sentences of the move's text about stats, Next effects, countdown or fields that the engine does not apply. */
  unreadText?: string[];
  /** A move that takes another one's place once that one has been used (Glorious Thunder: The Original Thunder's id). */
  replacesMoveId?: number;
  /** The other side of it: once used, this move is gone for the rest of the battle, whatever gives MP back (The Original Thunder). */
  makesWayOnceUsed?: boolean;
  /** In-battle forms the user must be in, or must not be in, to have this move. */
  onlyInForms?: string[];
  notInForms?: string[];
  requiresPriorActions?: number;
  requiresFieldPrefix?: string;
  transformsActor?: boolean;
  guaranteedCritical?: boolean;
  syncRoles?: Array<'strike' | 'support' | 'tech' | 'sprint' | 'field' | 'multi'>;
  /** What a Field EX pair's first sync move puts up, just before it hits. */
  syncField?: TimedField & { kind: 'terrain' | 'zone' | 'weather' };
  effects: BattleEffect[];
}
