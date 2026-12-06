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

export type SpecStat = 'attack' | 'specialAttack' | 'defense' | 'specialDefense' | 'speed' | 'evasiveness' | 'criticalRate';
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
      buddyMove?: true; targets?: 'ally' | 'opponent'; requiresSuccess: boolean }
  | { kind: 'sync-used'; by: EventActor }
  | { kind: 'max-used'; by: EventActor }
  /** moveId: one trainer move, e.g. Booster Energy. */
  | { kind: 'trainer-move-used'; by: EventActor; moveId?: number }
  /** A field is applied by the actor: weather caused, zone/terrain set, circle applied, damage field applied. */
  | { kind: 'field-applied'; by: EventActor; field: FieldKind | 'damage-field'; id: string | 'any' };

export type FieldKind = 'weather' | 'terrain' | 'zone' | 'circle';
/** Conditions a trigger can check against battle state when its event fires. */
export type TriggerCondition =
  | { kind: 'field-active'; field: FieldKind; id: string | 'any' }
  /** A damage field of this type is on the opponents' field (type "Fire" for Fire Damage Field). */
  | { kind: 'opponent-damage-field'; type: string }
  /**
   * The action hit at least one target with any of these statuses/interference conditions ("burned", "trapped").
   * Opponent effects with target attack-targets then reach only those targets.
   */
  | { kind: 'target-condition'; conditions: string[] };

export type SpecEffect<A = Amount> =
  | { kind: 'raise-stat'; stat: SpecStat; ranks: A; target: SpecTarget }
  | { kind: 'grant-next'; next: 'physical' | 'special' | 'sync'; ranks: A; target: SpecTarget }
  | { kind: 'grant-super-effective-next'; target: SpecTarget }
  | { kind: 'reduce-sync-countdown'; ranks: A }
  | { kind: 'raise-type-rebuff'; type: string; ranks: A; target: SpecTarget }
  | { kind: 'apply-field'; field: FieldKind; id: string; variant?: 'ex' }
  | { kind: 'lower-opponent-rebuff'; type: string | 'target-weakness'; ranks: A; target: OpponentTarget }
  | { kind: 'lower-opponent-stat'; stat: OpponentStat; ranks: A; target: OpponentTarget }
  /** Physical/Special Move Break on opponents: their damage taken from that category ×1.5 for their next two moves. */
  | { kind: 'apply-opponent-break'; category: 'physical' | 'special'; target: OpponentTarget }
  /**
   * Restores MP to the owner's own moves (never above their maximum): `buddy` = its buddy move; `used-move` = the move
   * whose use fired the trigger (move-used by self only); `all-moves` = every move of its Pokémon ("restores MP for the
   * user"); `trainer-moves` = every move of its Trainer ("restores MP for the user's Trainer").
   */
  | { kind: 'restore-mp'; move: 'buddy' | 'used-move' | 'all-moves' | 'trainer-moves'; amount: A };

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
  | { kind: 'any-of'; conditions: ModifierCondition[] };

export type SpecModifier<A = Amount> =
  | { kind: 'damage-boost'; scope: DamageScope; amount: A; moveTypes?: string[] }
  | { kind: 'guaranteed-critical'; scope: 'move-and-sync' | 'sync' | 'move' }
  /**
   * "The more X is raised/lowered, the more it powers up": additive boost = ranks in the direction (0..6) × perRank.
   * subject attacker = the attacking ally's own stat; target = the attacked opponent's stat.
   */
  | { kind: 'rank-scaled-damage-boost'; scope: DamageScope; subject: 'attacker' | 'target'; stat: OpponentStat;
      direction: 'raised' | 'lowered'; perRank: A }
  /** Extends a field's duration by `seconds` when it is applied while the holder is on the field. */
  | { kind: 'field-extension'; field: FieldKind; id: string; seconds: A };

