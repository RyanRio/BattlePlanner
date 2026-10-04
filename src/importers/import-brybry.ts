import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { BRYBRY_FILES, localStructuredFilename } from './brybry-sources.js';
import { normalizeStructuredPairs, type Dataset } from './structured-brybry.js';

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
const trackerModulePath = resolve(root, '../GauntletPlanner/SyncPairsTracker/js/syncpairs.js');
const trackerModule = await import(pathToFileURL(trackerModulePath).href) as {
  SYNCPAIRS: Array<{
    dexNumber: string;
    pokemonNumber: string;
    internalTrainerName: string;
    internalPokemonName: string;
  }>;
};
const trackerIdsByActors = new Map(trackerModule.SYNCPAIRS.map((pair) => [
  `${pair.internalTrainerName}|${pair.internalPokemonName}`,
  `${pair.dexNumber}|${pair.pokemonNumber}`,
]));
const pairs = normalizeStructuredPairs(dataset, sourceVersion, trackerIdsByActors).sort((a, b) => a.displayName.localeCompare(b.displayName));
const report = {
  generatedAt: new Date().toISOString(), sourceVersion, pairCount: pairs.length,
  moveCount: pairs.reduce((sum, pair) => sum + pair.moves.length, 0),
  syncMoveCount: pairs.filter((pair) => pair.syncMove).length,
  missingMoveNames: pairs.flatMap((pair) => pair.moves).filter((move) => move.name.startsWith('Move ')).length,
  missingPokemonNames: pairs.filter((pair) => pair.pokemonName.startsWith('Monster ')).length,
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'structured-pairs.json'), `${JSON.stringify({ schemaVersion: 2, pairs }, null, 2)}\n`);
await writeFile(join(output, 'structured-import-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
