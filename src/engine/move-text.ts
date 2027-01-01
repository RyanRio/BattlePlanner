// Reads a move's description into typed effects, one whole sentence at a time. A sentence is only used when a pattern covers it
// completely, so a condition the patterns do not know ("… when the weather is sunny") is reported as unread instead of ignored.
import type { BattleEffect, EffectTarget, PlannerAction, TimedField } from '../domain/battle-state.js';
import type { OpponentStat, SpecEffect, SpecTarget, TriggerCondition } from '../domain/mechanic-spec.js';
import type { RankStat } from '../domain/mechanics.js';
import { POKEMON_TYPES, STELLAR_TYPE_ID } from '../domain/pokemon-types.js';

/** What a move's text does to each opponent it hits. `chance` is the text's own percentage (100 = guaranteed). */
export type MoveEnemyEffect = { chance: number; firstUseOnly: boolean;
  /** "all opposing sync pairs": also those a single-target attack doesn't hit (max moves). */
  allOpponents?: true;
  /** One of several is picked at random ("poisoned or paralyzed"); `chance` is then not one to raise. */
  pick?: string } & (
  | { kind: 'stat'; stat: RankStat; ranks: number }
  | { kind: 'rebuff'; typeId: number; ranks: number }
  | { kind: 'break'; category: 'physical' | 'special' }
  | { kind: 'condition'; condition: string });
/** A part of the text with a condition, a chance on the user's own side, or a random pick. decode-move-effects.ts turns it into a trigger. */
export interface MoveTextRule {
  sentence: string;
  when: TriggerCondition[];
  /** "If the remaining MP for the user's Sunny Day is one or more …, reduces those MP by one and …" */
  mp?: { move: string; count: number | 'left'; spend: number };
  /** "restores one MP of its Almighty Air Slash": one of the user's moves by name. Groups of moves are ordinary effects. */
  restore?: { move: string; amount: number };
  chance?: number;
  firstUseOnly?: true;
  /** Once for each hit: of a multistrike move, and on each opponent. */
  perHit?: true;
  effects: SpecEffect<number>[];
}
type WithoutTiming<T> = T extends unknown ? Omit<T, 'firstUseOnly'> : never;