export type SpecRule<A = Amount> =
  | { kind: 'modifier'; holder: SpecHolder; while: ModifierCondition[]; modifier: SpecModifier<A> }
  | { kind: 'trigger'; on: BattleEventSpec; when: TriggerCondition[]; limit?: { perBattle: number }; effects: SpecEffect<A>[] };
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
const STATS = new Set(['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'evasiveness', 'criticalRate']);
const OPP_STATS = new Set(['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'accuracy', 'evasiveness']);
const TARGETS = new Set(['self', 'all-allies', 'acting-ally', 'targeted-ally']);
const ACTORS = new Set(['self', 'other-ally', 'any-ally']);
const FIELDS = new Set(['weather', 'terrain', 'zone', 'circle']);
const DAMAGE_FIELD = 'damage-field';
/** Attacker stat ranks the damage code reads. */
const ATTACKER_STATS = new Set(['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'evasiveness']);
const SCOPES = new Set(['move', 'sync', 'max', 'all', 'move-and-sync']);
const SOURCES = new Set(['text', 'rank-rule', 'pomatools', 'user-answer']);
const WEATHERS = new Set(['any', 'sun', 'rain', 'sandstorm', 'hail']);
const STATUSES = new Set(['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen']);
const INTERFERENCE = new Set(['flinching', 'confused', 'trapped']);

type Obj = Record<string, unknown>;
interface AmountRange { integer?: boolean; min?: number; max?: number }
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Throws with a path when the value is not exactly a known shape. */
class Checker {
  constructor(private readonly errors: string[]) {}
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
  type(v: unknown, path: string, extra: string[] = []): void {
    if (!(typeof v === 'string' && (TYPE_NAMES.has(v) || extra.includes(v)))) this.fail(path, `unknown type ${JSON.stringify(v)}`);
  }
}

function mentionsUser(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (v.kind === 'stat-rank' || v.kind === 'user-hp-below-full') return true;
  return v.kind === 'any-of' && Array.isArray(v.conditions) && v.conditions.some(mentionsUser);
}

function checkCondition(c: Checker, v: unknown, path: string): void {
  if (!isObj(v)) return c.fail(path, 'condition must be an object');
  switch (v.kind) {
    case 'always': case 'allied-circle-active': case 'user-hp-below-full': case 'critical-hit':
    case 'super-effective': case 'target-status-any': case 'target-rebuff-lowered':
      return c.keys(v, path, ['kind']);
    case 'weather': c.keys(v, path, ['kind', 'weather']); if (!WEATHERS.has(String(v.weather))) c.fail(path, 'unknown weather'); return;
    case 'terrain': c.keys(v, path, ['kind', 'terrain']); if (v.terrain !== 'any') c.type(v.terrain, path); return;
    case 'zone': c.keys(v, path, ['kind', 'zone']); if (v.zone !== 'any') c.type(v.zone, path); return;
    case 'target-status': c.keys(v, path, ['kind', 'status']); if (!STATUSES.has(String(v.status))) c.fail(path, 'unknown status'); return;
    case 'target-condition-any':
      c.keys(v, path, ['kind', 'conditions']);
      if (!Array.isArray(v.conditions) || !v.conditions.length || v.conditions.some((x) => !INTERFERENCE.has(String(x)))) c.fail(path, 'conditions must be flinching/confused/trapped');
      return;
    case 'target-stat-lowered': c.keys(v, path, ['kind', 'stat']); if (!OPP_STATS.has(String(v.stat))) c.fail(path, 'unknown stat'); return;
    case 'attacker-stat-rank':
      c.keys(v, path, ['kind', 'stat', 'direction']);
      if (!ATTACKER_STATS.has(String(v.stat))) c.fail(path, 'stat must be attack/specialAttack/defense/specialDefense/speed/evasiveness');
      if (v.direction !== 'raised' && v.direction !== 'lowered') c.fail(path, 'direction must be raised/lowered');
      return;
    case 'allied-circle':
      c.keys(v, path, ['kind', 'circle']);
      if (typeof v.circle !== 'string' || !/^[A-Z][a-z]+ Circle \([A-Za-z]+\)$/.test(v.circle)) c.fail(path, 'circle must be a name like "Johto Circle (Defensive)"');
      return;
    case 'opponent-damage-field': c.keys(v, path, ['kind', 'type']); c.type(v.type, path); return;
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
    c.keys(v, path, ['kind', 'by']); if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally'); return;
  }
  if (v.kind === 'trainer-move-used') {
    c.keys(v, path, ['kind', 'by', 'moveId']); if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    if (v.moveId !== undefined && !(Number.isInteger(v.moveId) && (v.moveId as number) > 0)) c.fail(path, 'moveId must be a positive integer');
    return;
  }
  if (v.kind === 'field-applied') {
    c.keys(v, path, ['kind', 'by', 'field', 'id']);
    if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    if (!FIELDS.has(String(v.field)) && v.field !== DAMAGE_FIELD) c.fail(path, 'unknown field kind');
    if (typeof v.id !== 'string' || !v.id) c.fail(path, 'id required ("any" for any)');
    return;
  }
  if (v.kind === 'move-used') {
    c.keys(v, path, ['kind', 'by', 'category', 'moveId', 'buddyMove', 'targets', 'requiresSuccess']);
    if (v.buddyMove !== undefined && v.buddyMove !== true) c.fail(path, 'buddyMove must be true when present');
    if (v.targets !== undefined && v.targets !== 'ally' && v.targets !== 'opponent') c.fail(path, 'targets must be ally/opponent');
    if (!ACTORS.has(String(v.by))) c.fail(path, 'by must be self/other-ally/any-ally');
    if (v.category !== undefined && !['physical', 'special', 'attack', 'status'].includes(String(v.category))) c.fail(path, 'unknown category');
    if (v.moveId !== undefined && !(Number.isInteger(v.moveId) && (v.moveId as number) > 0)) c.fail(path, 'moveId must be a positive integer');
    if (typeof v.requiresSuccess !== 'boolean') c.fail(path, 'requiresSuccess must be true/false');
    return;
  }
  c.fail(path, `unknown event kind ${JSON.stringify(v.kind)}`);
}

function checkEffect(c: Checker, v: unknown, path: string, event: Obj | undefined): void {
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
    case 'grant-super-effective-next': c.keys(v, path, ['kind', 'target']); target(); break;
    case 'reduce-sync-countdown': c.keys(v, path, ['kind', 'ranks']); c.amount(v.ranks, `${path}.ranks`, { integer: true, min: 1, max: 10 }); break;
    case 'raise-type-rebuff':
      c.keys(v, path, ['kind', 'type', 'ranks', 'target']); target(); c.type(v.type, path);
      c.amount(v.ranks, `${path}.ranks`, { integer: true, min: -3, max: 3 }); break;
    case 'apply-field':
      c.keys(v, path, ['kind', 'field', 'id', 'variant']);
      if (!FIELDS.has(String(v.field))) c.fail(path, 'unknown field kind');
      if (typeof v.id !== 'string' || !v.id) c.fail(path, 'field id required');
      if (v.variant !== undefined && v.variant !== 'ex') c.fail(path, 'variant must be ex when present'); break;
    case 'lower-opponent-rebuff': case 'lower-opponent-stat':
      c.keys(v, path, ['kind', v.kind === 'lower-opponent-rebuff' ? 'type' : 'stat', 'ranks', 'target']);
      target(new Set(['attack-targets', 'all-opponents']));
      if (v.kind === 'lower-opponent-rebuff') c.type(v.type, path, ['target-weakness']);
      else if (!OPP_STATS.has(String(v.stat))) c.fail(path, 'unknown stat');
      c.amount(v.ranks, `${path}.ranks`, { integer: true, min: 1, max: v.kind === 'lower-opponent-rebuff' ? 3 : 6 });
      // On entry nothing has been hit yet: entry effects reach every supplied opponent.
      if (event?.kind === 'entry' && v.target !== 'all-opponents') c.fail(path, 'opponent effects on entry need target all-opponents');
      break;
    case 'apply-opponent-break':
      c.keys(v, path, ['kind', 'category', 'target']); target(new Set(['attack-targets', 'all-opponents']));
      if (v.category !== 'physical' && v.category !== 'special') c.fail(path, 'category must be physical/special');
      if (event?.kind === 'entry' && v.target !== 'all-opponents') c.fail(path, 'opponent effects on entry need target all-opponents');
      break;
    case 'restore-mp':
      c.keys(v, path, ['kind', 'move', 'amount']);
      if (!['buddy', 'used-move', 'all-moves', 'trainer-moves'].includes(String(v.move))) c.fail(path, 'move must be buddy/used-move/all-moves/trainer-moves');
      if (v.move === 'used-move' && !(event?.kind === 'move-used' && event.by === 'self'))
        c.fail(path, 'used-move needs a move-used event by self');
      c.amount(v.amount, `${path}.amount`, { integer: true, min: 1, max: 10 }); break;
    default: c.fail(path, `unknown effect kind ${JSON.stringify(v.kind)}`);
  }
  if (isObj(v) && v.target === 'acting-ally' && event?.kind === 'entry') c.fail(path, 'acting-ally needs an action event');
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
      c.fail(`${path}.while`, 'all-allies modifiers cannot use user conditions (stat-rank, user-hp-below-full); use attacker-stat-rank for the attacking ally');
    const m = v.modifier;
    if (!isObj(m)) return c.fail(`${path}.modifier`, 'required');
    if (m.kind === 'damage-boost') {
      c.keys(m, `${path}.modifier`, ['kind', 'scope', 'amount', 'moveTypes']);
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
      if (!FIELDS.has(String(m.field))) c.fail(`${path}.modifier`, 'unknown field kind');
      if (typeof m.id !== 'string' || !m.id || m.id === 'any') c.fail(`${path}.modifier`, 'a specific field id is required');
      c.amount(m.seconds, `${path}.modifier.seconds`, { integer: true, min: 1, max: 120 });
      if (Array.isArray(v.while) && v.while.length) c.fail(`${path}.while`, 'field-extension takes no conditions');
    } else if (m.kind === 'guaranteed-critical') {
      c.keys(m, `${path}.modifier`, ['kind', 'scope']);
      if (!['move-and-sync', 'sync', 'move'].includes(String(m.scope))) c.fail(`${path}.modifier`, 'unknown scope');
    } else c.fail(`${path}.modifier`, `unknown modifier kind ${JSON.stringify(m.kind)}`);
    return;
  }
  if (v.kind === 'trigger') {
    c.keys(v, path, ['kind', 'on', 'when', 'limit', 'effects']);
    checkEvent(c, v.on, `${path}.on`);
    if (!Array.isArray(v.when)) c.fail(path, 'when must be an array (empty = always)');
    else v.when.forEach((x, i) => {
      const p = `${path}.when[${i}]`;
      if (!isObj(x)) return c.fail(p, 'trigger condition must be an object');
      if (x.kind === 'opponent-damage-field') { c.keys(x, p, ['kind', 'type']); return c.type(x.type, p); }
      if (x.kind === 'target-condition') {
        c.keys(x, p, ['kind', 'conditions']);
        if (!isObj(v.on) || v.on.kind !== 'move-used') c.fail(p, 'target-condition needs a move-used event');
        if (!Array.isArray(x.conditions) || !x.conditions.length
          || x.conditions.some((k) => !STATUSES.has(String(k)) && !INTERFERENCE.has(String(k))))
          c.fail(p, 'conditions must be statuses (burned, poisoned, …) or flinching/confused/trapped');
        return;
      }
      if (x.kind !== 'field-active') return c.fail(p, 'trigger conditions are field-active, opponent-damage-field or target-condition');
      c.keys(x, p, ['kind', 'field', 'id']);
      if (!FIELDS.has(String(x.field))) c.fail(p, 'unknown field kind');
      if (typeof x.id !== 'string' || !x.id) c.fail(p, 'id required ("any" for any)');
    });
    if (v.limit !== undefined) {
      if (!isObj(v.limit) || !Number.isInteger(v.limit.perBattle) || (v.limit.perBattle as number) < 1) c.fail(`${path}.limit`, 'perBattle must be a positive integer');
      else c.keys(v.limit, `${path}.limit`, ['perBattle']);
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
      : m.kind === 'field-extension' ? { ...m, seconds: f(m.seconds) } : m };
  }
  return { ...rule, effects: rule.effects.map((e) => ('ranks' in e ? { ...e, ranks: f(e.ranks as A) }
    : 'amount' in e ? { ...e, amount: f(e.amount as A) } : e) as SpecEffect<B>) };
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

/** A compiled spec as engine mechanics, per passive. Field extensions reuse the engine's field-duration-extension. */
export function specTypedMechanics(spec: MechanicSpec): Map<number, TypedMechanic[]> {
  return new Map([...compileMechanicSpec(spec)].map(([passiveId, items]) => [passiveId, items.map((item): TypedMechanic => 'rule' in item
    ? item.rule.kind === 'modifier' && item.rule.modifier.kind === 'field-extension'
      ? { kind: 'field-duration-extension', field: item.rule.modifier.id, seconds: item.rule.modifier.seconds }
      : { kind: 'spec-rule', family: spec.family, rule: item.rule }
    : item.ignored.category === 'healing' ? { kind: 'ignored-healing', reason: item.ignored.reason }
    : { kind: 'ignored-passive', category: item.ignored.category, reason: item.ignored.reason })]));
}
