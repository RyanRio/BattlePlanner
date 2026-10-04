import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NormalizedPair } from '../domain/pair.js';
import { parseBrybrySheet } from './brybry-sheet.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const inputDirectory = resolve(process.argv[2] ?? join(projectRoot, 'data/raw/brybry-duos'));
const outputDirectory = resolve(process.argv[3] ?? join(projectRoot, 'data/normalized'));

await mkdir(outputDirectory, { recursive: true });
const filenames = (await readdir(inputDirectory)).filter((name) => name.endsWith('.txt')).sort();
const pairs: NormalizedPair[] = [];
for (const filename of filenames) {
  const content = await readFile(join(inputDirectory, filename), 'utf8');
  pairs.push(parseBrybrySheet(content, filename));
}

const warningCounts = Object.fromEntries([...new Set(pairs.flatMap((pair) => pair.warnings.map((warning) => warning.code)))]
  .sort().map((code) => [code, pairs.filter((pair) => pair.warnings.some((warning) => warning.code === code)).length]));
const report = {
  generatedAt: new Date().toISOString(),
  inputDirectory,
  pairCount: pairs.length,
  formCount: pairs.reduce((count, pair) => count + pair.forms.length, 0),
  moveCount: pairs.reduce((count, pair) => count + pair.forms.reduce((sum, form) => sum + form.moves.length, 0), 0),
  passiveCount: pairs.reduce((count, pair) => count + pair.forms.reduce((sum, form) => sum + form.passiveSkills.length, 0), 0),
  syncMoveCount: pairs.filter((pair) => pair.syncMove).length,
  warningCounts,
};

await writeFile(join(outputDirectory, 'pairs.json'), `${JSON.stringify({ schemaVersion: 1, pairs }, null, 2)}\n`);
await writeFile(join(outputDirectory, 'import-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
