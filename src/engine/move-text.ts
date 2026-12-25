// Reads a move's description into typed effects, one whole sentence at a time. A sentence is only used when a pattern covers it
// completely, so a condition the patterns do not know ("… when the weather is sunny") is reported as unread instead of ignored.
import type { BattleEffect, EffectTarget, PlannerAction, TimedField } from '../domain/battle-state.js';
import type { RankStat } from '../domain/mechanics.js';
import { POKEMON_TYPES, STELLAR_TYPE_ID } from '../domain/pokemon-types.js';

/** What a move's text does to each opponent it hits. `chance` is the text's own percentage (100 = guaranteed). */
export type MoveEnemyEffect = { chance: number; firstUseOnly: boolean } & (
  | { kind: 'stat'; stat: RankStat; ranks: number }
  | { kind: 'rebuff'; typeId: number; ranks: number }
  | { kind: 'break'; category: 'physical' | 'special' }
  | { kind: 'condition'; condition: string });
type WithoutTiming<T> = T extends unknown ? Omit<T, 'firstUseOnly'> : never;

export interface MoveText {
  effects: BattleEffect[];
  firstUseEffects: BattleEffect[];
  enemy: MoveEnemyEffect[];
  variableGauge?: NonNullable<PlannerAction['variableGauge']>;
  /** Sentences about stats, Next effects, countdown or fields that no pattern covers. */
  unread: string[];
}