export interface MoveText {
  effects: BattleEffect[];
  firstUseEffects: BattleEffect[];
  enemy: MoveEnemyEffect[];
  rules: MoveTextRule[];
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

const RELEVANT = /restores? \w+ MP|stat rank|Next effect|sync move countdown|Circle|Terrain|Zone|weather|sandstorm|hailstorm|Damage Field|Type Rebuff|Move Break/i;
/** Accuracy, the move's own power (move-text-power.ts), and effects the simulation ignores: gauge, healing, guard and free-move effects. */
const ELSEWHERE = /^Never misses|this attack’s power|power of this attack|move gauge|preparation period|HP is restored|(?:Damage Guard|Free Move|Critical Hit|Sure Hit) Next|Gradual Healing/i;

/** Effects on the user's own side that change no damage dealt, and a co-op rule. */
const OWN_SIDE_ONLY = /^Removes a damage field from the allied field of play|^Applies the \w+ Move Break effect(?: and \w+ Move Break effect)? to the user\.|co-op battle/i;

type Own = (sentence: string) => BattleEffect[] | null;
type Enemy = (sentence: string) => Array<WithoutTiming<MoveEnemyEffect>> | null;
const capital = (text: string) => text.replace(/^(?:In addition|Conversely), /i, '').replace(/^also /i, '').replace(/^./, (letter) => letter.toUpperCase());
const typeName = (typeId: number) => typeId === STELLAR_TYPE_ID ? 'Stellar' : POKEMON_TYPES.find(([id]) => id === typeId)![1];

/** The same effect in the triggers' terms; null for what a trigger can't do. */
function specEffect(effect: BattleEffect): SpecEffect<number> | null {
  const target = (value: EffectTarget): SpecTarget => typeof value === 'object' ? 'targeted-ally' : value;
  switch (effect.kind) {
    case 'raise-stat': return { kind: 'raise-stat', stat: effect.stat, ranks: effect.ranks, target: target(effect.target) };
    case 'grant-next': return { kind: 'grant-next', next: effect.next, ranks: effect.ranks, target: target(effect.target) };
    case 'grant-super-effective-up-next': return { kind: 'grant-super-effective-next', target: target(effect.target) };
    case 'grant-critical-next': return { kind: 'grant-critical-next', target: target(effect.target) };
    case 'reduce-sync-countdown': return { kind: 'reduce-sync-countdown', ranks: effect.ranks };
    case 'raise-type-rebuff': return { kind: 'raise-type-rebuff', type: typeName(effect.typeId), ranks: effect.ranks, target: target(effect.target) };
    case 'apply-field': {
      const { kind, id, variant } = effect.field;
      return kind === 'effect' ? null : { kind: 'apply-field', field: kind, id: kind === 'damage-field' ? id.replace(/ Damage Field$/, '') : id, ...(variant === 'ex' ? { variant } : {}) };
    }
    default: return null;
  }
}
function enemySpecEffect(effect: WithoutTiming<MoveEnemyEffect>): SpecEffect<number> | null {
  const target = 'attack-targets' as const;
  if (effect.kind === 'stat') return effect.stat === 'criticalRate' ? null : { kind: 'lower-opponent-stat', stat: effect.stat as OpponentStat, ranks: effect.ranks, target };
  if (effect.kind === 'rebuff') return { kind: 'lower-opponent-rebuff', type: typeName(effect.typeId), ranks: effect.ranks, target };
  if (effect.kind === 'break') return { kind: 'apply-opponent-break', category: effect.category, target };
  return { kind: 'inflict-opponent-condition', condition: effect.condition.toLowerCase() as Extract<SpecEffect, { kind: 'inflict-opponent-condition' }>['condition'], target };
}
/** "Restores one MP of the user’s buddy move / of the user’s moves that have the quick move effect tag / of its Almighty Air Slash." */
function mpRestored(sentence: string): { effect: SpecEffect<number> } | { named: NonNullable<MoveTextRule['restore']> } | null {
  const m = sentence.match(new RegExp(`^Restores ${NUMBER} MP of (?:the user’s|its) (.+)\\.$`, 'i'));
  const amount = m ? count(m[1]!) : 0;
  if (!amount) return null;
  if (/^buddy move$/i.test(m![2]!)) return { effect: { kind: 'restore-mp', move: 'buddy', amount } };
  if (/^moves that have the quick move effect tag$/i.test(m![2]!)) return { effect: { kind: 'restore-mp', move: 'quick-moves', amount } };
  if (/^moves$/i.test(m![2]!)) return { effect: { kind: 'restore-mp', move: 'all-moves', amount } };
  // Anything longer than a name ("… when the target does not have a sync buff") has a condition of its own.
  return /^moves? |\b(?:when|if|the first time)\b/i.test(m![2]!) ? null : { named: { move: m![2]!, amount } };
}
/** Effects without a chance, condition or random pick of their own. */
function specEffects(sentence: string, own: Own, enemy: Enemy): SpecEffect<number>[] | null {
  const consumed = sentence.match(/^Increases the user’s (Physical|Special) Moves ↑ Next effect by double the number of ranks consumed when using this move\.$/i);
  if (consumed) return [{ kind: 'regrant-consumed-next', next: consumed[1]!.toLowerCase() as 'physical' | 'special', multiplier: 2 }];
  if (/^Clears the entire terrain and zone effects\.$/i.test(sentence)) return [{ kind: 'remove-fields', fields: ['terrain', 'zone'] }];
  const restored = mpRestored(sentence);
  if (restored) return 'effect' in restored ? [restored.effect] : null;
  const mine = own(sentence);
  const theirs = mine ? null : enemy(sentence);
  if (theirs?.some((effect) => effect.chance !== 100)) return null;
  const effects = mine ? mine.map(specEffect) : theirs?.map(enemySpecEffect);
  return effects?.every((effect) => effect !== null) ? effects as SpecEffect<number>[] : null;
}

const STATUSES = ['asleep', 'burned', 'frozen', 'paralyzed', 'poisoned', 'badly poisoned'];
const TARGET_CONDITIONS = [...STATUSES, 'flinching', 'confused', 'trapped', 'restrained'];
/** "the weather is sunny", "it is paralyzed" (`it`: whom the sentence is about) … as conditions; null when the text is not known. */
function conditionOf(text: string, it: 'user' | 'target'): Pick<MoveTextRule, 'when' | 'mp' | 'perHit'> | null {
  const one = (when: TriggerCondition) => ({ when: [when] });
  let m = text.match(/^the weather is (EX )?(sunny|rainy)$/i);
  if (m) return one({ kind: 'field-active', field: 'weather', id: WEATHER[m[2]!.toLowerCase()]!, ...(m[1] ? { variant: 'ex' as const } : {}) });
  m = text.match(/^a (sandstorm|hailstorm)$/i);
  if (m) return one({ kind: 'field-active', field: 'weather', id: WEATHER[m[1]!.toLowerCase()]! });
  if (/^weather conditions are in effect$/i.test(text)) return one({ kind: 'field-active', field: 'weather', id: 'any' });
  m = text.match(/^the (terrain|zone) is (?:an? )?(\w+ (?:Terrain|Zone))$/i);
  if (m) return one({ kind: 'field-active', field: m[1]!.toLowerCase() as 'terrain' | 'zone', id: m[2]! });
  m = text.match(/^the ((?:Physical|Special) Damage Reduction) effect applies to the allied field of play$/i);
  if (m) return one({ kind: 'allied-field-effect', id: m[1]! });
  m = text.match(/^(?:the user’s|its) team (does not have|has) a sync buff$/i);
  if (m) return one({ kind: 'team-sync-buff', ...(m[1] === 'has' ? { min: 1 } : { max: 0 }) });
  m = text.match(/^(?:the user’s|its) remaining HP is at (?:(\d+)%|(half)) or more$/i);
  if (m) return one({ kind: 'user-hp', min: m[2] ? 50 : Number(m[1]) });
  m = text.match(/^(?:the user|(it)) is in (\w+ (?:Form|Forme|Mode))$/i);
  if (m && (!m[1] || it === 'user')) return one({ kind: 'user-form', form: m[2]! });
  m = text.match(/^the user’s sync move is (\w+) type$/i);
  if (m) return one({ kind: 'user-form', form: `Sync Move: ${m[1]}` });
  if (/^the user’s \S+ has Mega Evolved$/i.test(text)) return one({ kind: 'user-mega' });
  if (/^used by \w+$/i.test(text)) return one({ kind: 'user-mega', not: true });
  if (/^the user lands a critical hit$/i.test(text)) return one({ kind: 'critical-hit' });
  if (/^it knocks out a target with this move$/i.test(text)) return one({ kind: 'observed', what: 'knocks-out-opponent' });
  if (/^(?:the user|it) is affected by a status condition$/i.test(text) && it === 'user') return one({ kind: 'user-status', statuses: STATUSES });
  if (/^(?:the user|it) is asleep$/i.test(text) && it === 'user') return one({ kind: 'user-status', statuses: ['asleep'] });
  m = text.match(/^its (Physical|Special) Moves ↑ Next effect is increased$/i);
  if (m) return one({ kind: 'user-next-raised', next: m[1]!.toLowerCase() as 'physical' | 'special' });
  m = text.match(/^(?:the target is|(it) is|its attack hits a target that is) (.+)$/i);
  if (m && (!m[1] || it === 'target')) {
    const conditions = m[2]!.toLowerCase().split(' or ');
    return conditions.every((condition) => TARGET_CONDITIONS.includes(condition)) ? one({ kind: 'target-condition', conditions }) : null;
  }
  m = text.match(/^attacking (?:at least )?(\w+) times in a row$/i);
  if (m) return one({ kind: 'hits-in-a-row', min: count(m[1]!) });
  m = text.match(/^the remaining MP is (\w+) when this move is selected$/i);
  if (m) return one({ kind: 'used-move-mp', count: count(m[1]!) });
  m = text.match(/^the remaining MP for the user’s (.+) is (one or more|zero|\w+) when attacking with this move$/i);
  if (m) return { when: [], mp: { move: m[1]!, count: m[2] === 'one or more' ? 'left' : m[2] === 'zero' ? 0 : count(m[2]!), spend: 0 } };
  return null;
}

/** "[If …,] [reduces those MP by one and] grants all of the following effects [when …]:". undefined: not such a sentence. */
function groupHeader(original: string): { rule: MoveTextRule | null; left: number; options?: true } | undefined {
  const sentence = capital(original);
  if (/Circle \(\w+\) grants/i.test(sentence)) return undefined;
  if (/^Grants one of the following additional effects one time at random:$/i.test(sentence))
    return { left: Infinity, options: true, rule: { sentence: original, when: [], effects: [{ kind: 'choose-one', options: [], sameForAllTargets: false }] } };
  const m = sentence.match(/^(?:(?:If|When) (.+?), )?(?:reduces those MP by (\w+) and )?(?:also )?grants (?:all of the following|the following (\w+)) effects(?: (?:when|during) (.+?)| (the first time this attack move is successful each battle))?:$/i);
  if (!m) return undefined;
  const left = m[3] ? count(m[3]) : Infinity;
  const known = m[1] ? conditionOf(m[1], 'user') : m[4] ? conditionOf(m[4], 'user') : { when: [] };
  if (!known || !m[1] && !m[4] && !m[5] || m[2] && !known.mp) return { rule: null, left };
  return { left, rule: { sentence: original, ...known, ...(known.mp ? { mp: { ...known.mp, spend: m[2] ? count(m[2]) : 0 } } : {}),
    ...(m[5] ? { firstUseOnly: true } : {}), effects: [] } };
}

const RANDOM_LIST = /^(.*) at random( when .+?| the following number of times)?: (.+)\.$/i;
/** One random pick: "Raises one of the user’s following stats by two stat ranks at random: Defense, …", "… by one to four ranks at random." */
function randomPick(sentence: string, own: Own): SpecEffect<number>[] | null {
  const list = sentence.match(RANDOM_LIST);
  const pick = list?.[1]!.match(new RegExp(`^(Raises|Lowers) one of the (?:(?:user|(target))’s following stats|following stats of (all allied sync pairs)) by ${NUMBER} stat ranks?$`, 'i'));
  if (list && pick) {
    const stats = statList(list[3]!.replace(/,? or /, ', ')), ranks = count(pick[4]!);
    if (!stats || !ranks || /lowers/i.test(pick[1]!) !== !!pick[2]) return null;
    return [{ kind: 'choose-one', sameForAllTargets: false, options: stats.map((stat): SpecEffect<number> => pick[2]
      ? { kind: 'lower-opponent-stat', stat: stat as OpponentStat, ranks, target: 'attack-targets' }
      : { kind: 'raise-stat', stat, ranks, target: pick[3] ? 'all-allies' : 'self' }) }];
  }
  // Each stat or Next effect gets a pick of its own: whether they always share one is not stated.
  const range = sentence.match(new RegExp(`^(.+) by ${NUMBER} to ${NUMBER} ((?:stat )?ranks) at random\\.$`, 'i'));
  if (range) {
    const from = Math.max(1, count(range[2]!)), to = count(range[3]!);
    const effects = own(`${range[1]} by one ${range[4]}.`)?.map(specEffect);
    if (!to || !effects?.every((effect) => effect?.kind === 'raise-stat' || effect?.kind === 'grant-next')) return null;
    return effects.map((effect) => ({ kind: 'choose-one', sameForAllTargets: false,
      options: Array.from({ length: to - from + 1 }, (_, n) => ({ ...effect as Extract<SpecEffect<number>, { kind: 'grant-next' }>, ranks: from + n })) }));
  }
  const either = sentence.match(/^(Increases the )(Physical Moves ↑ Next effect) or (Special Moves ↑ Next effect)( of all allied sync pairs by .+)$/i);
  if (either) {
    const options = [either[2], either[3]].flatMap((name) => own(`${either[1]}${name}${either[4]}`)?.map(specEffect) ?? []);
    return options.length === 2 && options.every((option) => option !== null) ? [{ kind: 'choose-one', sameForAllTargets: false, options: options as SpecEffect<number>[] }] : null;
  }
  return null;
}

/** A sentence that holds only sometimes: "… when the weather is sunny", "Has a chance (20%) of raising …", "… at random: …". */
function conditionalRule(original: string, own: Own, enemy: Enemy, before: readonly BattleEffect[]): MoveTextRule | null {
  let sentence = capital(original);
  const rule = (effects: SpecEffect<number>[] | null, known: Partial<MoveTextRule> = {}): MoveTextRule | null =>
    effects && { sentence: original, when: [], ...known, effects };
  const always = specEffects(sentence, own, enemy);
  if (always) return rule(always);
  const roll = sentence.match(/^Has a chance \((\d+)%\) of (raising|increasing|reducing) (.+)$/i);
  if (roll) return rule(specEffects(`${{ raising: 'Raises', increasing: 'Increases', reducing: 'Reduces' }[roll[2]!.toLowerCase()]} ${roll[3]}`, own, enemy), { chance: Number(roll[1]) });
  const repeated = sentence.match(/^Grants the following effect (\w+) times: (.+)$/i);
  if (repeated) {
    const picks = randomPick(repeated[2]!, own);
    return rule(picks && picks.map((pick) => ({ ...pick, times: count(repeated[1]!) } as SpecEffect<number>)));
  }
  const random = randomPick(sentence, own);
  if (random && !/ at random when /i.test(sentence)) return rule(random);
  const hit = sentence.match(/^(.+) for each hit\.$/i);
  if (hit) return rule(specEffects(`${hit[1]}.`, own, enemy), { perHit: true });

  // The condition comes first ("If …, also raises …") or last ("… when …", also in front of a random pick's list).
  const first = sentence.match(/^(?:If|When) (.+?), (.+)$/i);
  const last = first ? null : sentence.match(/^(.+?),? (?:when|if|during) (.+?)(: .+)?\.$/i);
  if (!first && !last) return null;
  const conditionText = (first ? first[1] : last![2])!;
  sentence = capital(first ? first[2]! : `${last![1]}${last![3] ?? ''}.`);
  const known = conditionOf(conditionText, /\btarget’s|the target\b/i.test(sentence) ? 'target' : 'user');
  if (!known) return null;
  const spend = known.mp && sentence.match(/^Reduces those MP by (\w+) and (.+)$/i);
  if (spend) { known.mp = { ...known.mp!, spend: count(spend[1]!) }; sentence = capital(spend[2]!); }
  const chance = sentence.match(/^Has a chance \((\d+)%\) of (?:(lower)|rais)ing (.+)$/i);
  if (chance) return rule(specEffects(`${chance[2] ? 'Lowers' : 'Raises'} ${chance[3]}`, own, enemy), { ...known, chance: Number(chance[1]) });
  // "These stats are raised by two stat ranks instead": the condition adds what is missing to the effects read just before.
  const instead = sentence.match(new RegExp(`^These stats are raised by ${NUMBER} stat ranks instead\\.$`, 'i'));
  if (instead || / instead\.$/i.test(sentence)) {
    const raises = before.filter((effect): effect is Extract<BattleEffect, { kind: 'raise-stat' }> => effect.kind === 'raise-stat' && effect.ranks > 0);
    const wanted = instead ? raises.map((effect) => ({ ...effect, ranks: count(instead[1]!) }))
      : own(sentence.replace(/ instead\.$/i, '.').replace(/^Raises accuracy /i, 'Raises the accuracy '));
    const more = wanted?.map((effect) => {
      const base = effect.kind === 'raise-stat' ? raises.find((raise) => raise.stat === effect.stat && JSON.stringify(raise.target) === JSON.stringify(effect.target)) : undefined;
      return base && effect.kind === 'raise-stat' ? specEffect({ ...effect, ranks: effect.ranks - base.ranks }) : null;
    });
    return more?.length && more.every((effect) => effect !== null) ? rule(more as SpecEffect<number>[], known) : null;
  }
  const restored = mpRestored(sentence);
  if (restored && 'named' in restored) return rule([], { ...known, restore: restored.named });
  return rule(randomPick(sentence, own) ?? specEffects(sentence, own, enemy), known);
}

function readSentences(text: string, allyTarget: EffectTarget): MoveText {
  const result: MoveText = { effects: [], firstUseEffects: [], enemy: [], rules: [], unread: [] };
  let slots = 0;
  /** The list a "grants all of the following effects:" sentence opened; `rule` null when its condition is not known. */
  let group: { rule: MoveTextRule | null; left: number; options?: true } | null = null;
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
    m = sentence.match(new RegExp(`^The more the user’s (.+?) ↑ Next effect is increased, the more it reduces its sync move countdown \\(can be reduced by up to ${NUMBER} maximum\\)\\.$`, 'i'));
    if (m) {
      const next = NEXT[m[1]!.toLowerCase()];
      return next ? [{ kind: 'reduce-sync-countdown-per-next', next, max: count(m[2]!) }] : null;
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
    const all = /\ball opposing sync pairs\b/i.test(sentence);
    return enemyEffects(sentence)?.map((effect) => (all ? { ...effect, allOpponents: true as const } : effect)) ?? null;
  };
  const enemyEffects = (sentence: string): Array<WithoutTiming<MoveEnemyEffect>> | null => {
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
    if (/^Applies the Restrain effect to (?:the target|all opposing sync pairs)\.$/i.test(body)) return [{ chance, kind: 'condition', condition: 'Restrained' }];
    const breaks = body.match(/^Applies the (Physical|Special) Move Break effect(?: and (Physical|Special) Move Break effect)? to (?:the target|all opposing sync pairs)\.$/i);
    if (breaks) return breaks.slice(1).filter(Boolean).map((name) => ({ chance, kind: 'break', category: name!.toLowerCase() as 'physical' | 'special' }));
    m = body.match(/^Leaves (?:the target|all opposing sync pairs) (.+)\.$/i);
    const either = m?.[1]!.match(/^(\w+(?: \w+)?) or (\w+(?: \w+)?)$/i)?.slice(1).map((name) => CONDITIONS[name.toLowerCase()]);
    if (either?.every(Boolean)) return either.map((condition) => ({ chance: chance / 2, pick: either.join(' or '), kind: 'condition', condition: condition! }));
    const conditions = m?.[1]!.split(/,\s*and\s+|,\s*|\s+and\s+/).map((name) => CONDITIONS[name.toLowerCase()]);
    return conditions?.every(Boolean) ? conditions.map((condition) => ({ chance, kind: 'condition', condition: condition! })) : null;
  };
  const ruleOf = (sentence: string): MoveTextRule | null => conditionalRule(sentence, own, enemy, result.effects);
  // "… grants all of the following effects:" stands apart from the first effect of its list.
  const sentences = text.split(/(?<=[.)])\s+(?=[A-Z(])/).flatMap((part) => part.trim().split(/(?<=\bgrants (?:all of the following|the following \w+|one of the following additional) effects\b[^:]*:)\s+/i));
  for (const [index, original] of sentences.entries()) {
    if (!original) continue;
    const header = groupHeader(original);
    if (header !== undefined) {
      group = header;
      if (header.rule) result.rules.push(header.rule); else if (!header.options) result.unread.push(original);
      continue;
    }
    if (group && group.left <= 0) group = null;
    if (group) {
      if (/^\(|Circle \(\w+\) grants all of the following|^(?:Powers up|Reduces) .*(?:allied sync pairs|by \d+%)|^The more .* theme/i.test(original)) continue;
      group.left -= 1;
      const effects = group.rule ? specEffects(original, own, enemy) : null;
      if (effects && group.options) (group.rule!.effects[0] as Extract<SpecEffect<number>, { kind: 'choose-one' }>).options.push(
        effects.length === 1 ? effects[0]! : { kind: 'all-of', effects });
      else if (effects) group.rule!.effects.push(...effects);
      else if (RELEVANT.test(original) && !ELSEWHERE.test(original)) result.unread.push(original);
      continue;
    }
    const once = original.match(/^(.+?) the first time (?:this attack move is successful|this move is (?:used|successful)|the user’s sync move is used) each battle\.$/i);
    const sentence = once ? `${once[1]}.` : original;
    // Its maximum stands in a sentence of its own: "(The maximum reduction is nine.)".
    if (/^The more the user’s sync buff is raised, the more its sync move countdown is reduced\.$/i.test(sentence)) {
      const maximum = sentences[index + 1]?.match(new RegExp(`^\\(The maximum reduction is ${NUMBER}\\.\\)$`, 'i'));
      if (maximum) (once ? result.firstUseEffects : result.effects).push({ kind: 'reduce-sync-countdown-per-sync-buff', max: count(maximum[1]!) });
      else result.unread.push(original);
      continue;
    }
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
    const rule = ruleOf(original);
    if (rule) { result.rules.push(rule); continue; }
    const byField = original.match(new RegExp(`^Lowers one of the target’s stats \\((.+)\\) by one stat rank at random the following number of times: ${NUMBER} times regardless of the status of the allied field of play, ${NUMBER} additional times when the (.+?) effect applies to the allied field of play, ${NUMBER} additional times when the (.+?) effect applies to the allied field of play\\.$`, 'i'));
    if (byField) {
      const pick = randomPick(`Lowers one of the target’s following stats by one stat rank at random: ${byField[1]}.`, own)?.[0] as Extract<SpecEffect<number>, { kind: 'choose-one' }>;
      for (const [times, id] of [[byField[2]!], [byField[3]!, byField[4]!], [byField[5]!, byField[6]!]])
        result.rules.push({ sentence: original, when: id ? [{ kind: 'allied-field-effect', id }] : [], effects: [{ ...pick, times: count(times!) }] });
      continue;
    }
    // The explanations in brackets ("(A Bug Zone powers up Bug-type attacks.)", "Kanto Circle (Special) grants …") are not effects of their own.
    if (/^\(|grants all of the following effects|^(?:Powers up|Reduces) .*(?:allied sync pairs|by \d+%)|^The more .* theme/i.test(sentence)) continue;
    if (RELEVANT.test(sentence) && !ELSEWHERE.test(sentence) && !OWN_SIDE_ONLY.test(sentence)) result.unread.push(original);
  }
  result.rules = result.rules.filter((rule) => rule.effects.length > 0 || rule.restore);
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
