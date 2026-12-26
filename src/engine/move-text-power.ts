import type { EnemyState, AttackState } from '../domain/scenario.js';
import type { StructuredMove, StructuredPair } from '../domain/structured-pair.js';

/**
 * Attacks whose own text changes their power ("The more the user's Speed is raised, the greater the power of this
 * attack"). The result is one multiplier on the move's power. Text that is not understood, or that depends on something the
 * scenario does not record, is reported as unsupported and changes nothing.
 *
 * Text that gives no number uses the size PoMaTools showed for it (recorded 2026-12-23, see docs/POMATOOLS_COMPARISON.md).
 */
export interface MoveTextPower {
  multiplier: number;
  /** What applied, for the trace. */
  applied: string[];
  /** Why the power may be wrong. */
  unsupported: string[];
}

export interface MoveTextPowerInput {
  move: StructuredMove;
  isSync: boolean;
  pair: StructuredPair;
  state: AttackState;
  enemy: EnemyState;
  /** The target's Type Rebuff ranks after entry passives. */
  rebuffRanks: Partial<Record<number, number>>;
  superEffective: boolean;
  /** Extra hits' power is handled as Multistrike (Triple Axel), not here. */
  escalatingMultistrike: boolean;
}

const CHANGES_POWER = /the (?:greater|lower) the power of this attack|this (?:attack|move)'s power (?:increases|is doubled|becomes double|is multiplied)|(?:doubles|increases) this attack's power|double the power of this attack/i;

type Stat = 'attack' | 'defense' | 'specialAttack' | 'specialDefense' | 'speed' | 'accuracy' | 'evasiveness' | 'criticalRate';
const STATS: Record<string, Stat> = { Attack: 'attack', Defense: 'defense', 'Sp Atk': 'specialAttack', 'Sp Def': 'specialDefense',
  Speed: 'speed', accuracy: 'accuracy', evasiveness: 'evasiveness' };
const ALL_STATS: Stat[] = ['attack', 'defense', 'specialAttack', 'specialDefense', 'speed', 'accuracy', 'evasiveness', 'criticalRate'];
const STATUS_CONDITIONS = ['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen'];
const WEATHER_TEXT: Record<string, AttackState['weather']> = { 'the weather is sunny': 'sun', 'the weather is rainy': 'rain',
  'a sandstorm': 'sandstorm', 'a hailstorm': 'hail' };
const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock',
  'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
const TERRAINS: Record<string, number> = { 'Electric Terrain': 4, 'Grassy Terrain': 5, 'Psychic Terrain': 11 };
/** "In a pinch" is HP at or below 25% (user-confirmed). */
const PINCH_HP_PERCENT = 25;

/** Added power % at 1-6 ranks of one stat, for every sync move that scales with one. */
const ONE_STAT_SYNC = [17, 33, 50, 67, 84, 100];
/** Sync moves that scale with all stats: a fifteenth of the power per rank, up to 18 ranks. */
const allStatsSync = (ranks: number) => Math.round(Math.min(18, ranks) * 20 / 3);

const perRank = (percent: number, maximumRanks = Infinity) => (ranks: number) => Math.min(ranks, maximumRanks) * percent;
/** Added power % by rank for ordinary and buddy moves; their text gives no number, and it differs by move. */
const MOVE_SCALING: Record<number, (ranks: number) => number> = {
  500: perRank(100, 11), // Stored Power
  643: perRank(100, 11), // Power Trip
  4062: perRank(20), // Amber Tera Blast: as Dendra's buddy move 6245
  6024: perRank(50),
  6030: perRank(5),
  6045: perRank(30),
  6054: perRank(10),
  6062: perRank(5),
  6074: perRank(5),
  6078: perRank(20),
  6082: perRank(10),
  6083: perRank(10),
  6095: perRank(25),
  6096: (ranks) => ONE_STAT_SYNC[Math.min(6, ranks) - 1]!,
  6111: perRank(10),
  6143: perRank(100),
  6173: (ranks) => Math.floor((ranks - 1) / 2) * 100, // +100% at 3-4 ranks, +200% at 5-6
  6188: perRank(10, 30),
  6201: perRank(10, 10),
  6202: perRank(10, 10),
  6208: perRank(10),
  6227: perRank(10, 10),
  6229: perRank(10, 10),
  6245: perRank(20),
  6248: perRank(10, 10),
  6249: perRank(10, 10),
};
/** "This attack's power increases when …" on moves that give no number. */
const MOVE_CONDITION_PERCENT: Record<number, number> = { 6247: 25 };
const MP_SPENT_PERCENT: Record<number, number> = { 6120: 5 };
const GAUGE_SPENT_PERCENT: Record<number, number> = { 6001: 25, 6121: 25 };
const FAINTED_ALLY_PERCENT: Record<number, number> = { 6210: 50 };

