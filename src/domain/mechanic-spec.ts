// Mechanic specs: a passive family described as data (see docs/MECHANIC-SPEC.md).
// The validator is the gate: anything it does not recognize is rejected, never ignored.
import type { DamageScope, MechanicCondition, TypedMechanic } from './mechanics.js';
import { POKEMON_TYPES } from './pokemon-types.js';

export const MECHANIC_SPEC_SCHEMA = 'battleplanner.mechanic-spec.v1';

export type AmountSource = 'text' | 'rank-rule' | 'pomatools' | 'user-answer';
/**
 * How to get a number for each passive of the family. Exactly one of:
 * - `value`: the same for every passive;
 * - `perPassive`: by passive id (e.g. PoMaTools values);
 * - `fromText`: the n-th number (0-based) in that passive's description (source must be text);
 * - `perRank`: the passive name's trailing rank × perRank, e.g. "Solar Flare 9" (source must be rank-rule).
 * `source` records where it came from; pomatools and user-answer need a `ref`.
 */
export interface Amount {
  source: AmountSource; ref?: string;
  value?: number; perPassive?: Record<string, number>; fromText?: number; perRank?: number;
}

export type SpecStat = 'attack' | 'specialAttack' | 'defense' | 'specialDefense' | 'speed' | 'accuracy' | 'evasiveness' | 'criticalRate';
export type OpponentStat = 'attack' | 'specialAttack' | 'defense' | 'specialDefense' | 'speed' | 'accuracy' | 'evasiveness';
export type SpecHolder = 'self' | 'all-allies';
/** acting-ally: the ally whose action fired the trigger; targeted-ally: the ally the triggering move targeted. */
export type SpecTarget = 'self' | 'all-allies' | 'acting-ally' | 'targeted-ally';
/** attack-targets: opponents the action hit; all-opponents: every tracked opponent, hit or not. */
export type OpponentTarget = 'attack-targets' | 'all-opponents';

/** Who performs the event, relative to the passive's owner. */
export type EventActor = 'self' | 'other-ally' | 'any-ally';
export type BattleEventSpec =
  | { kind: 'entry' }
  /**
   * buddyMove: only the pair's buddy move. targets: `ally` = moves aimed at one allied pair (not field effects);
   * `opponent` = moves aimed at opponents.
   */
  | { kind: 'move-used'; by: EventActor; category?: 'physical' | 'special' | 'attack' | 'status'; moveId?: number;
      buddyMove?: true; excludeBuddyMove?: true; targets?: 'ally' | 'opponent'; requiresSuccess: boolean;
      /** Fires once per hit ("when its attack move hits"): each hit of a Multistrike move, and each opponent that is hit. */
      perHit?: true;
      /** Only moves with this effect tag ("a move that has the quick move effect tag"). */
      effectTag?: 'quick-move' | 'shadow-presence' | 'berry' | 'heals' | 'absorbs' | 'recoil';
      /** Only moves with a limited number of uses. Trainer moves count as well when `includeTrainer` is given. */
      limitedUses?: true; includeTrainer?: true;
      /** Sync moves and max moves count too ("a move, sync move, or max move used by the user's Pokémon"). */
      includeSyncAndMax?: true;
      /** Only moves of this type ("the user's Rock-type attack move"; the type it has after type-changing passives). */
      moveType?: string }
  /**
   * The owner has just changed form ("when the user Sync Terastallizes", "after Mega Evolving"); `to` limits the form kind
   * (mega / primal / tera / sync-variant / alternate). Its new form's passives are the ones that react.
   */
  | { kind: 'form-changed'; to?: 'mega' | 'primal' | 'tera' | 'sync-variant' | 'alternate' }
  /**
   * The owner's move `moveId` (or any of its moves when omitted: "that move") has just used its last MP ("the first time
   * the remaining MP for <move> is zero").
   */
  | { kind: 'move-mp-depleted'; moveId?: number; moves?: MoveGroup }
  | { kind: 'sync-used'; by: EventActor }
  /** moveType: only the max move of this type ("after using its Max Airstream" = Flying). */
  | { kind: 'max-used'; by: EventActor; moveType?: string }
  /** moveId: one trainer move, e.g. Booster Energy. */
  | { kind: 'trainer-move-used'; by: EventActor; moveId?: number }
  /** A field is applied by the actor: weather caused, zone/terrain set, circle applied, damage field applied. */
  /** field may list kinds ("a weather, terrain, or zone effect"); id must then be `any`. */
  | { kind: 'field-applied'; by: EventActor; field: FieldKind | 'damage-field' | Array<FieldKind | 'damage-field'>; id: string | 'any' }
  /**
   * The owner's Physical/Special/Sync Moves ↑ Next effect is at `ranks` or higher after an action or entry ("the first
   * time its Physical Moves ↑ Next effect is rank six or higher each battle"). by self only; needs a per-battle limit.
   */
  | { kind: 'next-rank-reached'; next: 'physical' | 'special' | 'sync'; ranks: number }
  /** The owner's HP drops from above `percent` to `percent` or below ("when its HP drops to half or below" = 50). */
  | { kind: 'hp-at-or-below'; percent: number }
  /**
   * An opponent's attack (move, sync or max move with a damage category) hits the actor ("when the user is hit by an
   * attack move"). Opponent effects reach the attacking opponent and must use target attack-targets.
   */
  | { kind: 'hit-by-opponent-attack'; by: EventActor;
      /** Only this kind of attack ("is hit by a sync move"; "by an attack move" = move); omitted = any. */
      attack?: 'move' | 'sync'; category?: 'physical' | 'special' }
  /** An opponent's attack aimed at the actor misses, or is nullified while the actor is in a defensive posture. */
  | { kind: 'opponent-attack-avoided'; by: EventActor; how: 'missed' | 'nullified' }
  /** The actor's HP drops to 0 ("just before the user faints", "when an ally faints"). */
  | { kind: 'fainted'; by: EventActor }
  /**
   * The actor has at least one stat raised (lowered) by an action, HP change or opponent's attack: once per pair and step, however many
   * stats changed (an assumption, docs/OPEN-QUESTIONS.md).
   */
  | { kind: 'stats-changed'; by: EventActor; direction: 'raised' | 'lowered' };

/** The owner's moves by kind: with the Berry tag, status moves of its Pokémon, with the heals tag, its Trainer's, its buddy moves. */
export type MoveGroup = 'berry' | 'status' | 'heals' | 'trainer' | 'buddy';
/** What only the person watching the battle knows; the simulator offers it as a choice and nothing happens until it is picked. */
export type Observation = 'knocks-out-opponent' | 'user-misses' | 'after-posture-or-preparation' | 'takes-posture-or-prepares';
export type FieldKind = 'weather' | 'terrain' | 'zone' | 'circle';
/** Conditions a trigger can check against battle state when its event fires. */
export type TriggerCondition =
  | { kind: 'field-active'; field: FieldKind; id: string | 'any'; /** Only the EX version (move texts). */ variant?: 'ex' }
  /** A damage field of this type is on the opponents' field (type "Fire" for Fire Damage Field). */
  | { kind: 'opponent-damage-field'; type: string }
  /**
   * The action hit at least one target with any of these statuses/interference conditions ("burned", "trapped").
   * Opponent effects with target attack-targets then reach only those targets.
   */
  | { kind: 'target-condition'; conditions: string[] }
  /** The owner has one of these status conditions ("while it is asleep"). */
  | { kind: 'user-status'; statuses: string[] }
  /** Entry only: the owner's HP is full ("if its HP is full when it enters a battle"); an unrecorded HP is full. */
  | { kind: 'user-hp-full' }
  /** The owner's buddy move has no MP left ("while the remaining MP for its buddy move is zero"). */
  | { kind: 'buddy-move-mp-zero' }
  /** The team's sync buff rank is within [min, max] ("while its team does not have a sync buff" = max 0). */
  | { kind: 'team-sync-buff'; min?: number; max?: number }
  /** Exactly this many Pokémon on the opponents' field ("while there is only one Pokémon on the opponent's field"). */
  | { kind: 'opponents-on-field'; count: number }
  /** The owner's move still has MP ("Reduces the MP for the user's Potion by one and grants …" needs MP left; user rule). */
  | { kind: 'move-mp-left'; moveId: number }
  /** The action is a critical hit: certain with the user's critical-hit rate at +3 or a guarantee, otherwise the user's pick. */
  | { kind: 'critical-hit' }
  /** The move is super effective. Opponent effects then reach only the targets weak to its type. */
  | { kind: 'super-effective' }
  /** The target's weakness is one of these types. Opponent effects then reach only those targets. */
  | { kind: 'target-weakness'; types: string[] }
  /** The action hit a target none of whose stats are raised; opponent effects reach only those targets. */
  | { kind: 'target-no-raised-stats' }
  /** The owner's moves of this group have no MP left, or at least one left. */
  | { kind: 'moves-mp'; moves: MoveGroup; state: 'zero' | 'left' }
  /** The owner is in the in-battle form whose name ends with this. */
  | { kind: 'user-form'; form: string }
  /** The owner's recorded HP is within [min, max] percent (unrecorded = full). */
  | { kind: 'user-hp'; min?: number; max?: number }
  /** The owner is confused, flinching or trapped. */
  | { kind: 'user-interference'; conditions: string[] }
  | { kind: 'observed'; what: Observation }
  /** sync-used only: the sync move hit exactly `count` opponents (1, or every opponent on the field when it hits all). */
  | { kind: 'opponents-hit'; count: number }
  /* The rest is only for conditions in a move's own text (engine/move-text.ts), never in a passive's spec. */
  /** The move `moveId` of the owner has exactly `count` MP, or none, when the attack is made. */
  | { kind: 'move-mp-is'; moveId: number; count: number }
  /** The move being used had this much MP when it was selected. */
  | { kind: 'used-move-mp'; count: number }
  /** An effect such as Physical Damage Reduction applies to the allied field of play. */
  | { kind: 'allied-field-effect'; id: string }
  /** The owner's Moves ↑ Next effect of this kind is increased. */
  | { kind: 'user-next-raised'; next: 'physical' | 'special' | 'sync' }
  /** The owner's Pokémon has (or, with `not`, has not) Mega Evolved. */
  | { kind: 'user-mega'; not?: true }
  /** The attack hit at least this many times in a row. */
  | { kind: 'hits-in-a-row'; min: number };

