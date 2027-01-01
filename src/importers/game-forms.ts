import type { Stats } from '../domain/pair.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import type { InBattleMoveRef, PairForm, PairFormsFile } from './pair-forms.js';

type Row = Record<string, unknown>;
export interface FormTables {
  trainers: readonly Row[];
  monsters: readonly Row[];
  monsterBases: readonly Row[];
  /** MonsterEvolution: the evolution chain of a pair (Treecko → Grovyle → Sceptile). */
  evolutions: readonly Row[];
  /** MonsterVariation: in-battle forms, as changes to the monster they belong to. */
  variations: readonly Row[];
  /** MonsterEnhancement: replacement monsters whose variations also count (type 2 is a move or passive upgrade only). */
  enhancements: readonly Row[];
  monsterNames: Readonly<Record<string, string>>;
  formNames: Readonly<Record<string, string>>;
}

const STATS: ReadonlyArray<[keyof Stats, string, string]> = [['hp', 'hpValues', ''], ['attack', 'atkValues', 'atkScale'], ['defense', 'defValues', 'defScale'],
  ['specialAttack', 'spaValues', 'spaScale'], ['specialDefense', 'spdValues', 'spdScale'], ['speed', 'speValues', 'speScale']];
/** MonsterVariation.form. 4 (Dynamax and Gigantamax) lasts one action: no form, only max moves (maxMoveIds). */
const KINDS: Record<string, PairForm['kind']> = { 1: 'mega', 2: 'alternate', 3: 'alternate', 5: 'alternate', 6: 'primal', 7: 'tera' };
const GIGANTAMAX = '4';

const groupBy = (rows: readonly Row[], key: string) => {
  const map = new Map<string, Row[]>();
  for (const row of rows) map.set(String(row[key]), [...(map.get(String(row[key])) ?? []), row]);
  return map;
};
const isSet = (id: unknown) => Number(id ?? 0) > 0;
const numbers = (value: unknown) => (value as unknown[]).map(Number);

/** The max moves of each pair that has any: one for each of its moves, listed once when several moves share it. */
export function maxMoveIds(pairs: readonly StructuredPair[], tables: Pick<FormTables, 'evolutions' | 'variations'>): Map<string, number[]> {
  const evolutions = groupBy(tables.evolutions, 'trainerId');
  const rows = groupBy(tables.variations.filter((row) => String(row.form) === GIGANTAMAX), 'monsterId');
  return new Map(pairs.flatMap((pair): Array<[string, number[]]> => {
    const ids = [pair.monsterId, ...(evolutions.get(pair.id) ?? []).map((row) => String(row.monsterIdNext))].flatMap((id) => rows.get(id) ?? [])
      .flatMap((row) => [1, 2, 3, 4].map((slot) => row[`moveDynamax${slot}Id`])).filter(isSet).map(Number);
    return ids.length ? [[pair.id, [...new Set(ids)]]] : [];
  }));
}

/**
 * In-battle forms and evolved stats per pair, from the game tables. A pair that evolves outside battle is always fully
 * evolved (user rule), so its base stats are the final stage's. A form's passives are the pair's with the ones the
 * variation replaces; its stats are whole percentages of the base form's. Throws on a form kind it does not know, so a
 * new game feature is never applied as something else.
 */
