import assert from 'node:assert/strict';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { importGvgSnapshotMember, importSyncPairsTrackerRoster } from '../src/importers/roster.js';

const pair = {
  trackerPairId: '999|0152',
  grid: [
    { cellId: 1, requiredMoveLevel: 1 },
    { cellId: 2, requiredMoveLevel: 2 },
    { cellId: 3, requiredMoveLevel: 3 },
  ],
} as StructuredPair;

test('decodes SyncPairsTracker move level and gates grid cells', () => {
  const roster = importSyncPairsTrackerRoster({ '999|0152': '1|1|0|000|0|0' }, [pair]);
  assert.equal(roster.pairs[0]?.moveLevel, 2);
  assert.equal(roster.pairs[0]?.isEx, true);
  assert.deepEqual(roster.pairs[0]?.availableGridCellIds, [1, 2]);
});

test('accepts GVG snapshot pairs without reinterpreting their move level', () => {
  const roster = importGvgSnapshotMember({ displayName: 'Ryan', pairs: [{ pairId: '999|0152', syncLevel: 3, isEx: false }] }, [pair]);
  assert.equal(roster.owner, 'Ryan');
  assert.equal(roster.pairs[0]?.moveLevel, 3);
  assert.deepEqual(roster.pairs[0]?.availableGridCellIds, [1, 2, 3]);
});
