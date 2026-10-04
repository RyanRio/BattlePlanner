import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { buildStats, statAtLevel } from '../src/engine/stats.js';

test('interpolates the seven source stat breakpoints exactly like PoMaTools', () => {
  const values = [10, 39, 66, 176, 200, 224, 296];
  assert.deepEqual([1, 30, 45, 100, 120, 140, 200].map((level) => statAtLevel(values, level)), values);
  assert.equal(statAtLevel(values, 80), Math.floor(66 + (176 - 66) * 35 / 55));
});

test('level, potential, and 6-star EX rarity all contribute to final stats', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const pair = data.pairs.find((candidate) => candidate.displayName === 'Sygna Suit  Ball Guy & Electrode')!;
  assert.equal(buildStats(pair, 140, 0, false).specialAttack, 472);
  assert.equal(buildStats(pair, 200, 0, false).specialAttack, 628);
  assert.equal(buildStats(pair, 200, 0, true).specialAttack, 708);
  assert.equal(buildStats(pair, 200, 20, true).specialAttack, 708);
});