export type SpecEffect<A = Amount> =
  | { kind: 'raise-stat'; stat: SpecStat; ranks: A; target: SpecTarget }
  | { kind: 'grant-next'; next: 'physical' | 'special' | 'sync'; ranks: A; target: SpecTarget }
  | { kind: 'grant-super-effective-next'; target: SpecTarget }
  /** Critical Hit Next: the next damaging move, sync move or max move is a critical hit. */
  | { kind: 'grant-critical-next'; target: SpecTarget }
  | { kind: 'reduce-sync-countdown'; ranks: A }
  | { kind: 'raise-type-rebuff'; type: string; ranks: A; target: SpecTarget }
  /** field damage-field: "<Type> Damage Field" on the opponents' field (50 s, one at a time). */
  | { kind: 'apply-field'; field: FieldKind | 'damage-field'; id: string; variant?: 'ex' }
  /** type move-type: the type of the attack that fired the trigger ("the same type as the max move used"). */
  | { kind: 'lower-opponent-rebuff'; type: string | 'target-weakness' | 'move-type'; ranks: A; target: OpponentTarget }
  | { kind: 'lower-opponent-stat'; stat: OpponentStat; ranks: A; target: OpponentTarget }
  /** Physical/Special Move Break on opponents: their damage taken from that category ×1.5 for their next two moves. */
  | { kind: 'apply-opponent-break'; category: 'physical' | 'special'; target: OpponentTarget }
  /**
   * Inflicts an interference condition or a status condition on opponents (user rule: both are modelled, since other
   * passives check for them; poison damage over time is not). It stays until the user clears it in the simulator: the
   * engine does not model when it ends. A target keeps one status at a time: an already affected target keeps its status.
   */
  | { kind: 'inflict-opponent-condition'; condition: 'flinching' | 'confused' | 'trapped' | 'restrained'
      | 'poisoned' | 'badly poisoned' | 'burned' | 'paralyzed' | 'asleep' | 'frozen'; target: OpponentTarget }
  /**
   * Restores MP to the owner's own moves (never above their maximum): `buddy` = its buddy move; `used-move` = the move
   * whose use fired the trigger (move-used by self only); `all-moves` = every move of its Pokémon ("restores MP for the
   * user"); `trainer-moves` = every move of its Trainer ("restores MP for the user's Trainer").
   */
  | { kind: 'restore-mp'; move: 'buddy' | 'used-move' | 'all-moves' | 'trainer-moves' | 'quick-moves' | 'berry-moves' | 'status-moves' | 'heals-moves' | 'move-id'; moveId?: number; amount: A }
  /**
   * "One of the following … at random": the user picks which option happened (the simulator offers each), `times`
   * times ("grants the following effect three times"). Nothing applies until it is picked. `sameForAllTargets`: the
   * text says the same option applies to every target ("The same stat is lowered for all targets"); without it an
   * option may reach only one pair/opponent (the engine refuses otherwise).
   */
  | { kind: 'choose-one'; options: SpecEffect<A>[]; times?: A; sameForAllTargets: boolean }
  /**
   * The owner Sync Terastallizes into `type`: its ordinary moves of that type deal ×1.5 for the rest of the battle (not
   * sync or max moves; user-confirmed). A later Sync Tera replaces the type.
   */
  | { kind: 'sync-terastallize'; type: string }
  /** Several effects as one choose-one option ("Defense or Sp. Def—or both"); only inside choose-one. */
  | { kind: 'all-of'; effects: SpecEffect<A>[] }
  /** Raises the team's sync buff ("Raises the sync buff of the user's team by one rank"). */
  | { kind: 'raise-sync-buff'; ranks: A }
  /** "Doubles the current number of Physical/Special Moves ↑ Next effect ranks": each pair's own ranks, up to the usual 10. */
  | { kind: 'double-next'; next: 'physical' | 'special' | 'sync'; target: SpecTarget }
  /** Uses up MP of one of the owner's moves ("Reduces the MP for the user's Potion by one"); never below 0. */
  | { kind: 'reduce-mp'; moveId: number; amount: A }
  /** The same for every move of a group ("Reduces MP by one for the user's moves that have the Berry effect tag"). */
  | { kind: 'reduce-moves-mp'; moves: MoveGroup; amount: A }
  /** "Returns the user's lowered stats to normal": every negative stat rank of the owner back to 0. */
  | { kind: 'reset-lowered-stats' }
  /** "Removes all of the user's Speed increases, and increases its Physical Moves ↑ Next effect by the same amount". */
  | { kind: 'convert-stat-raises-to-next'; stat: SpecStat; next: 'physical' | 'special' | 'sync' }
  /** Move texts only: "Increases the user's Physical Moves ↑ Next effect by double the number of ranks consumed when using this move." */
  | { kind: 'regrant-consumed-next'; next: 'physical' | 'special'; multiplier: A }
  /** "Removes all weather conditions and terrains": clears those allied-side fields. */
  | { kind: 'remove-fields'; fields: Array<'weather' | 'terrain' | 'zone'> }
  /** "If the target's stats are lowered, the amount of decrease is doubled": every lowered stat ×2, down to −6. */
  | { kind: 'double-lowered-stats'; target: OpponentTarget }
  /** "Switches between Aria Forme and Pirouette Forme": the owner takes the other of its two forms (name endings). */
  | { kind: 'toggle-form'; forms: [string, string] }
  /** The owner changes into one of its in-battle forms (request formNames), e.g. "Become Primal Groudon". */
  | { kind: 'change-form'; form: string }
  /**
   * An effect on the opponents' field ("Applies the No Stat Increases effect to the opponents' field of play"). Recorded
   * on the opponents' side until the user clears it (its duration is not modelled); opponents' stat raises are not
   * simulated, so it changes no damage.
   */
  | { kind: 'apply-opponent-field-effect'; id: 'No Stat Increases' };

/**
 * Damage conditions: the engine's MechanicCondition set (src/domain/mechanics.ts, also listed in the writer's
 * context), plus any lowered target stat, plus `any-of` (at least one holds; `while` itself is all-of).
 */
export type ModifierCondition = MechanicCondition
  | { kind: 'target-stat-lowered'; stat: 'attack' | 'specialAttack' | 'defense' | 'specialDefense' | 'speed' | 'accuracy' | 'evasiveness' }
  /** The attacking ally's own stat rank (for all-allies holders: each ally checks its own). */
  | { kind: 'attacker-stat-rank'; stat: Exclude<SpecStat, 'criticalRate'> | 'evasiveness'; direction: 'raised' | 'lowered' }
  /** A specific circle on the allied field, e.g. "Johto Circle (Defensive)". */
  | { kind: 'allied-circle'; circle: string }
  /** A damage field of this type on the opponents' field, e.g. type "Rock" for Rock Damage Field. */
  | { kind: 'opponent-damage-field'; type: string }
  /** The attacker has any of these status conditions ("when it is affected by a status condition" lists them all). */
  | { kind: 'user-status-any'; statuses: string[] }
  /** The attacker is confused, flinching, trapped or restrained. */
  | { kind: 'user-interference-any'; conditions: string[] }
  /** The attacker's HP is within [min, max] percent ("at half or more" = min 50). */
  | { kind: 'user-hp-range'; min?: number; max?: number }
  /** The attacker is in the in-battle form whose name ends with this. */
  | { kind: 'user-form'; form: string }
  /** An effect on the allied field, e.g. "Move Gauge Acceleration"; `any` = any effect that applies only to the allied field, circles included. */
  | { kind: 'allied-field-effect'; id: string | 'any' }
  /** The attacker's moves of this group have no MP left, or at least one left. */
  | { kind: 'moves-mp'; moves: MoveGroup; state: 'zero' | 'left' }
  /** The attack has this effect tag ("moves that have the recoil effect tag"). */
  | { kind: 'move-tag'; tag: 'recoil' | 'absorbs' | 'quick-move' }
  /** No weather is in effect ("when weather conditions are not in effect"). */
  | { kind: 'no-weather' }
  /** The attack is not super effective. */
  | { kind: 'not-super-effective' }
  /** Every other pair of the team has fainted ("when you only have one Pokémon on your team"). */
  | { kind: 'last-ally-standing' }
  /** The attacker is Sync Terastallized. */
  | { kind: 'sync-terastallized' }
  /** The attacker has not used its sync move yet this battle ("the first time its sync move is used each battle"). */
  | { kind: 'first-sync-use' }
  | { kind: 'any-of'; conditions: ModifierCondition[] };

export type SpecModifier<A = Amount> =
  /** moveIds: only these moves ("The power of the user's Lunge is tripled" = +200% to Lunge, as PoMaTools models it). */
  | { kind: 'damage-boost'; scope: DamageScope; amount: A; moveTypes?: string[]; moveIds?: number[] }
  | { kind: 'guaranteed-critical'; scope: 'move-and-sync' | 'sync' | 'move' | 'sync-and-max' }
  /** "Normal-type moves become Psychic-type moves": the holder's moves of type `from` count as `to` (weakness, fields,
   * rebuffs, type boosts, Tera); no power change (user rule). holder self, no conditions. */
  /** sync: the sync move counts as `to` as well, whatever type the data lists for it (PoMaTools does the same). */
  | { kind: 'move-type-change'; from: string; to: string; sync?: true }
  /**
   * "Changes the type of the user's attack move to that of the target's weakness [when it is one of `types`]": ordinary moves only, or only
   * `moveIds`. holder self, no conditions.
   */
  | { kind: 'move-type-to-weakness'; types?: string[]; moveIds?: number[] }
  /** "When an ally leaves an opponent poisoned, leaves it badly poisoned instead." holder all-allies, no conditions. */
  | { kind: 'poison-upgrade' }
  /**
   * Targeting changes ("… that targets an opponent is successful, the target becomes all opposing sync pairs"): `moves`
   * covers the user's Pokémon moves (`attack` = attack moves only), on both sides: opponent-targeted ones hit every
   * opponent, self/ally-targeted ones reach every ally. `syncMove` / `maxMove`: those hit every opponent. Their power is
   * not lowered for multiple targets. holder self, no conditions.
   */
  | { kind: 'target-expansion'; moves: 'none' | 'attack' | 'all'; syncMove: boolean; maxMove: boolean }
  /**
   * "Raises the chance of lowering stat values / inflicting the flinching, confused, or trapped condition with the
   * additional effects of moves": chances of the user's move, sync move and passive procs of that kind × `multiplier`
   * (1 + rank; several sources add their ranks), capped at 100%; `certain` makes them 100%. holder self, no conditions.
   */
  | { kind: 'proc-chance-boost'; effects: 'stat-lowering' | 'stat-raising' | 'interference' | 'status'; multiplier?: A; certain?: true }
  /**
   * "When an opponent's stat is lowered by the additional effects of the user's moves, it is lowered by six times the
   * stat ranks": stat drops from the user's own move effects × multiplier (only `moveId` when given; holder self).
   */
  /** statusMoves / targetConditions: only drops from status moves / on targets with one of these conditions. */
  | { kind: 'move-stat-drop-multiplier'; multiplier: A; moveId?: number; statusMoves?: true; targetConditions?: string[] }
  /**
   * What the user's attacks get past ("Ignores the target's passive skills that would reduce the damage of attacks / …
   * protect the target against a critical hit / Ignores the target's Enduring effect", "Moves never miss");
   * `damage-reduction-fields`: "ignores damage-reducing effects on the target's field of play" (Unhindered). holder self.
   */
  | { kind: 'bypass-target-protection'; ignores: Array<'damage-reduction-passives' | 'damage-reduction-fields' | 'critical-protection' | 'enduring' | 'miss'> }
  /**
   * "Replaces some of the user's passive skills and sync move with different passive skills and a sync move just before
   * using its Water-type moves": the pair switches to its sync-move variant form "<…> Sync Move: Water" before such a
   * move (Greninja, Cinderace). holder self, no conditions.
   */
  | { kind: 'swap-form-before-move-type'; type: string }
  /**
   * The user's move effects reach every opponent: "When a move used by the user's Pokémon lowers an opponent's stat,
   * lowers the same stat for all opposing sync pairs instead" (stat-drops, all moves); "When the user's status move …
   * inflicted a status condition on an opponent, inflicts the same status condition on all opposing sync pairs"
   * (status-conditions, status moves). holder self, no conditions.
   */
  | { kind: 'spread-move-effects'; effects: 'stat-drops' | 'status-conditions'; moves: 'all' | 'status' }
  /**
   * "The more X is raised/lowered, the more it powers up": additive boost = ranks in the direction (0..6) × perRank.
   * subject attacker = the attacking ally's own stat; target = the attacked opponent's stat.
   */
  | { kind: 'rank-scaled-damage-boost'; scope: DamageScope; subject: 'attacker' | 'target'; stat: OpponentStat;
      direction: 'raised' | 'lowered'; perRank: A }
  /** "Increases the amount of move gauge slots needed to use attack moves by one" (only `moveIds` when given). holder self, no conditions. */
  | { kind: 'attack-gauge-cost'; slots: A; moveIds?: number[] }
  /** The "and powers up moves" of those passives: multiplies move power before the grid's (Pomatools), not an additive boost. holder self, no conditions. */
  | { kind: 'move-power-multiplier'; multiplier: A; moveIds?: number[] }
  /** "The user's Attack and Sp. Atk increase 30% when …": multiplies the attacking stat by 1 + amount. */
  | { kind: 'stat-multiplier'; stats: SpecStat[]; amount: A }
  /** "Increases the amount of damage an opponent takes from special attack moves, special sync moves, and special max moves": damage × (1 + amount). */
  | { kind: 'opponent-damage-taken'; category: 'physical' | 'special'; amount: A }
  /**
   * "The more the user's stats are raised / the target's stats are lowered, the more it powers up …": every stat's ranks in that direction
   * added up, looked up in PoMaTools' tables (TOTAL_STAT_BOOSTS in engine/scenario.ts).
   */
  | { kind: 'total-rank-scaled-damage-boost'; scope: 'move' | 'sync'; subject: 'attacker' | 'target'; direction: 'raised' | 'lowered' }
  /** "The more the user's Special Moves ↑ Next effect is increased, the more it powers up …": ranks × perRank. */
  | { kind: 'next-scaled-damage-boost'; scope: 'move' | 'sync'; next: 'physical' | 'special' | 'sync'; perRank: A }
  /** "The more the user's sync buff is raised, the more it powers up its moves. (The maximum power-up is 50%.)": ranks × perRank, up to `maximum`. holder self. */
  | { kind: 'sync-buff-scaled-damage-boost'; scope: 'move' | 'sync'; perRank: A; maximum: A }
  /**
   * "The larger (smaller) the user's percentage of remaining HP, the more it powers up …". `amount` is the most it gives, at 100% HP
   * (at 33% or less); PoMaTools' steps in between are half (51 to 99%) and a quarter (34 to 50%), or the other way round.
   */
  | { kind: 'hp-scaled-damage-boost'; scope: 'move' | 'sync'; direction: 'higher' | 'lower'; amount: A }
  /** "The fuller the move gauge when the user's sync move is selected, …": PoMaTools' table by slots, +100% when full. holder self. */
  | { kind: 'gauge-scaled-sync-boost' }
  /**
   * "When an ally's stat is raised by a (status) move used by the user's Pokémon, it is raised by double the stat ranks" (`source`
   * user-status-moves / user-moves), or "When the user's stat is raised, …" from anything (`any`, the owner's own stats). holder self.
   */
  | { kind: 'stat-raise-multiplier'; source: 'user-status-moves' | 'user-moves' | 'any'; multiplier: A }
  /** "When the user's stats would be lowered, raises them by the same amount instead" (all stats, or only `stats`). holder self. */
  | { kind: 'stat-drop-flip'; stats?: SpecStat[] }
  /** "When a status move used by the user's Pokémon raises its stats only, raises the same stats … for all allied sync pairs instead". */
  | { kind: 'share-own-stat-raises' }
  /** Multistrike moves hit at least this often: `maximum`, or "three or more" = 3. holder self. */
  | { kind: 'multistrike-minimum'; hits: number | 'maximum' }
  /** Extends a field's duration by `seconds` when it is applied while the holder is on the field. */
  | { kind: 'field-extension'; field: FieldKind | 'damage-field'; id: string; seconds: A };

