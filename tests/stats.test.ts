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

test('6-star EX includes 20/20 potential, so it adds the same 40 once', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const pair = data.pairs.find((candidate) => candidate.displayName === 'Sygna Suit  Ball Guy & Electrode')!;
  assert.equal(buildStats(pair, 140, 0, false).specialAttack, 472);
  assert.equal(buildStats(pair, 200, 0, false).specialAttack, 628);
  assert.equal(buildStats(pair, 200, 0, true).specialAttack, 668);
  assert.equal(buildStats(pair, 200, 20, false).specialAttack, 668);
  assert.equal(buildStats(pair, 200, 20, true).specialAttack, 668);
  // Ryan's gear screen (2026-12-24): Red at level 200 with EX and EX role, without the gear's bonus.
  const red = data.pairs.find((candidate) => candidate.trackerPairId === '084|0025|2')!;
  assert.deepEqual(buildStats(red, 200, 20, true, { exRoleUnlocked: true }), { hp: 1023, attack: 448, defense: 274, specialAttack: 484, specialDefense: 275, speed: 483 });
  // The same screen: Hilbert at level 180.
  const hilbert = data.pairs.find((candidate) => candidate.trackerPairId === '067|0642')!;
  assert.deepEqual(buildStats(hilbert, 180, 20, true, { exRoleUnlocked: true }), { hp: 930, attack: 495, defense: 286, specialAttack: 515, specialDefense: 305, speed: 463 });
});
