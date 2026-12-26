export type CombatStat = 'hp' | 'attack' | 'defense' | 'specialAttack' | 'specialDefense' | 'speed';
export type DamageScope = 'move' | 'sync' | 'max' | 'all' | 'move-and-sync';
export type RankStat = Exclude<CombatStat, 'hp'> | 'accuracy' | 'evasiveness' | 'criticalRate';

export type MechanicCondition =
  | { kind: 'allied-circle-active' }
  | { kind: 'always' }
  | { kind: 'user-hp-below-full' }
  /** "In a pinch": the user's HP is at or below 25% (user-confirmed). */
  | { kind: 'user-hp-in-pinch' }
  /** "None of the target's stats are raised". */
  | { kind: 'target-no-raised-stats' }
  | { kind: 'critical-hit' }
  | { kind: 'weather'; weather: string }
  | { kind: 'terrain'; terrain: string }
  | { kind: 'zone'; zone: string }
  | { kind: 'target-status'; status: string }
  | { kind: 'target-status-any' }
  | { kind: 'target-rebuff-lowered' }
  | { kind: 'target-condition-any'; conditions: Array<'flinching' | 'confused' | 'trapped' | 'restrained'> }
  | { kind: 'stat-rank'; subject: 'user' | 'target'; stat: CombatStat; direction: 'raised' | 'lowered' }
  | { kind: 'stat-rank'; subject: 'user'; stat: 'evasiveness'; direction: 'raised' | 'lowered' }
  | { kind: 'team-theme-count'; theme: string; minimum: number }
  | { kind: 'super-effective' };

/**
 * What a passive does. `onlyMove`: it came from a sync-grid cell that adds the passive to one move ("Rock Slide: Propulsion 1"), so only
 * that move's use can bring it about (engine/bound-mechanics.ts).
 */
export type TypedMechanic = MechanicKind & { onlyMove?: number };

