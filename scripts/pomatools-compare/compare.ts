// npx tsx scripts/pomatools-compare/compare.ts <recorded.json> — compares recorded PoMaTools attacks with this engine.
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../../src/domain/structured-pair.js';
import { evaluateRecordedAttack, type RecordedCase } from '../../src/development/pomatools-comparison.js';
import { loadMechanicsCatalog } from '../../src/engine/load-mechanics.js';

const file = process.argv[2];
if (!file) throw new Error('Pass the JSON recorded with scripts/pomatools-compare/collect.js.');
const cases = JSON.parse(await readFile(file, 'utf8')) as RecordedCase[];
const { pairs } = JSON.parse(await readFile('data/normalized/structured-pairs.json', 'utf8')) as { pairs: StructuredPair[] };
const byId = new Map(pairs.map((pair) => [pair.id, pair]));
const mechanics = await loadMechanicsCatalog('data/normalized/mechanics-catalog.json');

for (const withPassives of [false, true]) {
  let total = 0, equal = 0, close = 0, missing = 0;
  const differences = new Map<string, string>();
  for (const recorded of cases) for (const attack of (withPassives ? recorded.P : recorded.F) ?? []) {
    const result = evaluateRecordedAttack(recorded, attack, byId, mechanics, withPassives);
    if (!result) { missing++; continue; }
    total++;
    const [min, max] = [result.damage.rolls[0]!.damage, result.damage.rolls.at(-1)!.damage];
    if (min === attack[10] && max === attack[11]) { equal++; continue; }
    if (Math.abs(max / attack[11] - 1) < 0.01) { close++; continue; }
    const key = `${result.pair} | ${result.move}`;
    if (!differences.has(key)) differences.set(key, `ours ${min}-${max} (power ${result.damage.movePower}, attack ${result.damage.attack}, env ${result.damage.environmentMultiplier.toFixed(3)}); `
      + `PoMaTools ${attack[10]}-${attack[11]} (power ${attack[2]}, attack ${attack[3]}, env ${attack[5]})${result.exact ? '; WE CALL THIS EXACT' : ''}`);
  }
  console.log(`\n${withPassives ? 'With passives' : 'Base formula only'}: ${equal} of ${total} identical, ${close} more within 1%, ${differences.size} attacks differ, ${missing} not in local data.`);
  for (const [key, text] of differences) console.log(`- ${key}: ${text}`);
}
