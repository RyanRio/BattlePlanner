// Pair identity and the pair list GVGPlanner builds its catalog from. Brybry's game data is the source; SyncPairsTracker's
// numbering stays the identity, because saved rosters, teams and builds use it.
import { POKEMON_TYPES } from '../domain/pokemon-types.js';
import type { StructuredPair } from '../domain/structured-pair.js';

type Row = Record<string, unknown>;
type Names = Readonly<Record<string, string>>;
export interface CatalogTables {
  trainers: readonly Row[];
  trainerBases: readonly Row[];
  monsters: readonly Row[];
  monsterBases: readonly Row[];
  evolutions: readonly Row[];
  schedules: readonly Row[];
  monsterNames: Names;
  trainerNames: Names;
}
export interface TrackerPair { trainerId: string; dexNumber: string; pokemonNumber: string }

/** One pair for GVGPlanner's catalog, in SyncPairsTracker's field names and wording. Icons, tags and scout names are not in the game data. */
export interface CatalogPair {
  trainerId: string; dexNumber: string; trainerName: string; trainerAlt: string;
  pokemonNumber: string; pokemonName: string; pokemonGender: string; pokemonForm: string[];
  pokemonType: string; pokemonWeak: string; syncPairRole: string; syncPairRoleEX: string; syncPairSuperawakening: boolean;
  syncPairRarity: string; releaseDate: number | null; syncPairRegion: string; themes: string[];
  scoutMethod: number; exclusivity: number;
}

const ROLES = ['Strike (Physical)', 'Strike (Special)', 'Support', 'Tech', 'Sprint', 'Field', 'Multi'];
const REGIONS = ['Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Paldea', 'Pasio'];
/** Scottie/Bettie's pairs: several share a trainer id or a number, so their ids only ever come from the tracker. */
const PLAYER_NUMBER = 1;

const index = (rows: readonly Row[], key: string) => new Map(rows.map((row) => [String(row[key]), row]));
const trackerId = (pair: TrackerPair) => `${pair.dexNumber}|${pair.pokemonNumber}`;

/** Look up a trainer's number, final Pokémon (SyncPairsTracker numbers a pair by its last evolution) and release time. */
function identityLookup(tables: CatalogTables) {
  const monsters = index(tables.monsters, 'monsterId');
  const bases = index(tables.monsterBases, 'monsterBaseId');
  const schedules = index(tables.schedules, 'scheduleId');
  const finalStage = new Map(tables.evolutions.map((row) => [String(row.trainerId), String(row.monsterIdNext)]));
  return (trainer: Row) => {
    const monster = monsters.get(finalStage.get(String(trainer.trainerId)) ?? String(trainer.monsterId));
    const base = bases.get(String(monster?.monsterBaseId));
    // Some early pairs have start 0 (always available): no date.
    return { number: Math.floor(Number(trainer.number) / 100), base, release: Number(schedules.get(String(trainer.scheduleId))?.startDate) || null };
  };
}

/**
 * SyncPairsTracker ids by game trainer id: the tracker's own where it lists the pair, else the id its numbering gives
 * (`trainer number|Pokédex number`, plus `|2`, `|3`… in release order when that trainer already has that Pokémon). A trainer id
 * with several tracker entries stays unmapped rather than guessed.
 */
export function assignTrackerIds(tracker: readonly TrackerPair[], pairTrainerIds: ReadonlySet<string>, tables: CatalogTables): { ids: Map<string, string>; derived: string[] } {
  const listed = new Map<string, string[]>();
  for (const pair of tracker) listed.set(pair.trainerId, [...(listed.get(pair.trainerId) ?? []), trackerId(pair)]);
  const ids = new Map([...listed].filter(([, own]) => own.length === 1).map(([trainerId, own]) => [trainerId, own[0]!]));
  const used = new Set(tracker.map(trackerId));
  const identity = identityLookup(tables);
  const missing = tables.trainers.filter((row) => pairTrainerIds.has(String(row.trainerId)) && !listed.has(String(row.trainerId)))
    .map((row) => ({ trainerId: String(row.trainerId), ...identity(row) }))
    .filter((row) => row.number > PLAYER_NUMBER && Number(row.base?.dexNumber) > 0)
    .sort((a, b) => (a.release ?? 0) - (b.release ?? 0) || a.trainerId.localeCompare(b.trainerId));
  const derived: string[] = [];
  for (const row of missing) {
    const stem = `${String(row.number).padStart(3, '0')}|${String(row.base!.dexNumber).padStart(4, '0')}`;
    let id = stem;
    for (let copy = 2; used.has(id); copy++) id = `${stem}|${copy}`;
    used.add(id);
    ids.set(row.trainerId, id);
    derived.push(row.trainerId);
  }
  return { ids, derived };
}