export function buildGameForms(pairs: readonly StructuredPair[], tables: FormTables): PairFormsFile {
  const trainers = new Map(tables.trainers.map((row) => [String(row.trainerId), row]));
  const monsters = new Map(tables.monsters.map((row) => [String(row.monsterId), row]));
  const basesById = new Map(tables.monsterBases.map((row) => [String(row.monsterBaseId), row]));
  const basesByActor = new Map(tables.monsterBases.map((row) => [String(row.actorId), row]));
  const evolutions = groupBy(tables.evolutions, 'trainerId');
  const variations = groupBy(tables.variations, 'monsterId');
  const enhancements = groupBy(tables.enhancements, 'monsterIdCurrent');
  const nameOf = (base: Row | undefined, formId = 0) => {
    const form = tables.formNames[String(formId || Number(base?.formId ?? 0))];
    return [tables.monsterNames[String(base?.monsterNameId)], form].filter(Boolean).join(' ');
  };

  const result: PairFormsFile['pairs'] = {};
  const moves: NonNullable<PairFormsFile['moves']> = {};
  for (const pair of pairs) {
    const trainer = trainers.get(pair.id);
    if (!trainer) continue;
    const chain = [pair.monsterId, ...(evolutions.get(pair.id) ?? []).map((row) => String(row.monsterIdNext))];
    const finalId = chain.at(-1)!;
    const monster = monsters.get(finalId);
    const base = basesById.get(String(monster?.monsterBaseId));
    if (!monster || !base) throw new Error(`${pair.displayName}: no monster ${finalId}.`);
    const rows = chain.flatMap((id) => [...(variations.get(id) ?? []),
      ...(enhancements.get(id) ?? []).filter((row) => String(row.type) !== '2').flatMap((row) => variations.get(String(row.monsterIdNext)) ?? [])])
      .filter((row) => String(row.form) !== GIGANTAMAX);
    const progression = Object.fromEntries(STATS.map(([stat, column]) => [stat, numbers(monster[column])])) as Record<keyof Stats, number[]>;
    const maxLevel = Object.fromEntries(STATS.map(([stat]) => [stat, progression[stat].at(-1)!])) as unknown as Stats;
    const baseStats = chain.length > 1 ? { maxLevel, rawProgression: progression } : undefined;
    if (!rows.length && !baseStats) continue;

    const passives = [1, 2, 3, 4, 5].map((index) => Number(trainer[`passive${index}Id`] ?? 0));
    const forms = rows.map((row): PairForm => {
      const known = KINDS[String(row.form)];
      if (!known) throw new Error(`${pair.displayName}: unknown in-battle form kind ${String(row.form)}.`);
      const name = nameOf(basesByActor.get(String(row.actorId)), Number(row.formId ?? 0));
      if (!name) throw new Error(`${pair.displayName}: no name for form ${String(row.actorId)}.`);
      const scaled = Object.fromEntries(STATS.map(([stat, , column]) =>
        [stat, column ? Math.floor(maxLevel[stat] * Number(row[column]) / 100) : maxLevel[stat]])) as unknown as Stats;
      return {
        name,
        kind: known !== 'alternate' ? known : /Sync Move:/i.test(name) ? 'sync-variant' : /Terastal|Stellar/i.test(name) ? 'tera' : 'alternate', // Terapagos's forms are listed as alternates
        passiveSkillIds: passives.map((id, index) => Number(row[`passive${index + 1}Id`] ?? 0) || id).filter(Boolean),
        ...(STATS.some(([stat]) => scaled[stat] !== maxLevel[stat]) ? { stats: { maxLevel: scaled } } : {}),
      };
    });
    // A form's own moves, sync move and Tera move, whether or not the form counts as one below.
    const own: InBattleMoveRef[] = [];
    const add = (moveId: unknown, replaces: unknown, form: string) => {
      if (!isSet(moveId) || Number(moveId) === Number(replaces)) return;
      const known = own.find((entry) => entry.moveId === Number(moveId) && entry.replaces === (replaces === null ? null : Number(replaces)));
      if (known) known.forms.push(form); else own.push({ moveId: Number(moveId), replaces: replaces === null ? null : Number(replaces), forms: [form] });
    };
    rows.forEach((row, index) => {
      const form = forms[index]!.name;
      for (const slot of [1, 2, 3, 4]) add(row[`move${slot}Id`], trainer[`move${slot}Id`], form);
      add(row.syncMoveId, monster.syncMoveId, form);
      add(row.terastalMoveId, null, form);
    });
    if (own.length) moves[pair.id] = own;
    const alternate = forms.find((form) => form.kind === 'alternate' || form.kind === 'sync-variant');
    // A Tera pair's own state has no form name in the game data (or only the Tera form's), unless the Pokémon has forms (Terapagos).
    const tera = forms.filter((form) => form.kind === 'tera');
    const ownName = nameOf(base);
    const baseName = tera.length && (!Number(base.formId) || tera.some((form) => form.name === ownName)) ? '(base)' : ownName;
    const baseForm: PairForm = { name: baseName, kind: alternate?.kind ?? 'other', passiveSkillIds: passives.filter(Boolean), ...(baseStats ? { stats: baseStats } : {}) };
    // A variation that changes neither name, passives nor stats is only a look (or a move, which forms do not carry): not a form.
    const all = [baseForm, ...forms.filter((form) => form.name !== baseName || form.stats || form.passiveSkillIds.join() !== baseForm.passiveSkillIds.join())];
    if (all.length === 1 && !baseStats) continue;
    const twice = all.find((form, index) => all.findIndex((other) => other.name === form.name) !== index);
    if (twice) throw new Error(`${pair.displayName}: two forms are named "${twice.name}".`);
    result[pair.id] = { baseForm: baseName, forms: all, ...(baseStats ? { baseStats } : {}) };
  }
  return { schemaVersion: 1, pairs: result, moves };
}
