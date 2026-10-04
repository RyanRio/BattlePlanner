import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import { searchActionSequences } from '../src/search/sequence-search.js';

test('sequence search values countdown acceleration by the sync it enables inside the horizon', () => {
  const actions: PlannerAction[] = [
    { id: 'quick', label: 'Countdown quickener', actorPairId: 'a', kind: 'trainer-move', gaugeCost: 0, maximumUses: 1,
      effects: [{ kind: 'reduce-sync-countdown', ranks: 2 }] },
    { id: 'filler', label: 'Filler', actorPairId: 'b', kind: 'move', gaugeCost: 0, effects: [] },
    { id: 'sync', label: 'Sync', actorPairId: 'a', kind: 'sync', gaugeCost: 0, effects: [] },
  ];
  const result = searchActionSequences(initialBattleState(['a', 'b']), actions, new Map(),
    (state) => state.syncBuffRanks, { maxActions: 8, beamWidth: 100 });
  assert.equal(result.score, 1);
  assert.equal(result.actions.at(-1)?.id, 'sync');
  assert.ok(result.actions.some((action) => action.id === 'quick'));
});

test('sequence search can optimize accumulated damage rather than only the final snapshot', () => {
  const actions: PlannerAction[] = [
    { id: 'hit', label: 'Hit', actorPairId: 'a', kind: 'move', damageCategory: 'physical', gaugeCost: 0, maximumUses: 1, effects: [] },
    { id: 'setup', label: 'Setup', actorPairId: 'a', kind: 'trainer-move', gaugeCost: 0, maximumUses: 1,
      effects: [{ kind: 'grant-next', next: 'physical', ranks: 1, target: 'self' }] },
  ];
  const result = searchActionSequences(initialBattleState(['a']), actions, new Map(), () => 0, {
    maxActions: 2,
    scoreTransition: (before, action, _after, accumulated) => accumulated + (action.id === 'hit'
      ? 100 * (1 + (before.pairStates.a?.physicalMovesUpNext ?? 0) * 0.4) : 0),
  });
  assert.deepEqual(result.actions.map((action) => action.id), ['setup', 'hit']);
  assert.equal(result.score, 140);
});