/** Stops an import that would give a pair another id than the last one: saved teams and builds would point at the wrong pair. */
export function assertStableIds(previous: ReadonlyArray<{ id: string; trackerPairId: string; displayName: string }>, ids: ReadonlyMap<string, string>): void {
  const moved = previous.filter((pair) => !pair.trackerPairId.startsWith('unmapped:') && ids.get(pair.id) !== pair.trackerPairId)
    .map((pair) => `${pair.displayName}: ${pair.trackerPairId} → ${ids.get(pair.id) ?? 'none'}`);
  if (moved.length) throw new Error(`Pair ids changed; nothing was written. Move GVGPlanner's saved teams, builds and rosters to the new ids first, `
    + `then delete data/normalized/structured-pairs.json and import again.\n  ${moved.join('\n  ')}`);
}

const clean = (name: string) => name.replace(/\s+/g, ' ').trim();
const plain = (name: string) => clean(name).replaceAll('’', "'");

/** "Hop  (New Year's 2027)" / "Arc Suit Kieran" without the trainer's plain name; brackets go when they are around all of it. */
function outfit(verbose: string, name: string): string {
  const rest = clean(plain(verbose).replace(name, ''));
  return /^\([^()]*\)$/.test(rest) ? rest.slice(1, -1) : rest;
}

export function buildPairCatalog(pairs: readonly StructuredPair[], tables: CatalogTables): CatalogPair[] {
  const trainers = index(tables.trainers, 'trainerId');
  const trainerBases = index(tables.trainerBases, 'id');
  const identity = identityLookup(tables);
  const typeName = (id: number) => POKEMON_TYPES.find(([typeId]) => typeId === id)?.[1] ?? '';
  return pairs.filter((pair) => !pair.trackerPairId.startsWith('unmapped:')).map((pair) => {
    const trainer = trainers.get(pair.id)!;
    const { base, release } = identity(trainer);
    const [dexNumber, ...pokemonNumber] = pair.trackerPairId.split('|');
    const verbose = plain(pair.trainerName);
    const own = plain(tables.trainerNames[String(trainerBases.get(String(trainer.trainerBaseId))?.trainerNameId)] ?? '');
    // A trainer under another name (Clive, Bellelba) is a trainer of its own, not an outfit.
    const trainerName = own && ` ${verbose} `.includes(` ${own} `) ? own : verbose;
    const themes = pair.teamSkills.map((skill) => plain(skill.theme)).filter((theme, i, all) => all.indexOf(theme) === i);
    const kinds = new Set(pair.forms?.map((form) => form.kind));
    return {
      trainerId: pair.id, dexNumber: dexNumber!, trainerName, trainerAlt: outfit(verbose, trainerName),
      pokemonNumber: pokemonNumber.join('|'), pokemonName: plain(tables.monsterNames[String(base?.monsterNameId)] ?? pair.pokemonName),
      pokemonGender: ({ 1: '♂', 2: '♀' } as Record<string, string>)[String(base?.gender)] ?? '',
      pokemonForm: [...(kinds.has('mega') ? ['Mega Evolution'] : []), ...(kinds.has('tera') ? ['Terastallization'] : [])],
      pokemonType: typeName(pair.typeId), pokemonWeak: typeName(pair.weaknessTypeId),
      syncPairRole: ROLES[pair.roleId] ?? '', syncPairRoleEX: pair.exRoleId === null ? '' : ROLES[pair.exRoleId] ?? '',
      syncPairSuperawakening: Boolean(pair.superawakening), syncPairRarity: String(pair.rarity), releaseDate: release,
      syncPairRegion: themes.find((theme) => REGIONS.includes(theme)) ?? '', themes,
      scoutMethod: Number(trainer.scoutMethod), exclusivity: Number(trainer.exclusivity),
    };
  });
}
