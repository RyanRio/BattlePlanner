import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StructuredPair } from '../domain/structured-pair.js';
import { parseBrybrySheet } from './brybry-sheet.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sheetDirectory = join(root, 'data/raw/brybry-duos');
const outputDirectory = join(root, 'data/normalized');
const key = (value: string): string => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

const sheets = await Promise.all((await readdir(sheetDirectory)).filter((name) => name.endsWith('.txt')).map(async (filename) =>
  parseBrybrySheet(await readFile(join(sheetDirectory, filename), 'utf8'), filename)));
const structured = JSON.parse(await readFile(join(outputDirectory, 'structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
const sheetsByName = new Map(sheets.map((pair) => [key(pair.displayName), pair]));

const unmatchedStructured: string[] = [];
const statMismatches: Array<{ pair: string; stat: string; sheet: number; structured: number }> = [];
const movePowerMismatches: Array<{ pair: string; move: string; sheet: number; structured: number }> = [];
let matched = 0;
let comparedMoves = 0;

for (const pair of structured.pairs) {
  const sheet = sheetsByName.get(key(pair.displayName));
  if (!sheet) {
    unmatchedStructured.push(pair.displayName);
    continue;
  }
  matched++;
  const form = sheet.forms[0];
  if (form) {
    for (const stat of ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed'] as const) {
      if (form.stats.fiveStar[stat] !== pair.stats.maxLevel[stat]) {
        statMismatches.push({ pair: pair.displayName, stat, sheet: form.stats.fiveStar[stat], structured: pair.stats.maxLevel[stat] });
      }
    }
    const movesByName = new Map(form.moves.map((move) => [key(move.name), move]));
    for (const move of pair.moves) {
      const sheetMove = movesByName.get(key(move.name));
      if (!sheetMove?.power) continue;
      comparedMoves++;
      if (sheetMove.power.min !== move.basePower) {
        movePowerMismatches.push({ pair: pair.displayName, move: move.name, sheet: sheetMove.power.min, structured: move.basePower });
      }
    }
  }
}

const structuredNames = new Set(structured.pairs.map((pair) => key(pair.displayName)));
const report = {
  generatedAt: new Date().toISOString(),
  structuredPairs: structured.pairs.length,
  sheets: sheets.length,
  matched,
  unmatchedStructured,
  unmatchedSheets: sheets.filter((pair) => !structuredNames.has(key(pair.displayName))).map((pair) => pair.displayName),
  comparedMoves,
  statMismatches,
  movePowerMismatches,
};
await writeFile(join(outputDirectory, 'source-reconciliation.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  structuredPairs: report.structuredPairs, sheets: report.sheets, matched,
  unmatchedStructured: unmatchedStructured.length, unmatchedSheets: report.unmatchedSheets.length,
  comparedMoves, statMismatches: statMismatches.length, movePowerMismatches: movePowerMismatches.length,
}, null, 2));
