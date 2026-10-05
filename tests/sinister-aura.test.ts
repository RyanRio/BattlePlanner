import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { initialBattleState, applyTeamEntryMechanics, applyActionWithTriggers } from '../src/engine/battle-state.js';

const description = 'Reduces the user\u2019s sync move countdown by one the first time it enters a battle each battle. Raises the user\u2019s critical-hit rate by three stat ranks the first time it enters a battle each battle.';
const decode = (text = description, childIds: number[] = [], name = 'Sinister Aura') =>
  decodeKnownDamagePassive({ id: 15012801, name, description: text, childIds });

test('Sinister Aura preserves both complete entry clauses and fixed ranks', () => {
  assert.deepEqual(decode(), [
    { kind: 'countdown-reduction', trigger: 'entry', ranks: 1, sourceName: 'Sinister Aura' },
    { kind: 'entry-self-stat', stat: 'criticalRate', ranks: 3 },
  ]);
  assert.deepEqual(decode(description.replaceAll('\u2019', "'")), decode());
  assert.equal(decode(description, [], 'Unrelated name').length, 2);
});

test('Sinister Aura entry reduces countdown and caps only the owner critical rate', () => {
  const initial = initialBattleState(['user', 'ally']);
  initial.syncCountdown = 9;
  initial.pairStates.user!.criticalRateRank = 1;
  const state = applyTeamEntryMechanics(initial, [{ pairId: 'user', themes: [], mechanics: decode() }]);
  assert.equal(state.syncCountdown, 8);
  assert.equal(state.pairStates.user!.criticalRateRank, 3);
  assert.equal(state.pairStates.ally!.criticalRateRank, 0);
  assert.equal(state.pairStates.user!.speedRank, 0);
  const zero = initialBattleState(['user']);
  zero.syncCountdown = 0;
  assert.equal(applyTeamEntryMechanics(zero, [{ pairId: 'user', themes: [], mechanics: decode() }]).syncCountdown, 0);
});

test('Sinister Aura stacks countdown contributions from independent owners', () => {
  const initial = initialBattleState(['user', 'ally', 'other']);
  initial.syncCountdown = 9;
  const state = applyTeamEntryMechanics(initial, ['user', 'ally'].map(pairId => ({ pairId, themes: [], mechanics: decode() })));
  assert.equal(state.syncCountdown, 7);
  assert.equal(state.pairStates.user!.criticalRateRank, 3);
  assert.equal(state.pairStates.ally!.criticalRateRank, 3);
  assert.equal(state.pairStates.other!.criticalRateRank, 0);
});

test('Sinister Aura does not activate without mechanics or retrigger on actions', () => {
  const inactive = initialBattleState(['user', 'ally']);
  inactive.syncCountdown = 9;
  const state = applyTeamEntryMechanics(inactive, [{ pairId: 'user', themes: [], mechanics: [] }]);
  assert.equal(state.syncCountdown, 9);
  assert.equal(state.pairStates.user!.criticalRateRank, 0);
  for (const kind of ['move', 'trainer-move', 'sync'] as const) {
    const initial = initialBattleState(['user', 'ally']);
    initial.syncCountdown = 0;
    const action = { id: 'action', label: 'Action', actorPairId: 'user', kind, gaugeCost: 0, effects: [] };
    assert.deepEqual(applyActionWithTriggers(initial, action, decode()),
      applyActionWithTriggers(initialBattleStateWithZeroCountdown(), action, []));
  }
});

function initialBattleStateWithZeroCountdown() {
  const state = initialBattleState(['user', 'ally']);
  state.syncCountdown = 0;
  return state;
}

test('Sinister Aura rejects incomplete, altered and additional semantics', () => {
  for (const text of [
    description.split('. ')[0] + '.',
    description.split('. ')[1]!,
    description.replace('by one', 'by two'),
    description.replace('by three', 'by two'),
    description.replace('user\u2019s critical-hit', 'allied sync pairs\u2019 critical-hit'),
    description.replaceAll('the first time it enters a battle each battle', 'when its move is successful'),
    description.replaceAll('the first time it enters a battle each battle', 'when it enters a battle'),
    description.replace('Raises', 'Has a chance of raising'),
    description + ' Restores one MP.',
  ]) assert.equal(decode(text)[0]?.kind, 'unsupported', text);
  assert.equal(decode(description, [123])[0]?.kind, 'unsupported');
});
