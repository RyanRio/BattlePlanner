import type { StructuredPair } from '../domain/structured-pair.js';
import { resolvePassiveDescription, resolvePassiveName, type TextResources } from './resolve-text.js';

type StatBlock = StructuredPair['stats']['maxLevel'];
type Progression = StructuredPair['stats']['rawProgression'];
/** One in-battle form of a pair: its passives and, when they differ from the pair's, its stats. */
export interface PairForm {
  name: string;
  /** alternate: same-species in-battle forms (Aegislash Blade Forme, Eiscue Noice Face); other: an evolution stage. */
  kind: 'mega' | 'primal' | 'tera' | 'sync-variant' | 'alternate' | 'other';
  passiveSkillIds: number[];
  /** Max-level (5★, level 200) stats; `rawProgression` when the game data has the form's own level curve. */
  stats?: { maxLevel: StatBlock; rawProgression?: Progression };
}
export interface PairFormsFile {
  schemaVersion: 1;
  pairs: Record<string, { baseForm: string; forms: PairForm[]; baseStats?: PairForm['stats'] }>;
  /** Form passives matched by name only (reworded) or by text only (renamed) since the sheet snapshot. */
  reworded?: string[];
  /** Form passives no id matches, and the pairs whose forms are therefore left out. */
  unresolved?: string[];
  skippedPairs?: string[];
}

interface SheetPair { displayName: string; forms?: Array<{ name: string; stats?: { fiveStar?: StatBlock }; passiveSkills?: Array<{ name: string; description?: string }> }> }
type MonsterRow = Record<string, unknown>;

const STATS = ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed'] as const;
const MONSTER_FIELDS: Record<typeof STATS[number], string> = { hp: 'hpValues', attack: 'atkValues', defense: 'defValues',
  specialAttack: 'spaValues', specialDefense: 'spdValues', speed: 'speValues' };
