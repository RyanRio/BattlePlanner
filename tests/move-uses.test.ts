import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { usesAroundSync } from '../src/engine/move-uses.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const uses = (id: string, name: string, moveLevel = 5, selectedGridCellIds: number[] = []) => {
  const pair = pairs.find((p) => p.trackerPairId === id)!;
  const move = [...pair.moves, ...(pair.inBattleMoves ?? []).map((entry) => entry.move)].find((m) => m.name === name)!;
  return usesAroundSync({ pair, level: 200, potential: 20, moveLevel, superawakeningLevel: 0, selectedGridCellIds, isEx: true, exRoleUnlocked: pair.exRoleId !== null,
    gear: { attack: 0, specialAttack: 0 } } as unknown as PairBuildSelection, lookup, move.id);
};

test('a move is used as often as its MP allows, and without a limit when it has none', () => {
  assert.equal(uses('002|0095|2', 'Almighty Stone Edge', 3), 1);
  assert.equal(uses('002|0095|2', 'Almighty Rock Slide', 3), Infinity);
});

test('MP that the pair\'s sync move or the move itself certainly gives back counts', () => {
  // A free grid cell from 4/5 restores the buddy move.
  assert.equal(uses('002|0095|2', 'Almighty Stone Edge', 4), 2);
  assert.equal(uses('066|0244', 'Entrapping Blaze Flare Blitz', 1), 2);
  // Each use spends one of three Lum Berries for its own MP; the sync move gives one more.
  assert.equal(uses('219|0196', 'Psychic Light of Dawn', 1), 5);
});

test('The Original Thunder counts once and Glorious Thunder once after it, also with the MP cell for I Better Go!', () => {
  // The shortest way to the cell, which is the last one.
  for (const cells of [[], [4, 6, 35, 38, 41, 45, 44, 47, 52, 55, 54, 60].map((cell) => 1036500000 + cell)]) {
    assert.equal(uses('084|0025|2', 'The Original Thunder', 5, cells), 1);
    assert.equal(uses('084|0025|2', 'Glorious Thunder', 5, cells), 1);
  }
});

test('a move that comes with the sync move counts after it: Florian & Ogerpon\'s only Tera form is the one it takes', () => {
  assert.equal(uses('225|1017', 'Green Jasper Tera Blast', 1), 1);
});
