// npm.cmd run import:brybry — the sync pairs, from Brybry's copy of the game data (npm.cmd run fetch:brybry downloads it).
// Writes data/normalized/structured-pairs.json (moves, passives, stats, Superawakening, in-battle forms), pair-forms.json,
// pair-catalog.json (the pair list GVGPlanner's catalog is built from) and structured-import-report.json.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StructuredPair } from '../domain/structured-pair.js';
import { BRYBRY_FILES, localStructuredFilename } from './brybry-sources.js';
import { buildGameForms, maxMoveIds } from './game-forms.js';
import { assertStableIds, assignTrackerIds, buildPairCatalog, type CatalogTables, type TrackerPair } from './pair-catalog.js';
import { pairLuckyCookies } from './lucky-cookies.js';
import { withInBattleMoves, withPairForms } from './pair-forms.js';
import { resolvePassiveName, type TextResources } from './resolve-text.js';
import { mapMove, normalizeStructuredPairs, type Dataset } from './structured-brybry.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const input = join(root, 'data/raw/brybry-structured');
const output = join(root, 'data/normalized');
const dataset: Dataset = {};

for (const remotePath of BRYBRY_FILES) {
  const text = await readFile(join(input, localStructuredFilename(remotePath)), 'utf8').catch(() => {
    throw new Error(`Missing ${remotePath}. Run npm.cmd run fetch:brybry first.`);
  });
  const json = JSON.parse(text) as { entries?: Record<string, unknown>[] } | Record<string, string>;
  const key = remotePath.split('/').at(-1)!.replace(/_en\.json$|\.json$/g, '');
  dataset[key] = 'entries' in json && Array.isArray(json.entries) ? json.entries : json as Record<string, string>;
}
const rows = (name: string) => dataset[name] as Record<string, unknown>[];
const names = (name: string) => dataset[name] as Record<string, string>;

const sourceVersion = String(rows('version_release_dates')[0]?.version ?? 'unknown');
const trackerDataPath = resolve(root, '../GauntletPlanner/SyncPairsTracker/js/syncpairs.json');
const tracker = (JSON.parse(await readFile(trackerDataPath, 'utf8')) as {
  SYNCPAIRS: Array<TrackerPair & { trainerName: string; trainerAlt?: string; pokemonName: string }>;
}).SYNCPAIRS;

const tables: CatalogTables = {
  trainers: rows('Trainer'), trainerBases: rows('TrainerBase'), monsters: rows('Monster'), monsterBases: rows('MonsterBase'),
  evolutions: rows('MonsterEvolution'), schedules: rows('Schedule'), monsterNames: names('monster_name'), trainerNames: names('trainer_name'),
};
const found = normalizeStructuredPairs(dataset, sourceVersion);
const { ids, derived } = assignTrackerIds(tracker, new Set(found.map((pair) => pair.id)), tables);
const previous = await readFile(join(output, 'structured-pairs.json'), 'utf8')
  .then((text) => (JSON.parse(text) as { pairs: StructuredPair[] }).pairs, () => []);
assertStableIds(previous, ids);

const named = found.map((pair) => ({ ...pair, trackerPairId: ids.get(pair.id) ?? pair.trackerPairId }))
  .sort((a, b) => a.displayName.localeCompare(b.displayName));
const forms = buildGameForms(named, { ...tables, variations: rows('MonsterVariation'), enhancements: rows('MonsterEnhancement'), formNames: names('monster_form') });
const texts: TextResources = {
  digits: rows('MoveAndPassiveSkillDigit'), numberNames: names('passive_skill_and_move_number'), tagNames: names('tag_name_with_prepositions'), moveNames: names('move_name'),
  passiveNames: names('passive_skill_name'), passiveNameParts: names('passive_skill_name_parts'),
  passiveDescriptions: names('passive_skill_description'), passiveDescriptionParts: names('passive_skill_description_parts'),
};
const cookies = pairLuckyCookies(rows('PotentialItem'), rows('PotentialLot'), (id) => resolvePassiveName(id, texts), names('potential_item_name'));
const maxMoves = maxMoveIds(named, { evolutions: tables.evolutions, variations: rows('MonsterVariation') });
const pairs = withInBattleMoves(withPairForms(named, forms), forms, (id) => mapMove(id, dataset)).map((pair) => {
  const luckyCookies = cookies.get(pair.trainerId);
  const max = maxMoves.get(pair.id)?.map((id) => mapMove(id, dataset) ?? (() => { throw new Error(`${pair.displayName}: no max move ${id}.`); })());
  return { ...pair, ...(max ? { maxMoves: max } : {}), ...(luckyCookies ? { luckyCookies } : {}) };
});
const catalog = buildPairCatalog(pairs, tables);

const imported = new Set(pairs.map((pair) => pair.trainerId));
const report = {
  generatedAt: new Date().toISOString(), sourceVersion, pairCount: pairs.length,
  moveCount: pairs.reduce((sum, pair) => sum + pair.moves.length, 0),
  maxMovePairCount: pairs.filter((pair) => pair.maxMoves).length,
  syncMoveCount: pairs.filter((pair) => pair.syncMove).length,
  superawakeningCount: pairs.filter((pair) => pair.superawakening).length,
  luckyCookiePairCount: pairs.filter((pair) => pair.luckyCookies).length,
  formPairCount: Object.keys(forms.pairs).length,
  missingMoveNames: pairs.flatMap((pair) => pair.moves).filter((move) => move.name === `Move ${move.id}`).length,
  missingPokemonNames: pairs.filter((pair) => pair.pokemonName.startsWith('Monster ')).length,
  // Identity: pairs whose id is worked out because SyncPairsTracker does not list them yet, pairs with no single tracker
  // entry, and tracker pairs our source data does not have yet.
  derivedTrackerIds: pairs.filter((pair) => derived.includes(pair.id)).map((pair) => `${pair.trackerPairId} ${pair.displayName} (${pair.trainerId})`),
  unmappedPairs: pairs.filter((pair) => pair.trackerPairId.startsWith('unmapped:')).map((pair) => `${pair.displayName} (${pair.trainerId})`),
  trackerPairsWithoutData: tracker.filter((pair) => !imported.has(pair.trainerId))
    .map((pair) => `${pair.dexNumber}|${pair.pokemonNumber} ${pair.trainerName}${pair.trainerAlt ? ` (${pair.trainerAlt})` : ''} & ${pair.pokemonName}`),
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'structured-pairs.json'), `${JSON.stringify({ schemaVersion: 2, pairs }, null, 2)}\n`);
await writeFile(join(output, 'pair-forms.json'), `${JSON.stringify(forms, null, 2)}\n`);
await writeFile(join(output, 'pair-catalog.json'), `${JSON.stringify({ schemaVersion: 1, sourceVersion })
  .slice(0, -1)},"pairs":[\n${catalog.map((pair) => JSON.stringify(pair)).join(',\n')}\n]}\n`);
await writeFile(join(output, 'structured-import-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