export interface MoveTextByForm extends MoveText {
  /** The move's effects while the user is in this form (all of them, not only the additional ones). */
  inForm?: MoveText & { form: string };
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const count = (value: string): number => Number(value) || NUMBER_WORDS[value.toLowerCase()] || 0;

const STATS: Record<string, RankStat> = { 'attack': 'attack', 'defense': 'defense', 'sp.atk': 'specialAttack', 'sp.def': 'specialDefense',
  'speed': 'speed', 'accuracy': 'accuracy', 'evasiveness': 'evasiveness', 'critical-hit rate': 'criticalRate' };
/** "Attack, Sp.Atk, and critical-hit rate" → stats, or null when one of the names is unknown. */
function statList(text: string): RankStat[] | null {
  const stats = text.split(/,\s*and\s+|,\s*|\s+and\s+/).map((name) => STATS[name.trim().toLowerCase().replace(/^(sp\.(?:atk|def))\.$/, '$1')]);
  return stats.every((stat) => stat !== undefined) ? stats as RankStat[] : null;
}
const NEXT: Record<string, 'physical' | 'special' | 'sync'> = { 'physical moves': 'physical', 'special moves': 'special', 'sync move': 'sync' };
function nextList(text: string): Array<'physical' | 'special' | 'sync'> | null {
  const nexts = text.split(/\s+and\s+/).map((name) => NEXT[name.replace(/ ↑ Next effect$/, '').toLowerCase()]);
  return nexts.every((next) => next !== undefined) ? nexts as Array<'physical' | 'special' | 'sync'> : null;
}
function typeIdOf(name: string): number | null {
  return name === 'Stellar' ? STELLAR_TYPE_ID : POKEMON_TYPES.find(([, type]) => type === name)?.[0] ?? null;
}
const CONDITIONS: Record<string, string> = { 'paralyzed': 'Paralyzed', 'burned': 'Burned', 'frozen': 'Frozen', 'poisoned': 'Poisoned',
  'badly poisoned': 'Badly Poisoned', 'confused': 'Confused', 'trapped': 'Trapped' };
const WEATHER: Record<string, string> = { sunny: 'sun', rainy: 'rain', sandstorm: 'sandstorm', hailstorm: 'hail' };

const field = (value: Omit<TimedField, 'remainingActions' | 'side'> & { side?: TimedField['side'] }): BattleEffect =>
  ({ kind: 'apply-field', field: { side: 'allies', remainingActions: null, ...value } });

const NUMBER = '(\\w+)';
const TARGETS = '(user|an ally|all allied sync pairs)';
/** Both word orders of "the user’s X", "an ally’s X" and "the X of all allied sync pairs / an ally". */
function possessive(sentence: string, verb: string, ending: string): { target: string; what: string; rest: string[] } | null {
  const before = sentence.match(new RegExp(`^${verb} (?:the (user)|(an ally))’s (.+?) ${ending}$`, 'i'));
  if (before) return { target: (before[1] ?? before[2])!, what: before[3]!, rest: before.slice(4) };
  const after = sentence.match(new RegExp(`^${verb} the (.+?) of ${TARGETS} ${ending}$`, 'i'));
  return after ? { target: after[2]!, what: after[1]!, rest: after.slice(3) } : null;
}

const RELEVANT = /stat rank|Next effect|sync move countdown|Circle|Terrain|Zone|weather|sandstorm|hailstorm|Damage Field|Type Rebuff|Move Break/i;
/** Accuracy, the move's own power (move-text-power.ts), and effects the simulation ignores: gauge, healing, guard and free-move effects. */
const ELSEWHERE = /^Never misses|this attack’s power|power of this attack|move gauge|preparation period|HP is restored|(?:Damage Guard|Free Move|Critical Hit|Sure Hit) Next|Gradual Healing/i;

function readSentences(text: string, allyTarget: EffectTarget): MoveText {
  const result: MoveText = { effects: [], firstUseEffects: [], enemy: [], unread: [] };
  let slots = 0;
  let conditional = false;
  const targetOf = (name: string): EffectTarget => /^user$/i.test(name) ? 'self' : /^an ally$/i.test(name) ? allyTarget : 'all-allies';
  const own = (sentence: string): BattleEffect[] | null => {
    let m = sentence.match(new RegExp(`^Reduces (?:the user’s sync move countdown|the sync move countdown of an ally|an ally’s sync move countdown) by ${NUMBER}\\.$`, 'i'));
    if (m) return [{ kind: 'reduce-sync-countdown', ranks: count(m[1]!) }];
    const raise = possessive(sentence, '(?:Raises|Raise)', `by ${NUMBER} (?:stat )?ranks?\\.`);
    if (raise) {
      const rebuffs = raise.what.split(/\s+and\s+/).map((name) => name.match(/^(\w+) Type Rebuff$/)?.[1]);
      if (rebuffs.every(Boolean)) {
        const types = rebuffs.map((name) => typeIdOf(name!));
        return types.every((type) => type !== null)
          ? types.map((typeId) => ({ kind: 'raise-type-rebuff', typeId: typeId!, ranks: count(raise.rest[0]!), target: targetOf(raise.target) })) : null;
      }
      const stats = statList(raise.what);
      return stats && stats.map((stat) => ({ kind: 'raise-stat', stat, ranks: count(raise.rest[0]!), target: targetOf(raise.target) }));
    }
    const lower = possessive(sentence, 'Lowers', `by ${NUMBER} stat ranks?\\.`);
    if (lower) {
      const stats = statList(lower.what);
      return stats && stats.map((stat) => ({ kind: 'raise-stat', stat, ranks: -count(lower.rest[0]!), target: targetOf(lower.target) }));
    }
    const next = possessive(sentence, 'Increases', `by ${NUMBER} ranks?\\.`);
    if (next) {
      const kinds = nextList(next.what);
      return kinds && kinds.map((kind) => ({ kind: 'grant-next', next: kind, ranks: count(next.rest[0]!), target: targetOf(next.target) }));
    }
    // "The more the user's Defense is raised, the more it …" (the text keeps how much to itself: scaledTimes in battle-state.ts).
    m = sentence.match(new RegExp(`^The more the user’s (.+?) is (raised|lowered), the more it (?:reduces its sync move countdown \\(can be reduced|increases its (.+?) ↑ Next effect \\(can be increased) by up to ${NUMBER} (?:ranks )?maximum\\)\\.$`, 'i'));
    if (m) {
      const [stat, ...others] = statList(m[1]!) ?? [], next = m[3] ? NEXT[m[3].toLowerCase()] : undefined;
      if (!stat || others.length || m[3] && !next) return null;
      return [{ kind: 'per-stat-rank', stat, direction: m[2]!.toLowerCase() as 'raised' | 'lowered', max: count(m[4]!),
        effect: next ? { kind: 'grant-next', next, ranks: 1, target: 'self' } : { kind: 'reduce-sync-countdown', ranks: 1 } }];
    }
    m = sentence.match(/^If the remaining MP for the user’s (.+?) is one or more when attacking with this move, reduces those MP by one and (turns .+)$/i);
    if (m) {
      const then = own(m[2]!.replace(/^t/, 'T'));
      return then && [{ kind: 'spend-mp', moveName: m[1]!, amount: 1, effects: then }];
    }
    m = sentence.match(/^Removes all of the user’s (?:(.+?) increases|(.+?) ↑ Next effect ranks)\.$/i);
    if (m) {
      const next = m[2] ? NEXT[m[2].toLowerCase()] : undefined;
      if (m[2]) return next ? [{ kind: 'remove-next', next }] : null;
      const stats = m[1] === 'stat' ? Object.values(STATS) : statList(m[1]!);
      return stats && [{ kind: 'remove-stat-raises', stats }];
    }
    m = sentence.match(new RegExp(`^Applies the Supereffective ↑ Next effect to (?:the )?${TARGETS}\\.$`, 'i'));
    if (m) return [{ kind: 'grant-super-effective-up-next', target: targetOf(m[1]!) }];
    m = sentence.match(new RegExp(`^Applies the Critical Hit Next effect to (?:the )?${TARGETS}\\.$`, 'i'));
    if (m) return [{ kind: 'grant-critical-next', target: targetOf(m[1]!) }];
    m = sentence.match(/^Applies (.+) to the allied field of play\.$/i);
    if (m) {
      const parts = m[1]!.split(/,\s*and\s+|,\s*|\s+and\s+/);
      if (parts.every((part) => /^\w+ Circle \(\w+\)$/.test(part))) return parts.map((id) => field({ kind: 'circle', id }));
      const effect = m[1]!.match(/^the ((?:Physical|Special) Damage Reduction|Move Gauge Acceleration) effect$/i);
      return effect ? [field({ kind: 'effect', id: effect[1]! })] : null;
    }
    m = sentence.match(/^Applies (\w+ Damage Field) to the opponents?’s? field of play\.$/i);
    if (m) return [field({ kind: 'damage-field', id: m[1]!, side: 'opponents', baseDurationSeconds: 50 })];
    m = sentence.match(/^Turns the field of play’s (terrain|zone) into (?:an? )?(EX )?(\w+ (?:Terrain|Zone))\.$/i);
    if (m) return [field({ kind: m[1]!.toLowerCase() as 'terrain' | 'zone', id: m[3]!, variant: m[2] ? 'ex' : 'normal', baseDurationSeconds: 50 })];
    m = sentence.match(/^(?:Makes the weather|Causes an?) (EX )?(sunny|rainy|sandstorm|hailstorm)\.$/i);
    if (m) return [field({ kind: 'weather', id: WEATHER[m[2]!.toLowerCase()]!, variant: m[1] ? 'ex' : 'normal', baseDurationSeconds: 50 })];
    return null;
  };
  const enemy = (sentence: string): Array<WithoutTiming<MoveEnemyEffect>> | null => {
    const roll = sentence.match(/^Has a chance \((\d+)%\) of (\w)(.+)$/i);
    const chance = roll ? Number(roll[1]) : 100;
    const body = roll ? (roll[2]!.toUpperCase() + roll[3]!).replace(/^Lowering/, 'Lowers').replace(/^Leaving/, 'Leaves').replace(/^Making/, 'Makes') : sentence;
    let m = body.match(new RegExp(`^Lowers (?:the target’s (.+?)|the (.+?) of (?:all opposing sync pairs|this attack’s target)) by ${NUMBER} (?:stat )?ranks?\\.$`, 'i'));
    if (m) {
      const what = (m[1] ?? m[2])!, ranks = count(m[3]!);
      const rebuff = what.match(/^(\w+) Type Rebuff$/);
      if (rebuff) { const typeId = typeIdOf(rebuff[1]!); return typeId === null ? null : [{ chance, kind: 'rebuff', typeId, ranks }]; }
      const stats = statList(what);
      return stats && stats.map((stat) => ({ chance, kind: 'stat', stat, ranks }));
    }
    if (/^(?:Puts|Putting) (?:the target|all opposing sync pairs) to sleep\.$/i.test(body)) return [{ chance, kind: 'condition', condition: 'Asleep' }];
    if (/^Makes the target flinch\.$/i.test(body)) return [{ chance, kind: 'condition', condition: 'Flinching' }];
    if (/^Applies the Restrain effect to the target\.$/i.test(body)) return [{ chance, kind: 'condition', condition: 'Restrained' }];
    const breaks = body.match(/^Applies the (Physical|Special) Move Break effect(?: and (Physical|Special) Move Break effect)? to (?:the target|all opposing sync pairs)\.$/i);
    if (breaks) return breaks.slice(1).filter(Boolean).map((name) => ({ chance, kind: 'break', category: name!.toLowerCase() as 'physical' | 'special' }));
    m = body.match(/^Leaves (?:the target|all opposing sync pairs) (.+)\.$/i);
    const conditions = m?.[1]!.split(/,\s*and\s+|,\s*|\s+and\s+/).map((name) => CONDITIONS[name.toLowerCase()]);
    return conditions?.every(Boolean) ? conditions.map((condition) => ({ chance, kind: 'condition', condition: condition! })) : null;
  };
  for (const original of text.split(/(?<=[.)])\s+(?=[A-Z(])/).map((part) => part.trim()).filter(Boolean)) {
    // "If …, grants all of the following effects: …" / "… one of the following at random: …": what follows is not unconditional.
    if (conditional) { if (RELEVANT.test(original) && !ELSEWHERE.test(original)) result.unread.push(original); continue; }
    const once = original.match(/^(.+?) the first time (?:this attack move is successful|this move is (?:used|successful)|the user’s sync move is used) each battle\.$/i);
    const sentence = once ? `${once[1]}.` : original;
    const mine = own(sentence);
    if (mine) { (once ? result.firstUseEffects : result.effects).push(...mine); continue; }
    const theirs = enemy(sentence);
    if (theirs) { result.enemy.push(...theirs.map((effect): MoveEnemyEffect => ({ ...effect, firstUseOnly: once !== null }))); continue; }
    const maximum = sentence.match(/^Uses a maximum of (\w+) slots of the user’s move gauge\.$/i);
    if (maximum) { slots = count(maximum[1]!); continue; }
    const scaled = slots ? sentence.match(new RegExp(`^The more amount used, the more it raises (?:the (user)’s (.+?)|the (.+?) of (all allied sync pairs)) \\(can be raised by (?:up|zero) to ${NUMBER} stat ranks maximum\\)\\.$`, 'i')) : null;
    const stats = scaled && statList((scaled[2] ?? scaled[3])!);
    if (scaled && stats) {
      result.variableGauge = { minimum: 0, maximum: slots, scaledEffects: stats.map((stat) => ({ kind: 'raise-stat', stat,
        ranksPerGauge: count(scaled[5]!) / slots, target: targetOf((scaled[1] ?? scaled[4])!) })) };
      continue;
    }
    // The explanations in brackets ("(A Bug Zone powers up Bug-type attacks.)", "Kanto Circle (Special) grants …") are not effects of their own.
    if (/^\(|grants all of the following effects|^(?:Powers up|Reduces) .*(?:allied sync pairs|by \d+%)|^The more .* theme/i.test(sentence)) continue;
    conditional = /following (?:additional )?effects?\b[^:]*:/i.test(sentence);
    if (RELEVANT.test(sentence) && !ELSEWHERE.test(sentence)) result.unread.push(original);
  }
  return result;
}

/** Text of a move without layout characters and without its activation conditions. */
function plain(description: string): string {
  return description.replace(/\s+/g, ' ').replace(/'/g, '’').replace(/Sp\. (?=Atk|Def)/g, 'Sp.')
    .replace(/Activation Condition: .+? Deactivation Condition: .+?\.(?= |$)/i, '').trim();
}

const cache = new Map<string, MoveTextByForm>();

export function readMoveText(description: string | null, allyTarget: EffectTarget = 'self'): MoveTextByForm {
  const key = JSON.stringify([description, allyTarget]);
  const known = cache.get(key);
  if (known) return known;
  const text = plain(description ?? '');
  const replaced = text.match(/^(.*?)\s*Replaces the effects of the user’s moves with the following when it is in (.+?)\. (.+)$/i);
  const added = replaced ? null : text.match(/^(.*?)\s*If the user is in (.+? Forme?), also grants all of the following effects: (.+)$/i);
  const split = replaced ?? added;
  const result: MoveTextByForm = !split ? readSentences(text, allyTarget) : { ...readSentences(split[1]!, allyTarget),
    inForm: { form: split[2]!, ...readSentences(added ? `${split[1]} ${split[3]}` : split[3]!, allyTarget) } };
  cache.set(key, result);
  return result;
}

/** The effects that apply to a user in `form` (an in-battle form's full name, e.g. "Terapagos Stellar Form"). */
export const textInForm = (text: MoveTextByForm, form: string | undefined): MoveText => text.inForm && form?.endsWith(text.inForm.form) ? text.inForm : text;