const norm = (s: string) => s.replace(/[’']/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
export const formKind = (name: string): PairForm['kind'] => /^Mega /i.test(name) ? 'mega' : /^Primal /i.test(name) ? 'primal'
  : /Sync Move:/i.test(name) ? 'sync-variant' : /Terastal|Stellar|Tera Type/i.test(name) ? 'tera' : 'other';
const sameStats = (a: StatBlock, b: StatBlock) => STATS.every((k) => a[k] === b[k]);

/**
 * Forms per structured pair, for pairs whose passives or stats change in battle (Mega, Primal, Tera, Greninja/Cinderace
 * sync-move variants) and evolution pairs whose stats are the unevolved stage's. Passives are matched by name and text
 * to one id (identical duplicates such as Expand Reach 23010701/23010801 are interchangeable: the pair's own id wins,
 * else the lowest); a form's level curve comes from the monster entry whose max-level stats equal the form's. Pairs that
 * evolve outside battle are always fully evolved (user rule): their base stats become the final evolution's. Throws on
 * any passive it cannot resolve, so a data refresh never silently drops one.
 */
export function buildPairForms(sheetPairs: readonly SheetPair[], structured: readonly StructuredPair[], passiveIds: readonly number[],
  resources: TextResources, monsters: readonly MonsterRow[]): PairFormsFile {
  const byName = new Map<string, Array<{ id: number; description: string }>>();
  for (const id of passiveIds) {
    const name = norm(resolvePassiveName(id, resources));
    byName.set(name, [...(byName.get(name) ?? []), { id, description: norm(resolvePassiveDescription(id, resources)) }]);
  }
  const progressionFor = (stats: StatBlock): Progression | undefined => {
    const rows = monsters.filter((m) => STATS.every((k) => (m[MONSTER_FIELDS[k]] as number[] | undefined)?.at(-1) === stats[k]));
    if (rows.length !== 1) return undefined;
    return Object.fromEntries(STATS.map((k) => [k, rows[0]![MONSTER_FIELDS[k]] as number[]])) as Progression;
  };
  const byText_ = new Map<string, Array<{ id: number; description: string }>>();
  for (const list of byName.values()) for (const c of list) byText_.set(c.description, [...(byText_.get(c.description) ?? []), c]);
  const structuredByName = new Map(structured.map((p) => [p.displayName, p]));
  const pairs: PairFormsFile['pairs'] = {};
  const reworded: string[] = [];
  const unresolved: string[] = [];
  const skippedPairs: string[] = [];
  for (const sheet of sheetPairs) {
    const pair = structuredByName.get(sheet.displayName);
    if (!pair || !sheet.forms?.length) continue;
    const forms = sheet.forms.map((form): PairForm => {
      const passiveSkillIds = (form.passiveSkills ?? []).map((skill) => {
        // The form list comes from an older sheet snapshot: the game may have reworded a passive since. A name that
        // only one passive has is enough (the reworded text is reported); otherwise the text must also match.
        const named = byName.get(norm(skill.name)) ?? [];
        const ids = new Set(named.map((c) => c.id));
        const byText = named.filter((c) => c.description === norm(skill.description ?? ''));
        // Renamed since the snapshot: the exact text alone, when exactly one passive has it.
        const byDescription = named.length ? [] : (byText_.get(norm(skill.description ?? '')) ?? []);
        const matches = ids.size === 1 ? named : byText.length ? byText : new Set(byDescription.map((c) => c.id)).size === 1 ? byDescription : [];
        if (!matches.length) { unresolved.push(`${sheet.displayName} / ${form.name}: ${skill.name}`); return -1; }
        if (byDescription.length) reworded.push(`${sheet.displayName} / ${form.name}: ${skill.name} (renamed)`);
        if (ids.size === 1 && !byText.length) reworded.push(`${sheet.displayName} / ${form.name}: ${skill.name}`);
        return (matches.find((m) => pair.passiveSkillIds.includes(m.id)) ?? [...matches].sort((a, b) => a.id - b.id)[0]!).id;
      });
      const listed = form.stats?.fiveStar;
      const stats = listed && !sameStats(listed, pair.stats.maxLevel)
        ? { maxLevel: listed, ...(progressionFor(listed) ? { rawProgression: progressionFor(listed)! } : {}) } : undefined;
      return { name: form.name, kind: formKind(form.name), passiveSkillIds, ...(stats ? { stats } : {}) };
    });
    // A form passive we cannot identify: leave the whole pair's forms out (listed) rather than apply them partly.
    if (forms.some((form) => form.passiveSkillIds.includes(-1))) { skippedPairs.push(sheet.displayName); continue; }
    // Same-species forms (Mimikyu Disguised/Busted, Deoxys Attack/Speed…) switch in battle; different species are an
    // evolution chain, whose last stage is the battle form (Sceptile, not Treecko or Mega Sceptile).
    const others = forms.filter((form) => form.kind === 'other');
    if (others.length > 1 && new Set(others.map((form) => form.name.split(' ')[0])).size === 1) for (const form of others) form.kind = 'alternate';
    const evolutions = forms.filter((form) => form.kind === 'other');
    const base = forms.find((form) => (form.kind === 'sync-variant' || form.kind === 'alternate') && same(form.passiveSkillIds, pair.passiveSkillIds))
      ?? evolutions.at(-1) ?? forms.find((form) => same(form.passiveSkillIds, pair.passiveSkillIds))
      ?? forms.find((form) => form.kind === 'alternate');
    const inBattle = forms.filter((form) => form.kind !== 'other');
    const baseStats = base?.kind === 'other' ? base.stats : undefined;
    if (!inBattle.length && !baseStats) continue;
    if (baseStats && !baseStats.rawProgression) throw new Error(`${sheet.displayName}: no level curve for the evolved form ${base!.name}.`);
    const kept = [...(base ? [base] : []), ...inBattle.filter((form) => form !== base)];
    // Drayton: only his Tera form is listed; his base passives are the pair's.
    if (!base) kept.unshift({ name: '(base)', kind: 'other', passiveSkillIds: pair.passiveSkillIds });
    pairs[pair.id] = { baseForm: base?.name ?? '(base)', forms: kept.map((form) => form === base ? { ...form, passiveSkillIds: form.passiveSkillIds.length ? form.passiveSkillIds : pair.passiveSkillIds } : form),
      ...(baseStats ? { baseStats } : {}) };
  }
  return { schemaVersion: 1, pairs, reworded, unresolved, skippedPairs };
}
const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Put forms on the structured pairs; an evolution pair's stats become its final evolution's. */
export function withPairForms(pairs: StructuredPair[], file: PairFormsFile): StructuredPair[] {
  return pairs.map((input) => {
    // Forms are rebuilt from scratch on every import.
    const { forms: _forms, baseForm: _base, ...pair } = input;
    const entry = file.pairs[pair.id];
    if (!entry) return pair;
    const stats = entry.baseStats ? { ...pair.stats, maxLevel: entry.baseStats.maxLevel, rawProgression: entry.baseStats.rawProgression! } : pair.stats;
    return { ...pair, stats, forms: entry.forms, baseForm: entry.baseForm };
  });
}