export type SpecRule<A = Amount> =
  | { kind: 'modifier'; holder: SpecHolder; while: ModifierCondition[]; modifier: SpecModifier<A> }
  /** chance: "Has a chance (50%) of …" in percent; the effects apply only when the user picks the proc. */
  /**
   * limit.group: clauses with the same group share one count ("Only one of these effects can activate once per battle").
   * limit.countsActivations: "This effect can activate only once per battle", so a failed chance roll doesn't use it up.
   * limit.perMove: counted per move that fired it ("the first time the remaining MP for that move is zero").
   * limit.perTarget: counted per opponent hit ("the first time the user's attack move against that target is successful").
   */
  | { kind: 'trigger'; on: BattleEventSpec; when: TriggerCondition[]; limit?: { perBattle: number; group?: string; perMove?: true; perTarget?: true; countsActivations?: true }; chance?: A; effects: SpecEffect<A>[] };
/** A rule compiled for one passive: every amount is a concrete number. */
export type ResolvedSpecRule = SpecRule<number>;

export interface SpecClause {
  quote: string;
  rule?: SpecRule;
  ignored?: { category: 'healing' | 'move-gauge' | 'status' | 'incoming-damage'; reason: string };
  unsupported?: string;
  /** A building block this clause needs that the engine lacks; keeps the family unsupported. */
  needs?: { block: string; why: string };
}

export interface MechanicSpec {
  schema: typeof MECHANIC_SPEC_SCHEMA;
  family: string;
  passives: Array<{ id: number; name: string; text: string }>;
  clauses: SpecClause[];
  questions: Array<{ question: string; options?: string[] }>;
  /** Writer-supplied check, run by the spec scenario tests. */
  example?: unknown;
  provenance: { author: 'claude' | 'user' | 'migration'; model?: string; session?: string; createdAt: string };
}