export type MechanicKind =
  | { kind: 'ignored-passive'; category: 'move-gauge' | 'status' | 'incoming-damage'; reason: string }
  | { kind: 'ignored-healing'; reason: string }
  | { kind: 'attack-success-free-move-next'; target: 'self'; condition: { kind: 'target-status'; status: 'paralyzed' }; moveId?: number }
  | { kind: 'first-move-next'; next: 'special'; ranks: 1; target: 'all-allies'; usesPerBattle: 1 }
  | { kind: 'entry-enduring'; target: 'all-allies'; usesPerBattle: 1 }
  | { kind: 'stat-lowering-immunity'; stat: RankStat; target: 'self' }
  | { kind: 'entry-type-move-multiplier'; typeId: number; multiplier: number }
  | { kind: 'team-scaled-incoming-damage-reduction'; scope: 'move-and-sync'; theme: string; base: number; perAdditionalPair: number; maximum: number }
  | { kind: 'ally-circle-next'; next: 'physical' | 'special'; ranks: number; target: 'self' | 'all-allies' }
  | { kind: 'first-status-opponent-effects'; usesPerBattle: 1; moveId?: number; field: { kind: 'zone'; id: string }; break: { category: 'physical' | 'special'; multiplier: number; opponentMoves: number } }
  | { kind: 'move-success-field'; field: { kind: 'zone' | 'circle'; id: string }; moveId?: number }
  | { kind: 'critical-immunity'; target: 'all-allies'; condition: { kind: 'allied-circle-active' } }
  | { kind: 'sync-mp-power'; moveName: string; amount: number; additive: number }
  | { kind: 'incoming-damage-reduction'; scope: 'move'; additive: number; condition: { kind: 'allied-circle-active' }; target: 'self' }
  | { kind: 'attack-success-target-stat'; stat: 'attack' | 'defense' | 'specialDefense'; ranks: number; condition: { kind: 'always' } | { kind: 'target-status'; status: 'paralyzed' }; moveId?: number }
  | { kind: 'first-status-move-countdown'; ranks: number; usesPerBattle: 1; moveId?: number }
  | { kind: 'first-mp-exhaustion'; amount: number; selector: { kind: 'tag'; tag: 'Berry' } | { kind: 'move-name'; name: string }; usesPerBattle: 1; moveId?: number }
  | { kind: 'max-move-field'; field: { kind: 'zone'; id: 'Dark Zone' } }
  | { kind: 'attack-move-gauge-cost-add'; amount: number; moveIds?: number[] }
  | { kind: 'move-power-multiplier'; multiplier: number; moveIds?: number[] }
  | { kind: 'first-sync-field'; field: { kind: 'zone'; id: 'Rock Zone' | 'Poison Zone' | 'Dragon Zone' } | { kind: 'effect'; id: 'Move Gauge Acceleration' }; usesPerBattle: 1 }
  | { kind: 'first-attack-target-rebuff'; target: 'attack-target'; type: 'target-weakness'; ranks: -1; usesPerBattle: 1 }
  | { kind: 'first-attack-target-rebuff'; target: 'attack-target'; type: 'fixed'; typeId: number; ranks: -1; usesPerBattle: 1 }
  | { kind: 'first-attack-field'; field: { kind: 'zone'; id: string; variant?: 'ex' } | { kind: 'circle'; id: 'Sinnoh Circle (Special)' }; usesPerBattle: 1 }
  | { kind: 'interference-cleanse'; trigger: 'interference-inflicted'; target: 'self'; scope: 'confused-flinching-trapped'; usesPerBattle: 1 }
  | { kind: 'flinch-immunity'; target: 'self' }
  | { kind: 'confusion-immunity'; target: 'self' }
  | { kind: 'status-immunity'; target: 'self'; scope: 'poison-and-bad-poison' }
  | { kind: 'status-cleanse'; trigger: 'status-inflicted'; target: 'self'; scope: 'all-status-conditions'; usesPerBattle: 1 }
  | { kind: 'mp-refresh'; trigger: 'move-success'; target: 'self'; chance: number; amount: 1; moveId?: number }
  | { kind: 'first-move-mp-restore'; amount: number; usesPerBattle: 1; moveId?: number }
  | { kind: 'move-gauge-refresh'; trigger: 'move-success'; target: 'self'; chance: number; amount: number; moveId?: number }
  | { kind: 'stat-add'; stat: CombatStat; value: number }
  | { kind: 'move-power-add'; moveId: number; value: number }
  | { kind: 'move-accuracy-add'; moveId: number; value: number }
  | { kind: 'learn-move'; moveId: number }
  | { kind: 'passive-reference'; passiveSkillId: number }
  | { kind: 'additional-move-effect'; moveId: number; passiveSkillId: number }
  | { kind: 'damage-boost'; scope: DamageScope; additive: number; condition: MechanicCondition; target?: 'self' | 'all-allies' }
  | { kind: 'total-stat-rank-scaled-damage-boost'; scope: 'move' | 'sync'; subject: 'target'; stats: RankStat[]; direction: 'lowered'; multipliers: number[] }
  | { kind: 'stat-rank-scaled-damage-boost'; scope: 'move' | 'sync' | 'all'; subject: 'user'; stat: 'attack' | 'specialAttack' | 'speed'; direction: 'raised' | 'lowered'; multipliers: number[] }
  /** `category`: only that category of attack ("physical attack moves": the regional Pride passives; "special": Spirit). */
  | { kind: 'team-scaled-damage-boost'; scope: DamageScope; category?: 'physical' | 'special'; theme: string; base: number; perAdditionalPair: number; maximum: number }
  | { kind: 'type-rebuff-change'; target: 'allies' | 'opponents'; type: string; ranks: number; trigger: 'entry' }
  | { kind: 'guaranteed-critical'; scope: 'move-and-sync' | 'sync' }
  | { kind: 'team-scaled-countdown-reduction'; trigger: 'entry'; theme: string; base: number; perAdditionalPair: number; maximum: number; stackingKey: string }
  | { kind: 'countdown-reduction'; trigger: 'entry' | 'first-sync'; ranks: number; sourceName: string }
  | { kind: 'entry-super-effective-next' }
  | { kind: 'entry-next'; next: 'physical' | 'special' | 'sync'; ranks: number }
  | { kind: 'entry-type-rebuff'; typeId: number; ranks: number }
  | { kind: 'entry-self-stat'; stat: 'criticalRate' | 'specialAttack'; ranks: number }
  | { kind: 'first-status-self-stat'; stat: 'specialAttack'; ranks: number; usesPerBattle: 1; moveId?: number }
  | { kind: 'entry-team-stat'; stat: 'attack' | 'specialAttack' | 'defense' | 'specialDefense' | 'speed' | 'criticalRate'; ranks: number }
  | { kind: 'entry-field'; field: { kind: 'weather' | 'terrain' | 'zone' | 'circle'; id: string; variant?: 'ex' } | { kind: 'effect'; id: 'Move Gauge Acceleration' | 'Physical Damage Reduction' | 'Special Damage Reduction' }; extensionSeconds: number }
  | { kind: 'move-success-team-stat'; stat: 'attack' | 'specialAttack' | 'speed' | 'criticalRate'; ranks: number }
  | { kind: 'move-success-self-stat'; stat: 'criticalRate'; ranks: number; moveId?: number }
  | { kind: 'field-triggered-next'; trigger?: 'ally-wtz'; field: string; next: 'physical' | 'special' | 'sync'; ranks: number; target: 'all-allies' }
  | { kind: 'field-duration-extension'; field: string; seconds: number }
  | { kind: 'ally-targeted-super-effective-next'; chance: number }
  | { kind: 'ally-attack-next'; physical: number; special: number; sync: number }
  | { kind: 'team-sync-follow-up'; consumeMoveName?: string; restoreMoveName?: string; countdown: number;
      field?: { kind: 'terrain' | 'circle'; id: string }; selfPhysicalNext: number; selfSpecialNext: number;
      selfSyncNext: number; teamPhysicalNext: number; teamSpecialNext: number; teamSyncNext: number }
  | { kind: 'circle-applies-damage-reduction'; circle: string; physical: boolean; special: boolean }
  /** A rule compiled from a mechanic spec (data/mechanics/specs); see docs/MECHANIC-SPEC.md. */
  | { kind: 'spec-rule'; family: string; rule: import('./mechanic-spec.js').ResolvedSpecRule;
      /** Part of a move's own text: passives that change move effects (multiplied or spread stat drops) reach it. */
      moveText?: true }
  /** Every in-battle form's mechanics for a pair with forms; the engine uses the pair's current form (engine/forms.ts). */
  | { kind: 'form-mechanics'; baseForm: string; forms: Array<{ name: string; kind: string; mechanics: TypedMechanic[] }> }
  | { kind: 'unsupported'; sourceId: string; reason: string };

export interface ResolvedPassiveText {
  id: number;
  name: string;
  description: string;
  childIds: number[];
}
