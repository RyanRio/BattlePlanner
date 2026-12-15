// A team's gear set → what one pair gets (stat bonuses + conditional damage effects), and which of those effects
// apply to one action. Pure functions over the gear catalog; docs/GEAR.md "How it's computed" is the specification.
//
// Type-only imports: Node's type stripping can load this file on its own (GVGPlanner's Discord bot shows gear totals).
import type {
  GearCatalog, GearEffectCondition, GearPiece, GearSlot, GearStat, PairGearDamageEffect, ResolvedPairGear,
  SkillGearPiece, SkillStatPoolEntry, TeamGearSet, TypeGearItem,
} from '../domain/gear.js';

const SLOTS: readonly GearSlot[] = ['Bandana', 'Bracelet', 'Pin'];
const STATS: readonly GearStat[] = ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed'];
const TYPE_NAMES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying',
  'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
/** Type gear is always taken at 3★ (confirmed rule 2); the level is the catalog's max level (15, rule 7). */
const TYPE_GEAR_RARITY = 3;
/** Standard feathers' stat pool; it contains every special-feather value too. */
const STANDARD_STAT_POOL = '101';
const MAX_PIECE_ENTRIES = 3;

export const GEAR_STAT_LABELS: Readonly<Record<GearStat, string>> = {
  hp: 'HP', attack: 'Atk', defense: 'Def', specialAttack: 'Sp. Atk', specialDefense: 'Sp. Def', speed: 'Speed',
};
export const gearTypeName = (typeId: number): string => TYPE_NAMES[typeId - 1] ?? `type ${typeId}`;

/** The pair fields gear depends on: its own type and its base theme team skills (confirmed rule 5). */
export interface GearPairRef {
  displayName?: string;
  typeId: number;
  teamSkills: ReadonlyArray<{ themeId: number }>;
}

/* ---------------- Catalog lookups ---------------- */

/** The 3★ type gear item of a slot and type. */
export function typeGearItem(catalog: GearCatalog, slot: GearSlot, typeId: number): TypeGearItem {
  const item = catalog.typeGear.items.find((candidate) => candidate.slot === slot && candidate.typeId === typeId && candidate.rarity === TYPE_GEAR_RARITY);
  if (!item) throw new Error(`No 3★ ${gearTypeName(typeId)} ${slot} in the gear catalog.`);
  return item;
}

/** Stat entries a skill piece may roll in a slot: the feather's pool, else the standard pool. */
export function skillStatPool(catalog: GearCatalog, slot: GearSlot, featherId?: string | null): SkillStatPoolEntry[] {
  const feather = featherId ? catalog.skillGear.feathers.find((f) => f.itemId === featherId) : null;
  return catalog.skillGear.statPools[feather?.statPoolId ?? STANDARD_STAT_POOL]?.[slot] ?? [];
}

/** Theme ids a piece may have: the feather's theme set, else every theme in the catalog. */
export function allowedThemeIds(catalog: GearCatalog, featherId?: string | null): number[] {
  const feather = featherId ? catalog.skillGear.feathers.find((f) => f.itemId === featherId) : null;
  if (feather) return (catalog.skillGear.themeSets[feather.tagSetId] ?? []).map((t) => t.themeId);
  return Object.values(catalog.skillGear.themes).map((t) => t.themeId);
}

/** Effect ids a piece may have: the feather's effect set, else every effect in the catalog (Yellow feathers draw all). */
export function allowedEffectIds(catalog: GearCatalog, featherId?: string | null): number[] {
  const feather = featherId ? catalog.skillGear.feathers.find((f) => f.itemId === featherId) : null;
  if (feather) return (catalog.skillGear.effectSets[feather.effectSetId] ?? []).map((e) => e.passiveSkillId);
  return Object.values(catalog.skillGear.effects).map((e) => e.passiveSkillId);
}

/* ---------------- Validation ---------------- */