const TYPE_NAMES = new Set<string>(POKEMON_TYPES.map(([, name]) => name));
const STATS = new Set(['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'accuracy', 'evasiveness', 'criticalRate']);
const OPP_STATS = new Set(['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'accuracy', 'evasiveness']);
const TARGETS = new Set(['self', 'all-allies', 'acting-ally', 'targeted-ally']);
const ACTORS = new Set(['self', 'other-ally', 'any-ally']);
const FIELDS = new Set(['weather', 'terrain', 'zone', 'circle']);
const DAMAGE_FIELD = 'damage-field';
/** Attacker stat ranks the damage code reads. */
const ATTACKER_STATS = new Set(['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'evasiveness', 'accuracy']);
const MOVE_GROUPS = new Set(['berry', 'status', 'heals', 'trainer', 'buddy']);
const OBSERVATIONS = new Set(['knocks-out-opponent', 'user-misses', 'after-posture-or-preparation', 'takes-posture-or-prepares']);
const SCOPES = new Set(['move', 'sync', 'max', 'all', 'move-and-sync']);
const SOURCES = new Set(['text', 'rank-rule', 'pomatools', 'user-answer']);
const WEATHERS = new Set(['any', 'sun', 'rain', 'sandstorm', 'hail']);
const STATUSES = new Set(['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen']);
const INTERFERENCE = new Set(['flinching', 'confused', 'trapped', 'restrained']);

type Obj = Record<string, unknown>;
interface AmountRange { integer?: boolean; min?: number; max?: number }
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Throws with a path when the value is not exactly a known shape. */
class Checker {
  // Written out, not a parameter property: Node runs these sources by stripping the types (GVGPlanner's bot).
  private readonly errors: string[];
  constructor(errors: string[]) { this.errors = errors; }
  keys(v: Obj, path: string, allowed: string[]): void {
    for (const k of Object.keys(v)) if (!allowed.includes(k)) this.errors.push(`${path}: unknown field "${k}"`);
  }
  fail(path: string, message: string): void { this.errors.push(`${path}: ${message}`); }
  amount(v: unknown, path: string, range: AmountRange): void {
    if (!isObj(v)) return this.fail(path, 'amount must be an object');
    this.keys(v, path, ['source', 'ref', 'value', 'perPassive', 'fromText', 'perRank']);
    const forms = ['value', 'perPassive', 'fromText', 'perRank'].filter((k) => v[k] !== undefined);
    if (forms.length !== 1) this.fail(path, 'exactly one of value, perPassive, fromText, perRank');
    if (!SOURCES.has(String(v.source))) this.fail(path, `source must be one of ${[...SOURCES].join(', ')}`);
    if ((v.source === 'pomatools' || v.source === 'user-answer') && (typeof v.ref !== 'string' || !v.ref))
      this.fail(path, `${String(v.source)} amounts need a ref`);
    if (v.value !== undefined) this.inRange(v.value, path, range);
    if (v.perPassive !== undefined) {
      if (!isObj(v.perPassive) || !Object.keys(v.perPassive).length) this.fail(path, 'perPassive must map passive ids to numbers');
      else for (const [id, n] of Object.entries(v.perPassive)) this.inRange(n, `${path}.perPassive.${id}`, range);
    }
    if (v.fromText !== undefined && (!Number.isInteger(v.fromText) || (v.fromText as number) < 0 || v.source !== 'text'))
      this.fail(path, 'fromText must be a 0-based index with source text');
    if (v.perRank !== undefined && (typeof v.perRank !== 'number' || !(v.perRank > 0) || v.source !== 'rank-rule'))
      this.fail(path, 'perRank must be positive with source rank-rule');
  }
  inRange(n: unknown, path: string, { integer = false, min = -Infinity, max = Infinity }: AmountRange): void {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n)))
      this.fail(path, `value out of range (${min}..${max}${integer ? ', integer' : ''})`);
  }
  /** A percentage range with at least one end. */
  percentRange(v: Obj, path: string): void {
    const bound = (n: unknown) => n === undefined || (typeof n === 'number' && n >= 0 && n <= 100);
    if (!bound(v.min) || !bound(v.max) || (v.min === undefined && v.max === undefined)) this.fail(path, 'min/max must be percentages (at least one)');
  }
  listOf(v: unknown, path: string, allowed: ReadonlySet<string>, what: string): void {
    if (!Array.isArray(v) || !v.length || v.some((x) => !allowed.has(String(x)))) this.fail(path, `${what} must list ${[...allowed].join('/')}`);
  }
  type(v: unknown, path: string, extra: string[] = []): void {
    if (!(typeof v === 'string' && (TYPE_NAMES.has(v) || extra.includes(v)))) this.fail(path, `unknown type ${JSON.stringify(v)}`);
  }
}

const USER_CONDITIONS = new Set(['user-status-any', 'user-interference-any', 'user-hp-range', 'user-form', 'moves-mp', 'sync-terastallized']);
function mentionsUser(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (v.kind === 'stat-rank' || v.kind === 'user-hp-below-full' || v.kind === 'user-hp-in-pinch' || USER_CONDITIONS.has(String(v.kind))) return true;
  return v.kind === 'any-of' && Array.isArray(v.conditions) && v.conditions.some(mentionsUser);
}

function checkCondition(c: Checker, v: unknown, path: string): void {
  if (!isObj(v)) return c.fail(path, 'condition must be an object');
  switch (v.kind) {
    case 'always': case 'allied-circle-active': case 'user-hp-below-full': case 'user-hp-in-pinch':
    case 'target-no-raised-stats': case 'critical-hit':
    case 'super-effective': case 'target-status-any': case 'target-rebuff-lowered':
      return c.keys(v, path, ['kind']);
    case 'weather': c.keys(v, path, ['kind', 'weather']); if (!WEATHERS.has(String(v.weather))) c.fail(path, 'unknown weather'); return;
    case 'terrain': c.keys(v, path, ['kind', 'terrain']); if (v.terrain !== 'any') c.type(v.terrain, path); return;
    case 'zone': c.keys(v, path, ['kind', 'zone']); if (v.zone !== 'any') c.type(v.zone, path); return;
    case 'target-status': c.keys(v, path, ['kind', 'status']); if (!STATUSES.has(String(v.status))) c.fail(path, 'unknown status'); return;
    case 'target-condition-any':
      c.keys(v, path, ['kind', 'conditions']);
      if (!Array.isArray(v.conditions) || !v.conditions.length || v.conditions.some((x) => !INTERFERENCE.has(String(x)))) c.fail(path, 'conditions must be flinching/confused/trapped/restrained');
      return;
    case 'target-stat-lowered': c.keys(v, path, ['kind', 'stat']); if (!OPP_STATS.has(String(v.stat))) c.fail(path, 'unknown stat'); return;
    case 'attacker-stat-rank':
      c.keys(v, path, ['kind', 'stat', 'direction']);
      if (!ATTACKER_STATS.has(String(v.stat))) c.fail(path, 'stat must be attack/specialAttack/defense/specialDefense/speed/evasiveness/accuracy');
      if (v.direction !== 'raised' && v.direction !== 'lowered') c.fail(path, 'direction must be raised/lowered');
      return;
    case 'allied-circle':
      c.keys(v, path, ['kind', 'circle']);
      if (typeof v.circle !== 'string' || !/^[A-Z][a-z]+ Circle \([A-Za-z]+\)$/.test(v.circle)) c.fail(path, 'circle must be a name like "Johto Circle (Defensive)"');
      return;
    case 'opponent-damage-field': c.keys(v, path, ['kind', 'type']); c.type(v.type, path); return;
    case 'first-sync-use': case 'sync-terastallized': case 'no-weather': case 'not-super-effective': case 'last-ally-standing': return c.keys(v, path, ['kind']);
    case 'user-status-any': c.keys(v, path, ['kind', 'statuses']); return c.listOf(v.statuses, path, STATUSES, 'statuses');
    case 'user-interference-any': c.keys(v, path, ['kind', 'conditions']); return c.listOf(v.conditions, path, INTERFERENCE, 'conditions');
    case 'user-hp-range': c.keys(v, path, ['kind', 'min', 'max']); return c.percentRange(v, path);
    case 'user-form': c.keys(v, path, ['kind', 'form']); if (typeof v.form !== 'string' || !v.form) c.fail(path, 'form name required'); return;
    case 'allied-field-effect': c.keys(v, path, ['kind', 'id']); if (typeof v.id !== 'string' || !v.id) c.fail(path, 'id required ("any" for any)'); return;
    case 'moves-mp':
      c.keys(v, path, ['kind', 'moves', 'state']);
      if (!MOVE_GROUPS.has(String(v.moves))) c.fail(path, 'unknown move group');
      if (v.state !== 'zero' && v.state !== 'left') c.fail(path, 'state must be zero/left');
      return;
    case 'move-tag': c.keys(v, path, ['kind', 'tag']); if (!['recoil', 'absorbs', 'quick-move'].includes(String(v.tag))) c.fail(path, 'unknown tag'); return;
    case 'any-of':
      c.keys(v, path, ['kind', 'conditions']);
      if (!Array.isArray(v.conditions) || v.conditions.length < 2) return c.fail(path, 'any-of needs at least two conditions');
      v.conditions.forEach((x, i) => checkCondition(c, x, `${path}.conditions[${i}]`));
      return;
    case 'stat-rank':
      c.keys(v, path, ['kind', 'subject', 'stat', 'direction']);
      if (v.subject !== 'user') c.fail(path, 'stat-rank subject must be user (use target-stat-lowered for targets)');
      if (!ATTACKER_STATS.has(String(v.stat))) c.fail(path, 'stat must be attack/specialAttack/defense/specialDefense/speed/evasiveness');
      if (v.direction !== 'raised' && v.direction !== 'lowered') c.fail(path, 'direction must be raised/lowered');
      return;
    case 'team-theme-count':
      c.keys(v, path, ['kind', 'theme', 'minimum']);
      if (typeof v.theme !== 'string' || !v.theme || !Number.isInteger(v.minimum) || (v.minimum as number) < 1) c.fail(path, 'theme and minimum ≥ 1 required');
      return;
    default: c.fail(path, `unknown condition kind ${JSON.stringify(v.kind)}`);
  }
}

function checkEvent(c: Checker, v: unknown, path: string): void {
  if (!isObj(v)) return c.fail(path, 'event must be an object');
  if (v.kind === 'entry') return c.keys(v, path, ['kind']);
  if (v.kind === 'sync-used' || v.kind === 'max-used') {
    c.keys(v, path, ['kind', 'by', ...(v.kind === 'max-used' ? ['moveType'] : [])]);
    if (v.moveType !== undefined) c.type(v.moveType, path);
    if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally'); return;
  }
  if (v.kind === 'trainer-move-used') {
    c.keys(v, path, ['kind', 'by', 'moveId']); if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    if (v.moveId !== undefined && !(Number.isInteger(v.moveId) && (v.moveId as number) > 0)) c.fail(path, 'moveId must be a positive integer');
    return;
  }
  if (v.kind === 'hit-by-opponent-attack') {
    c.keys(v, path, ['kind', 'by', 'attack', 'category']); if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    if (v.attack !== undefined && v.attack !== 'move' && v.attack !== 'sync') c.fail(path, 'attack must be move/sync');
    if (v.category !== undefined && v.category !== 'physical' && v.category !== 'special') c.fail(path, 'category must be physical/special');
    return;
  }
  if (v.kind === 'opponent-attack-avoided' || v.kind === 'fainted' || v.kind === 'stats-changed') {
    const extra = v.kind === 'fainted' ? [] : [v.kind === 'stats-changed' ? 'direction' : 'how'];
    c.keys(v, path, ['kind', 'by', ...extra]); if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    if (v.kind === 'stats-changed' && v.direction !== 'raised' && v.direction !== 'lowered') c.fail(path, 'direction must be raised/lowered');
    if (v.kind === 'opponent-attack-avoided' && v.how !== 'missed' && v.how !== 'nullified') c.fail(path, 'how must be missed/nullified');
    return;
  }
  if (v.kind === 'form-changed') {
    c.keys(v, path, ['kind', 'to']);
    if (v.to !== undefined && !['mega', 'primal', 'tera', 'sync-variant', 'alternate'].includes(String(v.to))) c.fail(path, 'to must be a form kind');
    return;
  }
  if (v.kind === 'move-mp-depleted') {
    c.keys(v, path, ['kind', 'moveId', 'moves']);
    if (v.moves !== undefined && (!MOVE_GROUPS.has(String(v.moves)) || v.moveId !== undefined)) c.fail(path, 'moves must be a move group, without moveId');
    if (v.moveId !== undefined && !(Number.isInteger(v.moveId) && (v.moveId as number) > 0)) c.fail(path, 'moveId must be a positive integer');
    return;
  }
  if (v.kind === 'hp-at-or-below') {
    c.keys(v, path, ['kind', 'percent']);
    if (!Number.isInteger(v.percent) || (v.percent as number) < 1 || (v.percent as number) > 99) c.fail(path, 'percent must be an integer 1–99');
    return;
  }
  if (v.kind === 'next-rank-reached') {
    c.keys(v, path, ['kind', 'next', 'ranks']);
    if (!['physical', 'special', 'sync'].includes(String(v.next))) c.fail(path, 'next must be physical/special/sync');
    if (!Number.isInteger(v.ranks) || (v.ranks as number) < 1 || (v.ranks as number) > 10) c.fail(path, 'ranks must be 1–10');
    return;
  }
  if (v.kind === 'field-applied') {
    c.keys(v, path, ['kind', 'by', 'field', 'id']);
    if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    const kinds = Array.isArray(v.field) ? v.field : [v.field];
    if (!kinds.length || kinds.some((k) => !FIELDS.has(String(k)) && k !== DAMAGE_FIELD)) c.fail(path, 'unknown field kind');
    if (Array.isArray(v.field) && v.id !== 'any') c.fail(path, 'a list of field kinds needs id "any"');
    if (typeof v.id !== 'string' || !v.id) c.fail(path, 'id required ("any" for any)');
    return;
  }
  if (v.kind === 'move-used') {
    c.keys(v, path, ['kind', 'by', 'category', 'moveId', 'buddyMove', 'excludeBuddyMove', 'targets', 'requiresSuccess', 'perHit', 'effectTag', 'includeSyncAndMax', 'moveType', 'limitedUses', 'includeTrainer']);
    for (const flag of ['limitedUses', 'includeTrainer']) if (v[flag] !== undefined && v[flag] !== true) c.fail(path, `${flag} must be true when present`);
    if (v.moveType !== undefined) c.type(v.moveType, path);
    if (v.includeSyncAndMax !== undefined && v.includeSyncAndMax !== true) c.fail(path, 'includeSyncAndMax must be true when present');
    if (v.includeSyncAndMax && (v.moveId !== undefined || v.buddyMove || v.excludeBuddyMove || v.perHit || v.effectTag))
      c.fail(path, 'includeSyncAndMax combines only with by/category/targets/requiresSuccess');
    if (v.effectTag !== undefined && !['quick-move', 'shadow-presence', 'berry', 'heals', 'absorbs', 'recoil'].includes(String(v.effectTag))) c.fail(path, 'unknown effectTag');
    if (v.perHit !== undefined && v.perHit !== true) c.fail(path, 'perHit must be true when present');
    if (v.buddyMove !== undefined && v.buddyMove !== true) c.fail(path, 'buddyMove must be true when present');
    if (v.excludeBuddyMove !== undefined && v.excludeBuddyMove !== true) c.fail(path, 'excludeBuddyMove must be true when present');
    if (v.buddyMove && v.excludeBuddyMove) c.fail(path, 'buddyMove and excludeBuddyMove exclude each other');
    if (v.targets !== undefined && v.targets !== 'ally' && v.targets !== 'opponent') c.fail(path, 'targets must be ally/opponent');
    if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    if (v.category !== undefined && !['physical', 'special', 'attack', 'status'].includes(String(v.category))) c.fail(path, 'unknown category');
    if (v.moveId !== undefined && !(Number.isInteger(v.moveId) && (v.moveId as number) > 0)) c.fail(path, 'moveId must be a positive integer');
    if (typeof v.requiresSuccess !== 'boolean') c.fail(path, 'requiresSuccess must be true/false');
    return;
  }
  c.fail(path, `unknown event kind ${JSON.stringify(v.kind)}`);
}

function checkEffect(c: Checker, v: unknown, path: string, event: Obj | undefined, inChoice = false): void {
  if (!isObj(v)) return c.fail(path, 'effect must be an object');
  const target = (allowed = TARGETS) => { if (!allowed.has(String(v.target))) c.fail(path, `target must be ${[...allowed].join('/')}`); };
  switch (v.kind) {
    case 'raise-stat':
      c.keys(v, path, ['kind', 'stat', 'ranks', 'target']); target();
      if (!STATS.has(String(v.stat))) c.fail(path, 'unknown stat');
      c.amount(v.ranks, `${path}.ranks`, { integer: true, min: -6, max: 6 }); break;
    case 'grant-next':
      c.keys(v, path, ['kind', 'next', 'ranks', 'target']); target();
      if (!['physical', 'special', 'sync'].includes(String(v.next))) c.fail(path, 'next must be physical/special/sync');
      c.amount(v.ranks, `${path}.ranks`, { integer: true, min: 1, max: 10 }); break;
    case 'grant-critical-next': case 'grant-super-effective-next': c.keys(v, path, ['kind', 'target']); target(); break;
    case 'reduce-sync-countdown': c.keys(v, path, ['kind', 'ranks']); c.amount(v.ranks, `${path}.ranks`, { integer: true, min: 1, max: 10 }); break;
    case 'raise-type-rebuff':
      c.keys(v, path, ['kind', 'type', 'ranks', 'target']); target(); c.type(v.type, path);
      c.amount(v.ranks, `${path}.ranks`, { integer: true, min: -3, max: 3 }); break;
    case 'apply-field':
      c.keys(v, path, ['kind', 'field', 'id', 'variant']);
      if (!FIELDS.has(String(v.field)) && v.field !== DAMAGE_FIELD) c.fail(path, 'unknown field kind');
      if (v.field === DAMAGE_FIELD && !/^[A-Z][a-z]+ Damage Field$/.test(String(v.id))) c.fail(path, 'damage field id must be "<Type> Damage Field"');
      if (typeof v.id !== 'string' || !v.id) c.fail(path, 'field id required');
      if (v.variant !== undefined && v.variant !== 'ex') c.fail(path, 'variant must be ex when present'); break;
    case 'lower-opponent-rebuff': case 'lower-opponent-stat':
      c.keys(v, path, ['kind', v.kind === 'lower-opponent-rebuff' ? 'type' : 'stat', 'ranks', 'target']);
      target(new Set(['attack-targets', 'all-opponents']));
      if (v.type === 'move-type' && !['move-used', 'sync-used', 'max-used'].includes(String(event?.kind))) c.fail(path, 'move-type needs a move event');
      if (v.kind === 'lower-opponent-rebuff') c.type(v.type, path, ['target-weakness', 'move-type', 'Stellar']);
      else if (!OPP_STATS.has(String(v.stat))) c.fail(path, 'unknown stat');
      c.amount(v.ranks, `${path}.ranks`, { integer: true, min: 1, max: v.kind === 'lower-opponent-rebuff' ? 3 : 6 });
      // On entry nothing has been hit yet: entry effects reach every supplied opponent.
      if ((event?.kind === 'entry' || event?.kind === 'hp-at-or-below' || event?.kind === 'fainted') && v.target !== 'all-opponents') c.fail(path, 'opponent effects on entry or HP events need target all-opponents');
      break;
    case 'apply-opponent-break':
      c.keys(v, path, ['kind', 'category', 'target']); target(new Set(['attack-targets', 'all-opponents']));
      if (v.category !== 'physical' && v.category !== 'special') c.fail(path, 'category must be physical/special');
      if (event?.kind === 'entry' && v.target !== 'all-opponents') c.fail(path, 'opponent effects on entry need target all-opponents');
      break;
    case 'inflict-opponent-condition':
      c.keys(v, path, ['kind', 'condition', 'target']); target(new Set(['attack-targets', 'all-opponents']));
      if (!INTERFERENCE.has(String(v.condition)) && !STATUSES.has(String(v.condition))) c.fail(path, 'condition must be an interference condition or a status');
      if (event?.kind === 'entry' && v.target !== 'all-opponents') c.fail(path, 'opponent effects on entry need target all-opponents');
      break;
    case 'choose-one':
      c.keys(v, path, ['kind', 'options', 'times', 'sameForAllTargets']);
      if (typeof v.sameForAllTargets !== 'boolean') c.fail(path, 'sameForAllTargets must be true/false');
      if (v.times !== undefined) c.amount(v.times, `${path}.times`, { integer: true, min: 1, max: 10 });
      if (!Array.isArray(v.options) || v.options.length < 2) { c.fail(path, 'options must list at least two effects'); break; }
      v.options.forEach((o, i) => {
        if (isObj(o) && o.kind === 'choose-one') return c.fail(`${path}.options[${i}]`, 'choose-one cannot be nested');
        checkEffect(c, o, `${path}.options[${i}]`, event, true);
        if (isObj(o) && o.kind === 'all-of' && Array.isArray(o.effects) && v.sameForAllTargets !== true
          && o.effects.some((e) => isObj(e) && e.target === 'all-allies'))
          c.fail(`${path}.options[${i}]`, 'all-allies options need sameForAllTargets (the text must say the same one applies to all)');
        // A different random pick per pair is not expressible; all allies get one pick only when the text says so.
        if (isObj(o) && o.target === 'all-allies' && v.sameForAllTargets !== true)
          c.fail(`${path}.options[${i}]`, 'all-allies options need sameForAllTargets (the text must say the same one applies to all)');
      });
      break;
    case 'all-of':
      c.keys(v, path, ['kind', 'effects']);
      if (!inChoice) c.fail(path, 'all-of is only a choose-one option');
      if (!Array.isArray(v.effects) || v.effects.length < 2) c.fail(path, 'all-of needs at least two effects');
      else v.effects.forEach((e, i) => {
        if (isObj(e) && (e.kind === 'all-of' || e.kind === 'choose-one')) return c.fail(`${path}.effects[${i}]`, 'cannot be nested');
        checkEffect(c, e, `${path}.effects[${i}]`, event);
      });
      break;
    case 'sync-terastallize': c.keys(v, path, ['kind', 'type']); c.type(v.type, path, ['Stellar']); break;
    case 'reset-lowered-stats': c.keys(v, path, ['kind']); break;
    case 'convert-stat-raises-to-next':
      c.keys(v, path, ['kind', 'stat', 'next']);
      if (!STATS.has(String(v.stat))) c.fail(path, 'unknown stat');
      if (!['physical', 'special', 'sync'].includes(String(v.next))) c.fail(path, 'next must be physical/special/sync');
      break;
    case 'remove-fields':
      c.keys(v, path, ['kind', 'fields']);
      if (!Array.isArray(v.fields) || !v.fields.length || v.fields.some((f) => !['weather', 'terrain', 'zone'].includes(String(f)))) c.fail(path, 'fields must list weather/terrain/zone');
      break;
    case 'double-lowered-stats':
      c.keys(v, path, ['kind', 'target']); target(new Set(['attack-targets', 'all-opponents'])); break;
    case 'toggle-form':
      c.keys(v, path, ['kind', 'forms']);
      if (!Array.isArray(v.forms) || v.forms.length !== 2 || v.forms.some((f) => typeof f !== 'string' || !f)) c.fail(path, 'forms must be two form names'); break;
    case 'change-form': c.keys(v, path, ['kind', 'form']); if (typeof v.form !== 'string' || !v.form) c.fail(path, 'form name required'); break;
    case 'apply-opponent-field-effect':
      c.keys(v, path, ['kind', 'id']); if (v.id !== 'No Stat Increases') c.fail(path, 'id must be No Stat Increases'); break;
    case 'reduce-mp':
      c.keys(v, path, ['kind', 'moveId', 'amount']);
      if (!(Number.isInteger(v.moveId) && (v.moveId as number) > 0)) c.fail(path, 'moveId must be a positive integer');
      c.amount(v.amount, `${path}.amount`, { integer: true, min: 1, max: 10 }); break;
    case 'reduce-moves-mp':
      c.keys(v, path, ['kind', 'moves', 'amount']); if (!MOVE_GROUPS.has(String(v.moves))) c.fail(path, 'unknown move group');
      c.amount(v.amount, `${path}.amount`, { integer: true, min: 1, max: 10 }); break;
    case 'double-next':
      c.keys(v, path, ['kind', 'next', 'target']); target();
      if (!['physical', 'special', 'sync'].includes(String(v.next))) c.fail(path, 'next must be physical/special/sync');
      break;
    case 'raise-sync-buff': c.keys(v, path, ['kind', 'ranks']); c.amount(v.ranks, `${path}.ranks`, { integer: true, min: 1, max: 5 }); break;
    case 'restore-mp':
      c.keys(v, path, ['kind', 'move', 'moveId', 'amount']);
      if (!['buddy', 'used-move', 'all-moves', 'trainer-moves', 'quick-moves', 'berry-moves', 'status-moves', 'heals-moves', 'move-id'].includes(String(v.move)))
        c.fail(path, 'move must be buddy/used-move/all-moves/trainer-moves/quick-moves/berry-moves/status-moves/heals-moves/move-id');
      if (v.move === 'used-move' && !((event?.kind === 'move-used' && event.by === 'self') || event?.kind === 'move-mp-depleted'))
        c.fail(path, 'used-move needs a move-used event by self or move-mp-depleted');
      if ((v.move === 'move-id') !== (v.moveId !== undefined)) c.fail(path, 'moveId goes with move move-id (and only with it)');
      if (v.moveId !== undefined && !(Number.isInteger(v.moveId) && (v.moveId as number) > 0)) c.fail(path, 'moveId must be a positive integer');
      c.amount(v.amount, `${path}.amount`, { integer: true, min: 1, max: 99 }); break; // "Restores 50 MP" refills the move
    default: c.fail(path, `unknown effect kind ${JSON.stringify(v.kind)}`);
  }
  if (isObj(v) && v.target === 'acting-ally' && (event?.kind === 'entry' || event?.kind === 'hit-by-opponent-attack' || event?.kind === 'hp-at-or-below' || event?.kind === 'opponent-attack-avoided' || event?.kind === 'fainted'))
    c.fail(path, 'acting-ally needs an ally action event');
  if (isObj(v) && event?.kind === 'hit-by-opponent-attack' && v.target === 'all-opponents')
    c.fail(path, 'on hit-by-opponent-attack, opponent effects reach the attacker: use target attack-targets');
  if (isObj(v) && v.target === 'targeted-ally' && !(event?.kind === 'move-used' && event.targets === 'ally'))
    c.fail(path, 'targeted-ally needs a move-used event with targets ally');
}

function checkRule(c: Checker, v: unknown, path: string): void {
  if (!isObj(v)) return c.fail(path, 'rule must be an object');
  if (v.kind === 'modifier') {
    c.keys(v, path, ['kind', 'holder', 'while', 'modifier']);
    if (v.holder !== 'self' && v.holder !== 'all-allies') c.fail(path, 'holder must be self/all-allies');
    if (!Array.isArray(v.while)) c.fail(path, 'while must be an array (empty = always)');
    else v.while.forEach((x, i) => checkCondition(c, x, `${path}.while[${i}]`));
    // Damage is evaluated for the attacking ally, so "user" conditions on a team modifier would silently mean the attacker.
    if (v.holder === 'all-allies' && Array.isArray(v.while) && v.while.some(mentionsUser))
      c.fail(`${path}.while`, 'all-allies modifiers cannot use user conditions (stat-rank, user-hp-below-full, user-hp-in-pinch); use attacker-stat-rank for the attacking ally');
    const m = v.modifier;
    if (!isObj(m)) return c.fail(`${path}.modifier`, 'required');
    if (m.kind === 'damage-boost') {
      c.keys(m, `${path}.modifier`, ['kind', 'scope', 'amount', 'moveTypes', 'moveIds']);
      if (m.moveIds !== undefined && (!Array.isArray(m.moveIds) || !m.moveIds.length || m.moveIds.some((id) => !(Number.isInteger(id) && id > 0))))
        c.fail(`${path}.modifier`, 'moveIds must be positive integers');
      if (!SCOPES.has(String(m.scope))) c.fail(`${path}.modifier`, 'unknown scope');
      c.amount(m.amount, `${path}.modifier.amount`, { min: 0.01, max: 10 });
      if (m.moveTypes !== undefined) {
        if (!Array.isArray(m.moveTypes) || !m.moveTypes.length) c.fail(`${path}.modifier`, 'moveTypes must be a non-empty array');
        else m.moveTypes.forEach((t) => c.type(t, `${path}.modifier.moveTypes`));
      }
    } else if (m.kind === 'rank-scaled-damage-boost') {
      c.keys(m, `${path}.modifier`, ['kind', 'scope', 'subject', 'stat', 'direction', 'perRank']);
      if (!SCOPES.has(String(m.scope))) c.fail(`${path}.modifier`, 'unknown scope');
      if (m.subject !== 'attacker' && m.subject !== 'target') c.fail(`${path}.modifier`, 'subject must be attacker/target');
      if (!(m.subject === 'attacker' ? ATTACKER_STATS : OPP_STATS).has(String(m.stat))) c.fail(`${path}.modifier`, 'unknown stat for this subject');
      if (m.direction !== 'raised' && m.direction !== 'lowered') c.fail(`${path}.modifier`, 'direction must be raised/lowered');
      c.amount(m.perRank, `${path}.modifier.perRank`, { min: 0.001, max: 2 });
    } else if (m.kind === 'field-extension') {
      c.keys(m, `${path}.modifier`, ['kind', 'field', 'id', 'seconds']);
      if (!FIELDS.has(String(m.field)) && m.field !== DAMAGE_FIELD) c.fail(`${path}.modifier`, 'unknown field kind');
      if (typeof m.id !== 'string' || !m.id || m.id === 'any') c.fail(`${path}.modifier`, 'a specific field id is required');
      c.amount(m.seconds, `${path}.modifier.seconds`, { integer: true, min: 1, max: 120 });
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'field-extension takes no conditions');
    } else if (m.kind === 'stat-multiplier') {
      c.keys(m, `${path}.modifier`, ['kind', 'stats', 'amount']); c.listOf(m.stats, `${path}.modifier.stats`, STATS, 'stats');
      c.amount(m.amount, `${path}.modifier.amount`, { min: 0.01, max: 3 });
    } else if (m.kind === 'opponent-damage-taken') {
      c.keys(m, `${path}.modifier`, ['kind', 'category', 'amount']);
      if (m.category !== 'physical' && m.category !== 'special') c.fail(`${path}.modifier`, 'category must be physical/special');
      c.amount(m.amount, `${path}.modifier.amount`, { min: 0.01, max: 3 });
      if (v.holder !== 'all-allies') c.fail(path, 'opponent-damage-taken holder must be all-allies');
    } else if (m.kind === 'total-rank-scaled-damage-boost' || m.kind === 'next-scaled-damage-boost' || m.kind === 'hp-scaled-damage-boost') {
      const total = m.kind === 'total-rank-scaled-damage-boost', next = m.kind === 'next-scaled-damage-boost';
      c.keys(m, `${path}.modifier`, ['kind', 'scope', ...(total ? ['subject', 'direction'] : next ? ['next', 'perRank'] : ['direction', 'amount'])]);
      if (m.scope !== 'move' && m.scope !== 'sync') c.fail(`${path}.modifier`, 'scope must be move/sync');
      if (total && m.subject !== 'attacker' && m.subject !== 'target') c.fail(`${path}.modifier`, 'subject must be attacker/target');
      if (total && m.direction !== 'raised' && m.direction !== 'lowered') c.fail(`${path}.modifier`, 'direction must be raised/lowered');
      if (next && !['physical', 'special', 'sync'].includes(String(m.next))) c.fail(`${path}.modifier`, 'next must be physical/special/sync');
      if (next) c.amount(m.perRank, `${path}.modifier.perRank`, { min: 0.001, max: 2 });
      if (!total && !next) {
        if (m.direction !== 'higher' && m.direction !== 'lower') c.fail(`${path}.modifier`, 'direction must be higher/lower');
        c.amount(m.amount, `${path}.modifier.amount`, { min: 0.01, max: 3 });
      }
      if (v.holder !== 'self') c.fail(path, `${m.kind} holder must be self`);
    } else if (m.kind === 'sync-buff-scaled-damage-boost') {
      c.keys(m, `${path}.modifier`, ['kind', 'scope', 'perRank', 'maximum']);
      if (m.scope !== 'move' && m.scope !== 'sync') c.fail(`${path}.modifier`, 'scope must be move/sync');
      c.amount(m.perRank, `${path}.modifier.perRank`, { min: 0.001, max: 2 });
      c.amount(m.maximum, `${path}.modifier.maximum`, { min: 0.01, max: 3 });
      if (v.holder !== 'self') c.fail(path, `${m.kind} holder must be self`);
    } else if (['gauge-scaled-sync-boost', 'stat-raise-multiplier', 'stat-drop-flip', 'share-own-stat-raises', 'multistrike-minimum'].includes(String(m.kind))) {
      const p = `${path}.modifier`;
      c.keys(m, p, ['kind', ...(m.kind === 'stat-raise-multiplier' ? ['source', 'multiplier'] : m.kind === 'stat-drop-flip' ? ['stats']
        : m.kind === 'multistrike-minimum' ? ['hits'] : [])]);
      if (m.kind === 'stat-raise-multiplier') {
        if (!['user-status-moves', 'user-moves', 'any'].includes(String(m.source))) c.fail(p, 'source must be user-status-moves/user-moves/any');
        c.amount(m.multiplier, `${p}.multiplier`, { integer: true, min: 2, max: 6 });
      }
      if (m.stats !== undefined) c.listOf(m.stats, `${p}.stats`, STATS, 'stats');
      if (m.kind === 'multistrike-minimum' && m.hits !== 'maximum' && !(Number.isInteger(m.hits) && (m.hits as number) >= 2 && (m.hits as number) <= 5)) c.fail(p, 'hits must be 2–5 or maximum');
      if (v.holder !== 'self') c.fail(path, `${String(m.kind)} holder must be self`);
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, `${String(m.kind)} takes no conditions`);
    } else if (m.kind === 'attack-gauge-cost' || m.kind === 'move-power-multiplier') {
      const amount = m.kind === 'attack-gauge-cost' ? 'slots' : 'multiplier';
      c.keys(m, `${path}.modifier`, ['kind', amount, 'moveIds']);
      c.amount(m[amount], `${path}.modifier.${amount}`, m.kind === 'attack-gauge-cost' ? { integer: true, min: 1, max: 6 } : { min: 1.01, max: 10 });
      if (m.moveIds !== undefined && (!Array.isArray(m.moveIds) || !m.moveIds.length || m.moveIds.some((id) => !(Number.isInteger(id) && id > 0))))
        c.fail(`${path}.modifier`, 'moveIds must be positive integers');
      if (v.holder !== 'self') c.fail(path, `${m.kind} holder must be self`);
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, `${m.kind} takes no conditions`);
    } else if (m.kind === 'move-type-change') {
      c.keys(m, `${path}.modifier`, ['kind', 'from', 'to', 'sync']); if (m.sync !== undefined && m.sync !== true) c.fail(path, 'sync must be true when present');
      c.type(m.from, `${path}.modifier`); c.type(m.to, `${path}.modifier`);
      if (v.holder !== 'self') c.fail(path, 'move-type-change holder must be self');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'move-type-change takes no conditions');
    } else if (m.kind === 'move-type-to-weakness') {
      c.keys(m, `${path}.modifier`, ['kind', 'types', 'moveIds']);
      if (m.types !== undefined) c.listOf(m.types, `${path}.modifier.types`, TYPE_NAMES, 'types');
      if (m.moveIds !== undefined && (!Array.isArray(m.moveIds) || !m.moveIds.length || m.moveIds.some((id) => !(Number.isInteger(id) && id > 0))))
        c.fail(`${path}.modifier`, 'moveIds must be positive integers');
      if (v.holder !== 'self') c.fail(path, 'move-type-to-weakness holder must be self');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'move-type-to-weakness takes no conditions');
    } else if (m.kind === 'poison-upgrade') {
      c.keys(m, `${path}.modifier`, ['kind']);
      if (v.holder !== 'all-allies') c.fail(path, 'poison-upgrade holder must be all-allies');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'poison-upgrade takes no conditions');
    } else if (m.kind === 'target-expansion') {
      c.keys(m, `${path}.modifier`, ['kind', 'moves', 'syncMove', 'maxMove']);
      if (!['none', 'attack', 'all'].includes(String(m.moves))) c.fail(`${path}.modifier`, 'moves must be none/attack/all');
      if (typeof m.syncMove !== 'boolean' || typeof m.maxMove !== 'boolean') c.fail(`${path}.modifier`, 'syncMove/maxMove must be true/false');
      if (v.holder !== 'self') c.fail(path, 'target-expansion holder must be self');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'target-expansion takes no conditions');
    } else if (m.kind === 'proc-chance-boost') {
      c.keys(m, `${path}.modifier`, ['kind', 'effects', 'multiplier', 'certain']);
      if (!['stat-lowering', 'stat-raising', 'interference', 'status'].includes(String(m.effects))) c.fail(`${path}.modifier`, 'effects must be stat-lowering/stat-raising/interference/status');
      if ((m.multiplier === undefined) === (m.certain === undefined)) c.fail(`${path}.modifier`, 'exactly one of multiplier / certain');
      if (m.certain !== undefined && m.certain !== true) c.fail(`${path}.modifier`, 'certain must be true when present');
      if (m.multiplier !== undefined) c.amount(m.multiplier, `${path}.modifier.multiplier`, { min: 1, max: 20 });
      if (v.holder !== 'self') c.fail(path, 'proc-chance-boost holder must be self');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'proc-chance-boost takes no conditions');
    } else if (m.kind === 'move-stat-drop-multiplier') {
      c.keys(m, `${path}.modifier`, ['kind', 'moveId', 'multiplier', 'statusMoves', 'targetConditions']);
      if (m.statusMoves !== undefined && m.statusMoves !== true) c.fail(`${path}.modifier`, 'statusMoves must be true when present');
      if (m.targetConditions !== undefined) c.listOf(m.targetConditions, `${path}.modifier.targetConditions`, new Set([...STATUSES, ...INTERFERENCE]), 'conditions');
      if (m.moveId !== undefined && !(Number.isInteger(m.moveId) && (m.moveId as number) > 0)) c.fail(`${path}.modifier`, 'moveId must be a positive integer');
      c.amount(m.multiplier, `${path}.modifier.multiplier`, { integer: true, min: 2, max: 10 });
      if (v.holder !== 'self') c.fail(path, `${m.kind} holder must be self`);
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, `${m.kind} takes no conditions`);
    } else if (m.kind === 'bypass-target-protection') {
      c.keys(m, `${path}.modifier`, ['kind', 'ignores']);
      const allowed = ['damage-reduction-passives', 'damage-reduction-fields', 'critical-protection', 'enduring', 'miss'];
      if (!Array.isArray(m.ignores) || !m.ignores.length || m.ignores.some((x) => !allowed.includes(String(x))) || new Set(m.ignores).size !== m.ignores.length)
        c.fail(`${path}.modifier`, `ignores must list distinct values of ${allowed.join('/')}`);
      if (v.holder !== 'self') c.fail(path, 'bypass-target-protection holder must be self');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'bypass-target-protection takes no conditions');
    } else if (m.kind === 'spread-move-effects') {
      c.keys(m, `${path}.modifier`, ['kind', 'effects', 'moves']);
      if (m.effects !== 'stat-drops' && m.effects !== 'status-conditions') c.fail(`${path}.modifier`, 'effects must be stat-drops/status-conditions');
      if (m.moves !== 'all' && m.moves !== 'status') c.fail(`${path}.modifier`, 'moves must be all/status');
      if (v.holder !== 'self') c.fail(path, 'spread-move-effects holder must be self');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'spread-move-effects takes no conditions');
    } else if (m.kind === 'swap-form-before-move-type') {
      c.keys(m, `${path}.modifier`, ['kind', 'type']); c.type(m.type, `${path}.modifier`);
      if (v.holder !== 'self') c.fail(path, 'swap-form-before-move-type holder must be self');
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'swap-form-before-move-type takes no conditions');
    } else if (m.kind === 'guaranteed-critical') {
      c.keys(m, `${path}.modifier`, ['kind', 'scope']);
      if (!['move-and-sync', 'sync', 'move', 'sync-and-max'].includes(String(m.scope))) c.fail(`${path}.modifier`, 'unknown scope');
    } else c.fail(`${path}.modifier`, `unknown modifier kind ${JSON.stringify(m.kind)}`);
    return;
  }
  if (v.kind === 'trigger') {
    c.keys(v, path, ['kind', 'on', 'when', 'limit', 'chance', 'effects']);
    checkEvent(c, v.on, `${path}.on`);
    if (isObj(v.on) && v.on.perHit && v.limit !== undefined) c.fail(path, 'perHit triggers take no per-battle limit (ask the user how they interact)');
    if (isObj(v.on) && v.on.kind === 'next-rank-reached' && v.limit === undefined)
      c.fail(path, 'next-rank-reached needs a per-battle limit ("the first time … each battle")');
    if (v.chance !== undefined) {
      c.amount(v.chance, `${path}.chance`, { integer: true, min: 1, max: 99 });
      // "This effect can activate only once per battle": a failed roll is no activation. Whether it uses up "the first time" is unconfirmed.
      if (v.limit !== undefined && !(isObj(v.limit) && v.limit.countsActivations === true)) c.fail(path, 'chance with a per-battle limit needs countsActivations ("can activate only once"); ask the user about "the first time"');
    }
    if (!Array.isArray(v.when)) c.fail(path, 'when must be an array (empty = always)');
    else v.when.forEach((x, i) => {
      const p = `${path}.when[${i}]`;
      if (!isObj(x)) return c.fail(p, 'trigger condition must be an object');
      if (x.kind === 'critical-hit' || x.kind === 'super-effective') {
        c.keys(x, p, ['kind']);
        if (!isObj(v.on) || !['move-used', 'sync-used', 'max-used'].includes(String(v.on.kind))) c.fail(p, `${x.kind} needs a move event`);
        return;
      }
      if (x.kind === 'target-weakness' || x.kind === 'target-no-raised-stats') {
        c.keys(x, p, ['kind', ...(x.kind === 'target-weakness' ? ['types'] : [])]);
        if (x.kind === 'target-weakness') c.listOf(x.types, p, TYPE_NAMES, 'types');
        if (!isObj(v.on) || !['move-used', 'sync-used', 'max-used'].includes(String(v.on.kind))) c.fail(p, `${x.kind} needs a move event`);
        return;
      }
      if (x.kind === 'moves-mp' || x.kind === 'user-form') return checkCondition(c, x, p);
      if (x.kind === 'user-hp') { c.keys(x, p, ['kind', 'min', 'max']); return c.percentRange(x, p); }
      if (x.kind === 'user-interference') { c.keys(x, p, ['kind', 'conditions']); return c.listOf(x.conditions, p, new Set(['flinching', 'confused', 'trapped']), 'conditions'); }
      if (x.kind === 'observed') { c.keys(x, p, ['kind', 'what']); if (!OBSERVATIONS.has(String(x.what))) c.fail(p, `what must be ${[...OBSERVATIONS].join('/')}`); return; }
      if (x.kind === 'opponent-damage-field') { c.keys(x, p, ['kind', 'type']); return c.type(x.type, p); }
      if (x.kind === 'target-condition') {
        c.keys(x, p, ['kind', 'conditions']);
        if (!isObj(v.on) || !['move-used', 'max-used'].includes(String(v.on.kind))) c.fail(p, 'target-condition needs a move-used or max-used event');
        if (!Array.isArray(x.conditions) || !x.conditions.length
          || x.conditions.some((k) => !STATUSES.has(String(k)) && !INTERFERENCE.has(String(k)) && k !== 'no evasion'))
          c.fail(p, 'conditions must be statuses (burned, poisoned, …), flinching/confused/trapped/restrained or "no evasion"');
        return;
      }
      if (x.kind === 'user-status') {
        c.keys(x, p, ['kind', 'statuses']);
        if (!Array.isArray(x.statuses) || !x.statuses.length || x.statuses.some((k) => !STATUSES.has(String(k))))
          c.fail(p, 'statuses must be poisoned/badly poisoned/burned/paralyzed/asleep/frozen');
        return;
      }
      if (x.kind === 'buddy-move-mp-zero') return c.keys(x, p, ['kind']);
      if (x.kind === 'user-hp-full') {
        c.keys(x, p, ['kind']);
        if (!isObj(v.on) || v.on.kind !== 'entry') c.fail(p, 'user-hp-full needs the entry event');
        return;
      }
      if (x.kind === 'opponents-hit') {
        c.keys(x, p, ['kind', 'count']);
        if (![1, 2, 3].includes(x.count as number)) c.fail(p, 'count must be 1, 2 or 3');
        if (!isObj(v.on) || v.on.kind !== 'sync-used') c.fail(p, 'opponents-hit needs a sync-used event');
        return;
      }
      if (x.kind === 'move-mp-left') {
        c.keys(x, p, ['kind', 'moveId']);
        if (!(Number.isInteger(x.moveId) && (x.moveId as number) > 0)) c.fail(p, 'moveId must be a positive integer');
        return;
      }
      if (x.kind === 'opponents-on-field') {
        c.keys(x, p, ['kind', 'count']);
        if (![1, 2, 3].includes(x.count as number)) c.fail(p, 'count must be 1, 2 or 3');
        return;
      }
      if (x.kind === 'team-sync-buff') {
        c.keys(x, p, ['kind', 'min', 'max']);
        const bound = (n: unknown) => n === undefined || (Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 20);
        if (!bound(x.min) || !bound(x.max) || (x.min === undefined && x.max === undefined)) c.fail(p, 'min/max must be integers 0–20 (at least one)');
        return;
      }
      if (x.kind !== 'field-active') return c.fail(p, 'trigger conditions are field-active, opponent-damage-field, target-condition, user-status, user-hp-full, buddy-move-mp-zero or team-sync-buff');
      c.keys(x, p, ['kind', 'field', 'id']);
      if (!FIELDS.has(String(x.field))) c.fail(p, 'unknown field kind');
      if (typeof x.id !== 'string' || !x.id) c.fail(p, 'id required ("any" for any)');
    });
    if (v.limit !== undefined) {
      if (!isObj(v.limit) || !Number.isInteger(v.limit.perBattle) || (v.limit.perBattle as number) < 1) c.fail(`${path}.limit`, 'perBattle must be a positive integer');
      else {
        c.keys(v.limit, `${path}.limit`, ['perBattle', 'group', 'perMove', 'perTarget', 'countsActivations']);
        if (v.limit.countsActivations !== undefined && v.limit.countsActivations !== true) c.fail(`${path}.limit`, 'countsActivations must be true when present');
        if (v.limit.perMove !== undefined && v.limit.perMove !== true) c.fail(`${path}.limit`, 'perMove must be true when present');
        if (v.limit.perTarget !== undefined) {
          if (v.limit.perTarget !== true) c.fail(`${path}.limit`, 'perTarget must be true when present');
          if (!isObj(v.on) || !['move-used', 'sync-used', 'max-used'].includes(String(v.on.kind))) c.fail(`${path}.limit`, 'perTarget needs a move event');
          if (Array.isArray(v.effects) && v.effects.some((e) => !isObj(e) || e.target !== 'attack-targets')) c.fail(`${path}.limit`, 'perTarget needs effects on attack-targets only');
        }
        if (v.limit.group !== undefined && (typeof v.limit.group !== 'string' || !v.limit.group)) c.fail(`${path}.limit`, 'group must be a non-empty string');
      }
    }
    if (!Array.isArray(v.effects) || !v.effects.length) c.fail(path, 'effects must be a non-empty array');
    else v.effects.forEach((e, i) => checkEffect(c, e, `${path}.effects[${i}]`, isObj(v.on) ? v.on : undefined));
    return;
  }
  c.fail(path, `unknown rule kind ${JSON.stringify(v.kind)}`);
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUMBER_PATTERN = new RegExp(String.raw`\b(?:\d+(?:\.\d+)?|${Object.keys(NUMBER_WORDS).join('|')})\b`, 'gi');

