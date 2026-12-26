import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { PlannerAction, PlannerBattleState } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { ActionDamageContext } from '../src/engine/action-damage.js';
import { applyAction, initialBattleState } from '../src/engine/battle-state.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
import { readMoveText } from '../src/engine/move-text.js';
import { recalculateStartingSyncBuffs } from '../src/engine/recalculate-sync-buffs.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const blue = pairs.find((pair) => pair.id === '10021400000')!;
const move = blue.moves.find((own) => own.name === 'Unrivaled Giga Impact')!;
const gigaImpact = decodeMoveBattleEffects(move, blue.id);
const start = (syncBuffRanks: number, syncCountdown = 9): PlannerBattleState => {
  const state = initialBattleState([blue.id, 'ally']);
  Object.assign(state.pairStates[blue.id]!, { syncsUsed: 1, actionsTaken: 1, transformed: true });
  return { ...state, enforceGauge: false, syncBuffRanks, syncCountdown };
};

test('Unrivaled Giga Impact takes one off the sync countdown per sync buff, up to nine, besides the action itself', () => {
  assert.deepEqual(gigaImpact.firstUseEffects, [{ kind: 'reduce-sync-countdown-per-sync-buff', max: 9 }]);
  assert.deepEqual(readMoveText(move.description).unread, []);
  for (const [buffs, left] of [[0, 8], [1, 7], [3, 5], [7, 1], [8, 0], [12, 0]] as const)
    assert.equal(applyAction(start(buffs), gigaImpact).syncCountdown, left, `${buffs} sync buffs`);
  assert.equal(applyAction(start(12, 20), gigaImpact).syncCountdown, 10, 'nine at most');
});

test('a second use, after an MP refresh, only takes the action itself off', () => {
  const after = applyAction(start(3), gigaImpact);
  after.syncCountdown = 9;
  after.pairStates[blue.id]!.remainingUses[gigaImpact.id] = 1;
  assert.equal(applyAction(after, gigaImpact).syncCountdown, 8);
});

test('without a stated maximum the sentence stays unread', () => {
  const text = readMoveText('The more the user’s sync buff is raised, the more its sync move countdown is reduced.');
  assert.deepEqual(text.effects, []);
  assert.equal(text.unread.length, 1);
});

test('other starting sync buffs change the countdown from Giga Impact to the next sync, as in a fresh run', () => {
  const other: PlannerAction = { id: 'other', label: 'Other', actorPairId: 'ally', kind: 'move', gaugeCost: 0, effects: [] };
  const sync: PlannerAction = { ...other, id: 'sync', kind: 'sync' };
  const run = (buffs: number) => {
    const initial = start(buffs);
    let current = initial;
    const history = [other, gigaImpact, other, other, sync, other].map((action) => {
      const before = current;
      // The sync is recorded as played, also where the countdown would not have allowed it.
      current = applyAction(action.kind === 'sync' ? { ...before, syncCountdown: 0 } : before, action);
      return { action, before, after: current, enemiesBefore: [], targetId: null, calculatedDamage: 0, range: null, rolls: [], perEnemy: [] };
    });
    return { initial, current, history };
  };
  const countdowns = (result: ReturnType<typeof run>) => [...result.history.flatMap((turn) => [turn.before.syncCountdown, turn.after.syncCountdown]), result.current.syncCountdown];
  for (const from of [0, 2, 5, 9]) for (const to of [0, 2, 5, 9]) {
    const recorded = run(from);
    assert.deepEqual(countdowns(recalculateStartingSyncBuffs(recorded.initial, recorded.current, recorded.history, to, {} as ActionDamageContext) as ReturnType<typeof run>),
      countdowns(run(to)), `${from} to ${to}`);
  }
});