/** Problems with one slot's piece against the catalog (empty = valid). */
export function gearPieceProblems(catalog: GearCatalog, slot: GearSlot, piece: GearPiece | null | undefined): string[] {
  if (!piece) return [];
  const out: string[] = [];
  if (piece.kind === 'type') {
    if (piece.typeId !== null && !(Number.isInteger(piece.typeId) && piece.typeId >= 1 && piece.typeId <= 18))
      out.push(`${slot}: type gear type must be 1–18 or the team's type.`);
    return out;
  }
  if (piece.kind !== 'skill') return [`${slot}: unknown gear kind.`];
  const feather = piece.featherId ? catalog.skillGear.feathers.find((f) => f.itemId === piece.featherId) : null;
  if (piece.featherId && !feather) out.push(`${slot}: unknown skill feather ${piece.featherId}.`);
  const themes = new Set(allowedThemeIds(catalog, feather?.itemId));
  if (!Array.isArray(piece.themeIds) || piece.themeIds.length < 1 || piece.themeIds.length > MAX_PIECE_ENTRIES)
    out.push(`${slot}: skill gear has 1–3 themes.`);
  else {
    if (new Set(piece.themeIds).size !== piece.themeIds.length) out.push(`${slot}: a theme is listed twice.`);
    for (const id of piece.themeIds) if (!themes.has(id))
      out.push(`${slot}: theme ${catalog.skillGear.themes[id]?.name ?? id} ${catalog.skillGear.themes[id] ? `isn't rolled by ${feather?.name ?? 'skill feathers'}` : 'is not in the catalog'}.`);
  }
  const pool = skillStatPool(catalog, slot, feather?.itemId);
  if (!Array.isArray(piece.stats) || piece.stats.length > MAX_PIECE_ENTRIES) out.push(`${slot}: skill gear has up to 3 stats.`);
  else {
    if (new Set(piece.stats.map((s) => s.stat)).size !== piece.stats.length) out.push(`${slot}: a stat is listed twice.`);
    for (const { stat, value } of piece.stats) {
      const entry = pool.find((p) => p.stat === stat);
      if (!entry) { out.push(`${slot}: ${GEAR_STAT_LABELS[stat] ?? stat} can't roll on a ${slot}.`); continue; }
      if (!Number.isInteger(value) || value % entry.coefficient !== 0 || value < entry.min || value > entry.max)
        out.push(`${slot}: ${GEAR_STAT_LABELS[stat]} must be a multiple of ${entry.coefficient} from ${entry.min} to ${entry.max}.`);
    }
  }
  const effects = new Set(allowedEffectIds(catalog, feather?.itemId));
  if (!Array.isArray(piece.effectIds) || piece.effectIds.length > MAX_PIECE_ENTRIES) out.push(`${slot}: skill gear has up to 3 effects.`);
  else {
    if (new Set(piece.effectIds).size !== piece.effectIds.length) out.push(`${slot}: an effect is listed twice.`);
    for (const id of piece.effectIds) {
      const effect = catalog.skillGear.effects[id];
      if (!effect) out.push(`${slot}: effect ${id} is not in the catalog.`);
      else if (!effects.has(id)) out.push(`${slot}: ${effect.name} isn't rolled by ${feather?.name ?? 'skill feathers'}.`);
    }
  }
  return out;
}

/** Problems with a whole team gear set (empty = valid). */
export function teamGearSetProblems(catalog: GearCatalog, set: TeamGearSet): string[] {
  const unknown = Object.keys(set ?? {}).filter((key) => !SLOTS.includes(key as GearSlot));
  return [...unknown.map((key) => `Unknown gear slot ${key}.`), ...SLOTS.flatMap((slot) => gearPieceProblems(catalog, slot, set?.[slot]))];
}

/* ---------------- Per pair ---------------- */

const emptyStats = (): Record<GearStat, number> => Object.fromEntries(STATS.map((s) => [s, 0])) as Record<GearStat, number>;
const statText = (stats: Partial<Record<GearStat, number>>) => STATS.filter((s) => stats[s]).map((s) => `${GEAR_STAT_LABELS[s]} +${stats[s]}`).join(', ');

/**
 * What `pair` gets from its team's gear set (confirmed rules, docs/GEAR.md):
 * - type gear: the 3★ level-15 value of each param; a pair of another type gets floor(value × mismatch% / 100);
 *   typeId null takes `attackTypeId` (the team's attack type);
 * - skill gear: everything on the piece if one of its themes is one of the pair's base theme skills, else nothing;
 *   move / sync damage effects are kept with their conditions for the engine to evaluate per action.
 */
export function resolvePairGear(catalog: GearCatalog, set: TeamGearSet, pair: GearPairRef, options: { attackTypeId?: number | null } = {}): ResolvedPairGear {
  const stats = emptyStats();
  const damageEffects: PairGearDamageEffect[] = [];
  const storedOnly: string[] = [];
  const trace: string[] = [];
  const level = String(catalog.typeGear.maxLevel);
  const pairThemes = new Set(pair.teamSkills.map((skill) => skill.themeId));
  for (const slot of SLOTS) {
    const piece = set?.[slot];
    if (!piece) continue;
    if (piece.kind === 'type') {
      const typeId = piece.typeId ?? options.attackTypeId ?? null;
      if (typeId === null) { trace.push(`${slot}: type gear of the team's type, but no attack type was given: not counted.`); continue; }
      const item = typeGearItem(catalog, slot, typeId);
      const match = item.typeId === pair.typeId;
      const rate = match ? catalog.typeGear.typeMatchRatePercent : catalog.typeGear.typeMismatchRatePercent;
      const got: Partial<Record<GearStat, number>> = {};
      for (const param of item.params) {
        const full = param.valueAtLevel[level];
        if (full === undefined) throw new Error(`${item.name} has no level ${level} value for ${param.stat}.`);
        const value = Math.floor(full * rate / 100);
        stats[param.stat] += value;
        got[param.stat] = (got[param.stat] ?? 0) + value;
      }
      trace.push(`${slot}: ${item.name} Lv ${level}${piece.typeId === null ? " (the team's type)" : ''}: ${statText(got)}${match ? '' : ` (${rate}%, rounded down: the pair is ${gearTypeName(pair.typeId)})`}.`);
      continue;
    }
    const themeNames = (ids: readonly number[]) => ids.map((id) => catalog.skillGear.themes[id]?.name ?? String(id)).join(', ');
    const matched = piece.themeIds.filter((id) => pairThemes.has(id));
    if (!matched.length) {
      trace.push(`${slot}: skill gear (${themeNames(piece.themeIds)}): no theme matches the pair's base theme skills: nothing.`);
      continue;
    }
    const got: Partial<Record<GearStat, number>> = {};
    for (const { stat, value } of piece.stats) { stats[stat] += value; got[stat] = (got[stat] ?? 0) + value; }
    const effects: string[] = [];
    for (const id of piece.effectIds) {
      const effect = catalog.skillGear.effects[id];
      if (!effect) throw new Error(`${slot}: effect ${id} is not in the gear catalog.`);
      if (effect.family === 'damageReduction') { storedOnly.push(effect.name); effects.push(`${effect.name} (not modelled)`); continue; }
      damageEffects.push({ slot, passiveSkillId: effect.passiveSkillId, name: effect.name, family: effect.family, percent: effect.percent, condition: effect.condition });
      effects.push(effect.name);
    }
    trace.push(`${slot}: skill gear (matches ${themeNames(matched)}): ${[statText(got), ...effects].filter(Boolean).join(', ') || 'no stats or effects'}.`);
  }
  return { attack: stats.attack, specialAttack: stats.specialAttack, stats, damageEffects, storedOnly, trace };
}

/* ---------------- Per action ---------------- */

/** The action and battle state a gear effect's condition is checked against. */
export interface GearActionState {
  /** Ordinary move, sync move or max move. "Moves ↑" is moves only; "S-Moves ↑" is sync moves only (rule 4). */
  kind: 'move' | 'sync' | 'max';
  /** The move's category ("Physical" / "Special"). */
  category: string;
  /** The move's type as it lands (after any type change). */
  moveTypeId: number;
  critical: boolean;
  /** The target's status conditions and interference, e.g. "Burned", "Flinching" (case-insensitive). */
  targetConditions: readonly string[];
  weather: 'none' | 'rain' | 'sun' | 'sandstorm' | 'hail';
  terrainTypeId: number | null;
  zoneTypeId: number | null;
  /** Attacker HP %; "in a pinch" is 25% or less (user-confirmed), full is 100%. */
  userHpPercent: number;
  /** The attacker's own status conditions (burned, poisoned, …). */
  userStatusConditions: readonly string[];
}

const STATUS_WORDS: Readonly<Record<string, readonly string[]>> = {
  burn: ['burned'], freeze: ['frozen'], paralysis: ['paralyzed'], poison: ['poisoned', 'badly poisoned'], sleep: ['asleep'],
  confusion: ['confused'], flinch: ['flinching'], trap: ['trapped'],
};
const STATUSES = ['burn', 'freeze', 'paralysis', 'poison', 'sleep'].flatMap((k) => STATUS_WORDS[k]!);
const INTERFERENCE = ['confusion', 'flinch', 'trap'].flatMap((k) => STATUS_WORDS[k]!);
const TARGET_WORDS: Readonly<Record<string, readonly string[]>> = {
  ...STATUS_WORDS, anyStatus: STATUSES, interference: INTERFERENCE, statusOrInterference: [...STATUSES, ...INTERFERENCE],
};
const TERRAIN_IDS: Readonly<Record<string, number>> = { electric: 4, grassy: 5, psychic: 11 };
const PINCH_HP_PERCENT = 25;

/** A condition in words, e.g. "physical", "target is burned", "in rain"; "always" when unconditional. */
export function gearConditionText(condition: GearEffectCondition): string {
  const parts: string[] = [];
  if (condition.moveCategory) parts.push(condition.moveCategory);
  if (condition.moveTypeId) parts.push(`${gearTypeName(condition.moveTypeId)}-type`);
  if (condition.critical) parts.push('critical hits');
  if (condition.target) parts.push(`target ${({ anyStatus: 'has a status condition', interference: 'flinching, confused or trapped', statusOrInterference: 'has a status condition or interference' } as Record<string, string>)[condition.target] ?? `is ${STATUS_WORDS[condition.target]?.join(' or ') ?? condition.target}`}`);
  if (condition.weather) parts.push(`in ${condition.weather}`);
  if (condition.terrain) parts.push(`on ${condition.terrain} terrain`);
  if (condition.zoneTypeId) parts.push(`in a ${gearTypeName(condition.zoneTypeId)} zone`);
  if (condition.field) parts.push('weather, terrain or a zone active');
  if (condition.user) parts.push(({ pinch: 'user in a pinch', fullHp: 'user at full HP', statusCondition: 'user has a status condition' } as Record<string, string>)[condition.user] ?? condition.user);
  return parts.join(', ') || 'always';
}

/** Why the condition does not hold for this action, or null when it does. Unknown condition keys never hold. */
export function gearConditionFails(condition: GearEffectCondition, state: GearActionState): string | null {
  const has = (list: readonly string[], words: readonly string[]) => list.some((c) => words.includes(c.trim().toLowerCase()));
  for (const key of Object.keys(condition)) {
    if (!['moveCategory', 'critical', 'target', 'weather', 'terrain', 'zoneTypeId', 'field', 'moveTypeId', 'user'].includes(key))
      return `condition "${key}" is not modelled`;
  }
  if (condition.moveCategory && state.category.toLowerCase() !== condition.moveCategory) return `not a ${condition.moveCategory} move`;
  if (condition.moveTypeId !== undefined && state.moveTypeId !== condition.moveTypeId) return `not a ${gearTypeName(condition.moveTypeId)}-type move`;
  if (condition.critical && !state.critical) return 'not a critical hit';
  if (condition.target) {
    const words = TARGET_WORDS[condition.target];
    if (!words) return `target condition "${condition.target}" is not modelled`;
    if (!has(state.targetConditions, words)) return `the target is not ${condition.target === 'anyStatus' ? 'affected by a status condition' : words.join(' / ')}`;
  }
  if (condition.weather && state.weather !== condition.weather) return `no ${condition.weather}`;
  if (condition.terrain) {
    const id = TERRAIN_IDS[condition.terrain];
    if (id === undefined) return `terrain "${condition.terrain}" is not modelled`;
    if (state.terrainTypeId !== id) return `no ${condition.terrain} terrain`;
  }
  if (condition.zoneTypeId !== undefined && state.zoneTypeId !== condition.zoneTypeId) return `no ${gearTypeName(condition.zoneTypeId)} zone`;
  if (condition.field === 'anyWeatherTerrainZone' && state.weather === 'none' && state.terrainTypeId === null && state.zoneTypeId === null)
    return 'no weather, terrain or zone';
  if (condition.user === 'pinch' && !(state.userHpPercent <= PINCH_HP_PERCENT)) return `user HP ${state.userHpPercent}% is above ${PINCH_HP_PERCENT}%`;
  if (condition.user === 'fullHp' && state.userHpPercent < 100) return `user HP ${state.userHpPercent}% is not full`;
  if (condition.user === 'statusCondition' && !state.userStatusConditions.some((c) => c.trim())) return 'the user has no status condition';
  return null;
}

export interface GearActionResult {
  /** Sum of the applying effects' percents: the engine's move or sync damage gear % for this action (rule 3). */
  percent: number;
  applied: PairGearDamageEffect[];
  notApplied: Array<{ effect: PairGearDamageEffect; reason: string }>;
}

/** Which of a pair's gear damage effects apply to one action, and their summed percent. */
export function gearForAction(gear: Pick<ResolvedPairGear, 'damageEffects'>, state: GearActionState): GearActionResult {
  const applied: PairGearDamageEffect[] = [];
  const notApplied: GearActionResult['notApplied'] = [];
  for (const effect of gear.damageEffects) {
    const scope = effect.family === 'moveDamage' ? (state.kind === 'move' ? null : state.kind === 'sync' ? 'moves only, not sync moves' : 'moves only, not max moves')
      : (state.kind === 'sync' ? null : 'sync moves only');
    const reason = scope ?? gearConditionFails(effect.condition, state);
    if (reason) notApplied.push({ effect, reason });
    else applied.push(effect);
  }
  return { percent: applied.reduce((sum, effect) => sum + effect.percent, 0), applied, notApplied };
}

/** "Atk +100 · Sp. Atk +30 · 4 damage effects", for summaries. */
export function resolvedGearSummary(gear: ResolvedPairGear): string {
  const parts = [`Atk +${gear.attack}`, `Sp. Atk +${gear.specialAttack}`];
  const moves = gear.damageEffects.filter((e) => e.family === 'moveDamage');
  const syncs = gear.damageEffects.filter((e) => e.family === 'syncMoveDamage');
  if (moves.length) parts.push(`moves: ${moves.map((e) => `${e.percent}% ${gearConditionText(e.condition)}`).join(', ')}`);
  if (syncs.length) parts.push(`syncs: ${syncs.map((e) => `${e.percent}% ${gearConditionText(e.condition)}`).join(', ')}`);
  return parts.join(' · ');
}