const wholeRank = (value: number | undefined) => value !== undefined && Number.isFinite(value) ? Math.trunc(value) : 0;
const sentencesOf = (description: string) => description.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').replace(/Sp\. (Atk|Def)/g, 'Sp $1')
  .match(/[^.]+\./g)?.map((sentence) => sentence.replace(/^[\s)]*\(?/, '').trim()) ?? [];

/** true / false, or a string naming what the scenario does not say. */
type Answer = boolean | string;

export function resolveMoveTextPower(input: MoveTextPowerInput): MoveTextPower {
  const { move, isSync, pair, state, enemy } = input;
  const applied: string[] = [];
  const unsupported: string[] = [];
  let percent = 100;
  const add = (value: number, label: string) => { if (value) { percent += value; applied.push(`${label} +${value}%`); } };

  const userRank = (stat: Stat) => wholeRank({ attack: state.attackRank, defense: state.defenseRank, specialAttack: state.specialAttackRank,
    specialDefense: state.specialDefenseRank, speed: state.speedRank, accuracy: state.accuracyRank, evasiveness: state.evasivenessRank,
    criticalRate: state.criticalRateRank }[stat]);
  const targetRank = (stat: Stat) => wholeRank({ attack: enemy.attackRank, defense: enemy.defenseRank, specialAttack: enemy.specialAttackRank,
    specialDefense: enemy.specialDefenseRank, speed: enemy.speedRank, accuracy: enemy.accuracyRank, evasiveness: enemy.evasivenessRank,
    criticalRate: enemy.criticalRateRank }[stat]);
  const targetConditions = new Set((enemy.conditions ?? []).map((condition) => condition.trim().toLowerCase()));
  const userConditions = new Set((state.userStatusConditions ?? []).map((condition) => condition.trim().toLowerCase()));

  /** "burned", "poisoned or badly poisoned", "affected by a status condition, flinching, confused, or trapped". */
  const hasAny = (list: string, conditions: ReadonlySet<string>): Answer => {
    const names = list.replace(/^affected by /, '').split(/, or |, | or /);
    const wanted = names.flatMap((name) => name === 'a status condition' ? STATUS_CONDITIONS : [name]);
    const known = [...STATUS_CONDITIONS, 'flinching', 'confused', 'trapped', 'restrained'];
    const unknown = wanted.find((name) => !known.includes(name));
    return unknown ? `"${unknown}" is not understood` : wanted.some((name) => conditions.has(name));
  };
  const fieldless = state.weather === 'none' && state.terrainTypeId === null && state.zoneTypeId === null;

  const conditionHolds = (text: string): Answer => {
    let match: RegExpMatchArray | null;
    if ((match = text.match(/^(?:the target is|targets that are) (affected by the (Physical|Special) Move Break effect)$/)))
      return (state.targetMoveBreaks?.[match[2]!.toLowerCase() as 'physical' | 'special'] ?? 1) > 1;
    if ((match = text.match(/^(?:the target is|targets that are) (.+)$/))) return hasAny(match[1]!, targetConditions);
    if (text === 'the user is in a pinch') return (state.currentHPPercent ?? 100) <= PINCH_HP_PERCENT;
    if ((match = text.match(/^the user is (.+)$/))) return hasAny(match[1]!, userConditions);
    if (text === "none of the target's stats are raised") return ALL_STATS.every((stat) => targetRank(stat) <= 0);
    if ((match = text.match(/^the target's (.+) is raised$/)) && STATS[match[1]!]) return targetRank(STATS[match[1]!]!) > 0;
    if (text === "the target's Type Rebuff is lowered") return Object.values(input.rebuffRanks).some((rank) => wholeRank(rank) < 0);
    if (text === 'the target has a sync buff')
      return enemy.syncBuffRanks === undefined ? "the target's sync buffs are not recorded" : enemy.syncBuffRanks > 0;
    if (text === "the target's remaining HP is at half or below")
      return enemy.currentHPPercent === undefined ? "the target's remaining HP is not recorded" : enemy.currentHPPercent <= 50;
    if (text === "the user's team does not have a sync buff") return state.syncBuffRanks <= 0;
    if (text === 'it is super effective') return input.superEffective;
    if (WEATHER_TEXT[text]) return state.weather === WEATHER_TEXT[text];
    if (text === 'weather conditions are in effect') return state.weather !== 'none';
    if (text === 'a terrain is in effect' || text === 'a terrain applies to the field of play') return state.terrainTypeId !== null;
    if (text === 'weather conditions, a terrain, or a zone are in effect') return !fieldless;
    if ((match = text.match(/^the terrain is (.+)$/)) && TERRAINS[match[1]!]) return state.terrainTypeId === TERRAINS[match[1]!];
    if ((match = text.match(/^the zone is an? (\w+) Zone$/)) && TYPES.includes(match[1]!)) return state.zoneTypeId === TYPES.indexOf(match[1]!) + 1;
    if (text === 'a circle applies to the allied field of play') return state.alliedCircleActive === true;
    if ((match = text.match(/^the (\w+ Damage Field) applies to the opponent's field of play$/))) return (state.opponentDamageFields ?? []).includes(match[1]!);
    if (text === "there are no field effects on the opponents' field of play and also no effects on the entire field of play, including weather, terrain, or zone effects")
      return fieldless && !state.opponentDamageFields?.length && !state.opponentFieldEffects?.length
        && !enemy.damageReductions?.some((reduction) => reduction.source === 'field');
    return `"${text}" is not understood`;
  };

  /** "the user's Speed is raised": ranks in the named direction, or what is missing. */
  const scaleOf = (text: string): { ranks: number; label: string; everyStat?: boolean } | null => {
    const buff = text.match(/^the user's (Physical Moves|Special Moves|Sync Move) ↑ Next effect is increased$/);
    if (buff) return { label: `${buff[1]} ↑ Next`, ranks: { 'Physical Moves': state.physicalMovesUpNext, 'Special Moves': state.specialMovesUpNext,
      'Sync Move': state.syncMoveUpNext }[buff[1]!]! };
    if (text === "the user's sync buff is raised") return { label: 'Sync buffs', ranks: state.syncBuffRanks };
    const stats = text.replace(/^the (?:currently targeted )?opponent's /, "the target's ").match(/^the (user|target)'s (.+) (?:is|are) (raised|lowered)$/);
    if (!stats) return null;
    const named = stats[2] === 'stats' ? ALL_STATS : stats[2]!.split(/ and | or /).map((name) => STATS[name]);
    if (named.some((stat) => stat === undefined)) return null;
    const sign = stats[3] === 'raised' ? 1 : -1;
    const ranks = (named as Stat[]).reduce((sum, stat) => sum + Math.max(0, sign * (stats[1] === 'user' ? userRank(stat) : targetRank(stat))), 0);
    return { label: `${stats[1] === 'user' ? 'User' : 'Target'} ${stats[2]} ${stats[3]} (${ranks})`, ranks, ...(stats[2] === 'stats' ? { everyStat: true } : {}) };
  };

  const text = sentencesOf(move.description ?? '');
  for (const sentence of text) {
    if (!CHANGES_POWER.test(sentence)) continue;
    let match: RegExpMatchArray | null;
    if (input.escalatingMultistrike && /^This attack's power increases for each hit\.$/.test(sentence)) continue;
    // Lush Ivy Cudgel: the caller passes this one as state.movePowerMultiplier.
    if (move.id === 6183) continue;
    // The two sentences before it already add 50% each.
    if (/^This attack's power is doubled if both the Physical Damage Reduction effect and Special Damage Reduction effect apply/.test(sentence)) continue;
    if ((match = sentence.match(/^This attack's power increases (\d+)% when the (Physical|Special) Damage Reduction effect applies to the allied field of play\.$/))) {
      if (match[2] === 'Physical' ? state.physicalDamageReduction : state.specialDamageReduction) add(Number(match[1]), `Allied ${match[2]} Damage Reduction`);
      continue;
    }
    if ((match = sentence.match(/^If the remaining MP for the user's (.+) is (three|two|one) when attacking/))) {
      const percentages = [...text.join(' ').matchAll(/This attack powers up by (\d+)%/g)].map((found) => Number(found[1]));
      const remaining = state.moveUsesByName?.[match[1]!];
      if (percentages.length !== 3) unsupported.push(`"${sentence}" is not understood`);
      else if (remaining === undefined) unsupported.push(`the remaining MP of ${match[1]} is not recorded`);
      else if (remaining === { three: 3, two: 2, one: 1 }[match[2]!]) add(percentages[3 - remaining]!, `${match[1]} MP (${remaining})`);
      continue;
    }
    if ((match = sentence.match(/^The more (.+), the greater the power of this attack\.$/))) {
      const amount = match[1]!;
      if (amount === 'MP reduced' && MP_SPENT_PERCENT[move.id]) {
        const remaining = state.moveUsesByName?.[move.name];
        if (remaining === undefined) unsupported.push(`the remaining MP of ${move.name} is not recorded`);
        else add(remaining * MP_SPENT_PERCENT[move.id]!, `MP used (${remaining})`);
      } else if (amount === 'amount used' && GAUGE_SPENT_PERCENT[move.id]) {
        addGauge();
      } else if (amount === 'fainted Pokémon on your team' && FAINTED_ALLY_PERCENT[move.id]) {
        const fainted = Math.min(2, state.faintedAllies ?? 0);
        add(fainted * FAINTED_ALLY_PERCENT[move.id]!, `Fainted allies (${fainted})`);
      } else {
        const scale = scaleOf(amount);
        const added = !scale ? undefined : isSync
          ? scale.everyStat ? allStatsSync : /^(?:User|Target) (?!.* (?:and|or) )/.test(scale.label) ? (ranks: number) => ONE_STAT_SYNC[Math.min(6, ranks) - 1]! : undefined
          : MOVE_SCALING[move.id];
        if (!scale || !added) unsupported.push(`"${sentence}" has no known size`);
        else if (scale.ranks > 0) add(added(scale.ranks), scale.label);
      }
      continue;
    }
    if (sentence === "This attack's power increases based on the amount used." && GAUGE_SPENT_PERCENT[move.id]) { addGauge(); continue; }
    if ((match = sentence.match(/^The smaller the (user|target)'s percentage of remaining HP, the (?:greater|lower) the power of this attack(?: becomes)?\.$/))) {
      const hp = match[1] === 'user' ? state.currentHPPercent ?? 100 : enemy.currentHPPercent;
      if (hp === undefined) unsupported.push("the target's remaining HP is not recorded");
      else if (hp < 100) unsupported.push(`how much the ${match[1]}'s lost HP changes the power is not known`);
      continue;
    }
    if ((match = sentence.match(/^If the user's .+ has Mega Evolved, also (?:(doubles) this attack's power|increases this attack's power by (\d+)%)\.$/))) {
      if (!pair.forms?.some((form) => form.kind === 'mega')) unsupported.push('its Mega form is not in the data');
      else if (pair.forms.some((form) => form.kind === 'mega' && form.name === pair.currentForm)) add(match[1] ? 100 : Number(match[2]), 'Mega Evolved');
      continue;
    }
    if ((match = sentence.match(/^This attack's power (?:(is doubled)|increases(?: (\d+)%)?) (?:when|during|against) (.+)\.$/))) {
      const size = match[1] ? 100 : match[2] ? Number(match[2]) : isSync ? 100 : MOVE_CONDITION_PERCENT[move.id];
      const holds = conditionHolds(match[3]!);
      if (typeof holds === 'string') unsupported.push(holds);
      else if (size === undefined) unsupported.push(`"${sentence}" has no known size`);
      else if (holds) add(size, match[3]!);
      continue;
    }
    // Cuprite Tera Blast.
    if ((match = sentence.match(/^This attack's power is multiplied by (\d+) if the user's team does not have a sync buff and if this attack has been used two times or less\.$/))) {
      if (state.moveUses === undefined) unsupported.push(`how often ${move.name} was used is not recorded`);
      else if (state.syncBuffRanks <= 0 && state.moveUses <= 2) add((Number(match[1]) - 1) * 100, 'No sync buff');
      continue;
    }
    // "… the following when it is in Stellar Form. … This attack's power becomes double that of when the user is in Normal Form …"
    if (/^This attack's power becomes double that of when the user is in /.test(sentence)) {
      const form = move.description?.replace(/\s+/g, ' ').match(/when it is in (.+?)\. /)?.[1];
      if (!form) unsupported.push(`"${sentence}" names no form`);
      else if (pair.currentForm?.endsWith(form)) add(100, form);
      continue;
    }
    unsupported.push(`"${sentence}" is not understood`);
  }
  return { multiplier: percent / 100, applied, unsupported };

  function addGauge(): void {
    if (state.moveGaugeUsed === undefined) unsupported.push('the move gauge it uses is not recorded');
    else add(Math.min(6, state.moveGaugeUsed) * GAUGE_SPENT_PERCENT[move.id]!, `Move gauge used (${Math.min(6, state.moveGaugeUsed)})`);
  }
}
