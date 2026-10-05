import assert from 'node:assert/strict';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { loadMechanicsSelection, selectMechanicsPairs } from '../src/development/mechanics-selection.js';

const pairs = [
  { id: 'dawn', trackerPairId: '094|0484', displayName: 'Dawn  (Champion) & Palkia' },
  { id: 'lucas', trackerPairId: '145|0483|2', displayName: 'Lucas  (Champion) & Dialga' },
  { id: 'base-lucas', trackerPairId: '145|0483', displayName: 'Lucas & Dialga' },
  { id: 'drayton', trackerPairId: '245|1018', displayName: 'Drayton & Archaludon' },
] as StructuredPair[];

test('explicit selection resolves champion aliases and keeps tracker variants distinct', () => {
  const selected = selectMechanicsPairs(['Neo Champion Dawn', 'NC Lucas', 'Drayton'], pairs);
  assert.deepEqual(selected.significantPairs.map((pair) => pair.pairId), ['094|0484', '145|0483|2', '245|1018']);
  const reordered = selectMechanicsPairs(['245|1018', 'lucas', 'Dawn (Champion) & Palkia', 'NC Dawn'], pairs);
  assert.equal(reordered.id, selected.id);
  assert.deepEqual(reordered.significantPairs, selected.significantPairs);
});

test('unknown and ambiguous names fail instead of silently selecting another variant', () => {
  assert.throws(() => selectMechanicsPairs(['Neo Champion Unknown'], pairs), /Unknown pair/);
  assert.throws(() => selectMechanicsPairs([], pairs), /at least one/);
  assert.throws(() => selectMechanicsPairs(['Drayton'], [...pairs,
    { ...pairs[3]!, id: 'variant', trackerPairId: 'other', displayName: 'Drayton & Other' }]), /Ambiguous pair/);
});

test('explicit selection rejects conflicting GVG scope without reading files or credentials', async () => {
  await assert.rejects(loadMechanicsSelection('missing', 'missing', { pairs: ['Drayton'], snapshot: 'missing' }), /cannot be combined/);
  await assert.rejects(loadMechanicsSelection('missing', 'missing', { pairs: ['Drayton'], gymId: 'gym' }), /cannot be combined/);
});
