import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { parseBrybrySheet } from '../src/importers/brybry-sheet.js';

const fixture = resolve('data/raw/brybry-duos/Arc Suit Cynthia & Garchomp.txt');

test('imports forms, stats, moves, passives, sync move, and grid', async () => {
  const pair = parseBrybrySheet(await readFile(fixture, 'utf8'), fixture);
  assert.equal(pair.displayName, 'Arc Suit Cynthia & Garchomp');
  assert.equal(pair.trainerName, 'Arc Suit Cynthia');
  assert.deepEqual(pair.pokemonNames, ['Garchomp']);
  assert.equal(pair.type, 'ground');
  assert.equal(pair.weakness, 'ice');
  assert.equal(pair.forms.length, 2);
  assert.equal(pair.forms[0]?.stats.fiveStar.attack, 510);
  assert.equal(pair.forms[1]?.stats.fiveStarPlus.attack, 605);
  assert.equal(pair.forms[0]?.passiveSkills[0]?.name, 'Earth Myth');
  const earthquake = pair.forms[0]?.moves.find((move) => move.name === 'Almighty Rending Earthquake');
  assert.deepEqual(earthquake?.power, { min: 250, max: 300 });
  assert.equal(earthquake?.gauge, 2);
  assert.equal(pair.syncMove?.name, 'Cataclysmic Divine\nEarthquake');
  assert.deepEqual(pair.syncMove?.power, { min: 300, max: 360 });
  assert.ok(pair.gridNodeCount > 0);
});

test('preserves unsupported source conditions as text', async () => {
  const pair = parseBrybrySheet(await readFile(fixture, 'utf8'), fixture);
  const move = pair.forms[0]?.moves.find((candidate) => candidate.name === 'Almighty Rending Earthquake');
  assert.match(move?.description ?? '', /Activation Condition:/);
  assert.ok(pair.warnings.some((warning) => warning.code === 'source-placeholder'));
});
