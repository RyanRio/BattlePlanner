import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRYBRY_FILES, localStructuredFilename } from './brybry-sources.js';
import { addEarlyTrackerIds, normalizeStructuredPairs, type Dataset } from './structured-brybry.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const input = join(root, 'data/raw/brybry-structured');
const output = join(root, 'data/normalized');
const dataset: Dataset = {};

for (const remotePath of BRYBRY_FILES) {
  const json = JSON.parse(await readFile(join(input, localStructuredFilename(remotePath)), 'utf8')) as { entries?: Record<string, unknown>[] } | Record<string, string>;
  const key = remotePath.split('/').at(-1)!.replace(/_en\.json$|\.json$/g, '');
  dataset[key] = 'entries' in json && Array.isArray(json.entries) ? json.entries : json as Record<string, string>;
}

const versions = dataset.version_release_dates as Record<string, unknown>[];
const sourceVersion = String(versions[0]?.version ?? 'unknown');
const trackerDataPath = resolve(root, '../GauntletPlanner/SyncPairsTracker/js/syncpairs.json');
const trackerModule = JSON.parse(await readFile(trackerDataPath, 'utf8')) as {
  SYNCPAIRS: Array<{ trainerId: string; dexNumber: string; pokemonNumber: string; trainerName: string; trainerAlt?: string; pokemonName: string }>;
};
// SyncPairsTracker's canonical id (GVGPlanner's pair identity) by game trainer id; a trainer id with several tracker
// entries (player pairs) stays unmapped rather than guessed.
const trackerByTrainer = new Map<string, string[]>();
for (const pair of trackerModule.SYNCPAIRS) trackerByTrainer.set(pair.trainerId, [...(trackerByTrainer.get(pair.trainerId) ?? []), `${pair.dexNumber}|${pair.pokemonNumber}`]);
const trackerIdsByTrainer = new Map([...trackerByTrainer].filter(([, ids]) => ids.length === 1).map(([trainerId, ids]) => [trainerId, ids[0]!]));
// Datamined pairs SyncPairsTracker does not list yet, with the id its numbering gives. Its own entry wins once it exists.
const early = JSON.parse(await readFile(join(root, 'config/early-tracker-ids.json'), 'utf8')) as Record<string, string>;
const earlyTrackerIds = addEarlyTrackerIds(trackerIdsByTrainer, early);
const pairs = normalizeStructuredPairs(dataset, sourceVersion, trackerIdsByTrainer).sort((a, b) => a.displayName.localeCompare(b.displayName));
const imported = new Set(pairs.map((pair) => pair.trainerId));
const report = {
  generatedAt: new Date().toISOString(), sourceVersion, pairCount: pairs.length,
  moveCount: pairs.reduce((sum, pair) => sum + pair.moves.length, 0),
  syncMoveCount: pairs.filter((pair) => pair.syncMove).length,
  missingMoveNames: pairs.flatMap((pair) => pair.moves).filter((move) => move.name === `Move ${move.id}`).length,
  missingPokemonNames: pairs.filter((pair) => pair.pokemonName.startsWith('Monster ')).length,
  // Identity: pairs with no single SyncPairsTracker entry, and tracker pairs our source data does not have yet.
  unmappedPairs: pairs.filter((pair) => pair.trackerPairId.startsWith('unmapped:')).map((pair) => `${pair.displayName} (${pair.trainerId})`),
  earlyTrackerIds: pairs.filter((pair) => earlyTrackerIds.includes(pair.trainerId)).map((pair) => `${pair.trackerPairId} ${pair.displayName} (${pair.trainerId})`),
  trackerPairsWithoutData: trackerModule.SYNCPAIRS.filter((pair) => !imported.has(pair.trainerId))
    .map((pair) => `${pair.dexNumber}|${pair.pokemonNumber} ${pair.trainerName}${pair.trainerAlt ? ` (${pair.trainerAlt})` : ''} & ${pair.pokemonName}`),
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'structured-pairs.json'), `${JSON.stringify({ schemaVersion: 2, pairs }, null, 2)}\n`);
await writeFile(join(output, 'structured-import-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