/** Curly quotes, whitespace and case normalized; numbers kept. */
export const canonicalText = (s: string): string =>
  s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * For quote matching across a family: canonicalText with numbers as "#" and the plural right after the number
 * dropped ("by two ranks" → "by # rank", "by two stat ranks" → "by # stat rank").
 */
export const normalizeText = (s: string): string => canonicalText(s).replace(NUMBER_PATTERN, '#')
  .replace(/# (stat )?([a-z]+?)s\b/g, '# $1$2');

/** Numbers in a passive's description, in order ("one" → 1, "30%" → 30). */
export function numbersInText(text: string): number[] {
  return [...text.matchAll(NUMBER_PATTERN)].map((m) => NUMBER_WORDS[m[0].toLowerCase()] ?? Number(m[0]));
}

/** Trailing rank of a passive name: "Solar Flare 9" → 9. */
export function passiveRank(name: string): number | null {
  const m = name.trim().match(/(\d+)$/);
  return m ? Number(m[1]) : null;
}

/** Text the quotes must cover: everything but punctuation and parenthetical reminders. */
function uncovered(text: string, quotes: string[]): string {
  // Parentheticals ("(A Dark Zone powers up …)", "Circle (Special)") need no coverage, in the text or in a quote.
  const strip = (s: string) => normalizeText(s).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  let rest = strip(text);
  for (const q of quotes.map(strip).filter(Boolean).sort((a, b) => b.length - a.length)) rest = rest.split(q).join(' ');
  return rest.replace(/[^a-z0-9#%]+/g, ' ').trim();
}

export interface SpecValidation { ok: boolean; errors: string[]; supported: boolean }

/**
 * Validate a spec. `ok` = well-formed and fully covering; `supported` = ok, no questions, and every
 * clause is a rule or an allowed ignore (a spec can be valid yet record an honest gap).
 */
export function validateMechanicSpec(value: unknown): SpecValidation {
  const errors: string[] = [];
  const c = new Checker(errors);
  if (!isObj(value)) return { ok: false, supported: false, errors: ['spec must be an object'] };
  c.keys(value, 'spec', ['schema', 'family', 'passives', 'clauses', 'questions', 'example', 'provenance']);
  if (value.schema !== MECHANIC_SPEC_SCHEMA) c.fail('spec.schema', `must be ${MECHANIC_SPEC_SCHEMA}`);
  if (typeof value.family !== 'string' || !value.family) c.fail('spec.family', 'required');
  const passives = Array.isArray(value.passives) ? value.passives : [];
  if (!passives.length) c.fail('spec.passives', 'must list at least one passive');
  passives.forEach((p, i) => {
    if (!isObj(p) || !Number.isInteger(p.id) || typeof p.name !== 'string' || typeof p.text !== 'string' || !p.text) c.fail(`spec.passives[${i}]`, 'needs id, name, text');
  });
  const clauses = Array.isArray(value.clauses) ? value.clauses : [];
  if (!clauses.length) c.fail('spec.clauses', 'must have at least one clause');
  let supported = true;
  clauses.forEach((cl, i) => {
    const path = `spec.clauses[${i}]`;
    if (!isObj(cl)) return c.fail(path, 'clause must be an object');
    c.keys(cl, path, ['quote', 'rule', 'ignored', 'unsupported', 'needs']);
    if (typeof cl.quote !== 'string' || !cl.quote.trim()) c.fail(path, 'quote required');
    const outcomes = ['rule', 'ignored', 'unsupported', 'needs'].filter((k) => cl[k] !== undefined);
    if (outcomes.length !== 1) c.fail(path, 'exactly one of rule, ignored, unsupported, needs');
    if (cl.rule !== undefined) checkRule(c, cl.rule, `${path}.rule`);
    if (cl.ignored !== undefined) {
      if (!isObj(cl.ignored) || !['healing', 'move-gauge', 'status', 'incoming-damage'].includes(String(cl.ignored.category)) || typeof cl.ignored.reason !== 'string')
        c.fail(`${path}.ignored`, 'needs category healing/move-gauge/status/incoming-damage and reason');
    }
    if (cl.unsupported !== undefined) { supported = false; if (typeof cl.unsupported !== 'string') c.fail(path, 'unsupported must be a reason'); }
    if (cl.needs !== undefined) { supported = false; if (!isObj(cl.needs) || typeof cl.needs.block !== 'string' || typeof cl.needs.why !== 'string') c.fail(`${path}.needs`, 'needs block and why'); }
    if (typeof cl.quote === 'string') for (const p of passives) {
      if (isObj(p) && typeof p.text === 'string' && !normalizeText(p.text).includes(normalizeText(cl.quote)))
        c.fail(path, `quote not found in passive ${String(p.id)}: ${JSON.stringify(cl.quote)}`);
    }
  });
  const quotes = clauses.flatMap((cl) => (isObj(cl) && typeof cl.quote === 'string' ? [cl.quote] : []));
  for (const p of passives) if (isObj(p) && typeof p.text === 'string') {
    const left = uncovered(p.text, quotes);
    if (left) c.fail(`spec.passives[${String(p.id)}]`, `text not covered by any clause: "${left}"`);
  }
  if (!Array.isArray(value.questions)) c.fail('spec.questions', 'must be an array');
  else if (value.questions.length) supported = false;
  if (!isObj(value.provenance) || !['claude', 'user', 'migration'].includes(String(value.provenance.author)) || typeof value.provenance.createdAt !== 'string')
    c.fail('spec.provenance', 'needs author claude/user/migration and createdAt');
  return { ok: errors.length === 0, supported: errors.length === 0 && supported, errors };
}

/** Resolve one amount for one passive. Throws when the passive cannot supply it. */
export function resolveAmount(a: Amount, passive: { id: number; name: string; text: string }): number {
  if (a.value !== undefined) return a.value;
  if (a.perPassive !== undefined) {
    const v = a.perPassive[String(passive.id)];
    if (v === undefined) throw new Error(`perPassive has no value for passive ${passive.id}`);
    return v;
  }
  if (a.fromText !== undefined) {
    const v = numbersInText(passive.text)[a.fromText];
    if (v === undefined) throw new Error(`passive ${passive.id} text has no number #${a.fromText}`);
    return v;
  }
  const rank = passiveRank(passive.name);
  if (rank === null) throw new Error(`passive ${passive.id} name "${passive.name}" has no rank`);
  return Math.round(rank * a.perRank! * 1e9) / 1e9;
}

function mapAmounts<A, B>(rule: SpecRule<A>, f: (a: A) => B): SpecRule<B> {
  if (rule.kind === 'modifier') {
    const m = rule.modifier;
    return { ...rule, modifier: m.kind === 'damage-boost' ? { ...m, amount: f(m.amount) }
      : m.kind === 'rank-scaled-damage-boost' ? { ...m, perRank: f(m.perRank) }
      : m.kind === 'stat-multiplier' || m.kind === 'hp-scaled-damage-boost' || m.kind === 'opponent-damage-taken' ? { ...m, amount: f(m.amount) }
      : m.kind === 'next-scaled-damage-boost' ? { ...m, perRank: f(m.perRank) }
      : m.kind === 'sync-buff-scaled-damage-boost' ? { ...m, perRank: f(m.perRank), maximum: f(m.maximum) }
      : m.kind === 'stat-raise-multiplier' ? { ...m, multiplier: f(m.multiplier) }
      : m.kind === 'field-extension' ? { ...m, seconds: f(m.seconds) }
      : m.kind === 'proc-chance-boost' && m.multiplier !== undefined ? { ...m, multiplier: f(m.multiplier) }
      : m.kind === 'attack-gauge-cost' ? { ...m, slots: f(m.slots) }
      : m.kind === 'move-power-multiplier' ? { ...m, multiplier: f(m.multiplier) }
      : m.kind === 'move-stat-drop-multiplier' ? { ...m, multiplier: f(m.multiplier) } : m } as SpecRule<B>;
  }
  const effect = (e: SpecEffect<A>): SpecEffect<B> => (e.kind === 'choose-one'
    ? { ...e, options: e.options.map(effect), ...(e.times !== undefined ? { times: f(e.times) } : {}) }
    : e.kind === 'all-of' ? { ...e, effects: e.effects.map(effect) }
    : 'ranks' in e ? { ...e, ranks: f(e.ranks as A) }
    : 'amount' in e ? { ...e, amount: f(e.amount as A) } : e) as SpecEffect<B>;
  const { chance, ...trigger } = rule;
  return { ...trigger, ...(chance !== undefined ? { chance: f(chance) } : {}), effects: rule.effects.map(effect) };
}

/**
 * Compile a supported spec into concrete rules for each of its passives (passive id → rules, in
 * clause order; ignored clauses become `ignored`). Re-validates resolved amounts against the ranges.
 */
export function compileMechanicSpec(spec: MechanicSpec): Map<number, Array<{ rule: ResolvedSpecRule } | { ignored: NonNullable<SpecClause['ignored']> }>> {
  const validation = validateMechanicSpec(spec);
  if (!validation.supported) throw new Error(`Spec ${spec.family} is not supported: ${validation.errors.join('; ') || 'open questions or unsupported clauses'}`);
  const out = new Map<number, Array<{ rule: ResolvedSpecRule } | { ignored: NonNullable<SpecClause['ignored']> }>>();
  for (const passive of spec.passives) {
    const items: Array<{ rule: ResolvedSpecRule } | { ignored: NonNullable<SpecClause['ignored']> }> = [];
    for (const [i, clause] of spec.clauses.entries()) {
      if (clause.ignored) { items.push({ ignored: clause.ignored }); continue; }
      const rule = mapAmounts(clause.rule!, (a) => resolveAmount(a, passive));
      const errors: string[] = [];
      checkRule(new Checker(errors), mapAmounts(rule, (value) => ({ value, source: 'text' })), `passive ${passive.id} clause ${i}`);
      if (errors.length) throw new Error(`Spec ${spec.family}: ${errors.join('; ')}`);
      items.push({ rule });
    }
    out.set(passive.id, items);
  }
  return out;
}

/** Field extensions, gauge cost and power multipliers reuse the engine's own mechanics. */
function ruleMechanic(family: string, rule: ResolvedSpecRule): TypedMechanic {
  const m = rule.kind === 'modifier' ? rule.modifier : undefined;
  if (m?.kind === 'field-extension') return { kind: 'field-duration-extension', field: m.id, seconds: m.seconds };
  if (m?.kind === 'attack-gauge-cost') return { kind: 'attack-move-gauge-cost-add', amount: m.slots, ...(m.moveIds ? { moveIds: m.moveIds } : {}) };
  if (m?.kind === 'move-power-multiplier') return { kind: 'move-power-multiplier', multiplier: m.multiplier, ...(m.moveIds ? { moveIds: m.moveIds } : {}) };
  return { kind: 'spec-rule', family, rule };
}

/** A compiled spec as engine mechanics, per passive. */
export function specTypedMechanics(spec: MechanicSpec): Map<number, TypedMechanic[]> {
  return new Map([...compileMechanicSpec(spec)].map(([passiveId, items]) => [passiveId, items.map((item): TypedMechanic => 'rule' in item
    ? ruleMechanic(spec.family, item.rule)
    : item.ignored.category === 'healing' ? { kind: 'ignored-healing', reason: item.ignored.reason }
    : { kind: 'ignored-passive', category: item.ignored.category, reason: item.ignored.reason })]));
}

const STAT_LABELS: Record<string, string> = { attack: 'Attack', specialAttack: 'Sp. Atk', defense: 'Defense',
  specialDefense: 'Sp. Def', speed: 'Speed', accuracy: 'accuracy', evasiveness: 'evasiveness', criticalRate: 'critical-hit rate' };

/** Short human label for a resolved effect, for simulator outcome choices. */
export function describeSpecEffect(effect: SpecEffect<number>): string {
  const who = (target: string) => target === 'self' ? 'user' : target === 'all-allies' ? 'all allies'
    : target === 'all-opponents' ? 'all opponents' : target === 'attack-targets' ? 'target' : target.replace('-', ' ');
  switch (effect.kind) {
    case 'raise-stat': return `${who(effect.target)} ${STAT_LABELS[effect.stat]} ${effect.ranks < 0 ? `−${-effect.ranks}` : `+${effect.ranks}`}`;
    case 'lower-opponent-stat': return `${who(effect.target)} ${STAT_LABELS[effect.stat]} −${effect.ranks}`;
    case 'lower-opponent-rebuff': return `${who(effect.target)} ${effect.type} rebuff −${effect.ranks}`;
    case 'inflict-opponent-condition': return `${who(effect.target)} ${effect.condition}`;
    case 'grant-next': return `${who(effect.target)} ${effect.next} Next +${effect.ranks}`;
    case 'grant-critical-next': return `${who(effect.target)} Critical Hit Next`;
    case 'grant-super-effective-next': return `${who(effect.target)} Supereffective Next`;
    case 'raise-type-rebuff': return `${who(effect.target)} ${effect.type} rebuff +${effect.ranks}`;
    case 'reduce-sync-countdown': return `sync countdown −${effect.ranks}`;
    case 'apply-field': return `${effect.variant === 'ex' ? 'EX ' : ''}${effect.id}`;
    case 'apply-opponent-break': return `${who(effect.target)} ${effect.category} Move Break`;
    case 'restore-mp': return `MP +${effect.amount} (${effect.move})`;
    case 'choose-one': return `one of: ${effect.options.map(describeSpecEffect).join(' / ')}`;
    case 'all-of': return effect.effects.map(describeSpecEffect).join(' + ');
    case 'double-next': return `${who(effect.target)} ${effect.next} Next doubled`;
    case 'raise-sync-buff': return `sync buff +${effect.ranks}`;
    case 'sync-terastallize': return `Sync Terastallize (${effect.type})`;
    case 'reduce-mp': return `move ${effect.moveId} MP −${effect.amount}`;
    case 'reduce-moves-mp': return `${effect.moves} moves MP −${effect.amount}`;
    case 'reset-lowered-stats': return 'lowered stats reset';
    case 'convert-stat-raises-to-next': return `${effect.stat} raises → ${effect.next} Next`;
    case 'regrant-consumed-next': return `user ${effect.next} Next +${effect.multiplier}× the ranks used`;
    case 'remove-fields': return `removes ${effect.fields.join(', ')}`;
    case 'double-lowered-stats': return `${who(effect.target)} lowered stats doubled`;
    case 'toggle-form': return `switches between ${effect.forms.join(' and ')}`;
    case 'change-form': return `becomes ${effect.form}`;
    case 'apply-opponent-field-effect': return `${effect.id} on the opponents' field`;
  }
}
