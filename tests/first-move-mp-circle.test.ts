import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { advanceBattleTime, applyActionWithTeamTriggers, applyActionWithTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

const restoreDescription = 'Restores one MP of the user\u2019s move the first time that move is successful each battle.';
const extensionDescription = 'Extends the duration of Paldea Circle (Special) when Paldea Circle (Special) is applied to the allied field of play.';
const restore = decodeKnownDamagePassive({ id: 16021201, name: '1st Move: Restore MP 1', description: restoreDescription, childIds: [] });
const extension = decodeKnownDamagePassive({ id: 19061003, name: 'Paldea C (Spec) Extension 3', description: extensionDescription, childIds: [] });
const move: PlannerAction = { id: '101@ally', actorPairId: 'a', label: 'Limited move', kind: 'move', maximumUses: 3, gaugeCost: 0, effects: [] };

test('first-success MP and matching circle duration decode complete clauses and rank variants', () => {
  assert.deepEqual(restore, [{ kind: 'first-move-mp-restore', amount: 1, usesPerBattle: 1 }]);
  assert.deepEqual(extension, [{ kind: 'field-duration-extension', field: 'Paldea Circle (Special)', seconds: 30 }]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 16021202, name: '1st Move: Restore MP 2', childIds: [],
    description: restoreDescription.replace('one MP', 'two MP') }), [{ kind: 'first-move-mp-restore', amount: 2, usesPerBattle: 1 }]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 19061005, name: 'Paldea C (Spec) Extension 5', childIds: [],
    description: extensionDescription }), [{ kind: 'field-duration-extension', field: 'Paldea Circle (Special)', seconds: 50 }]);
  for (const description of [restoreDescription + ' Raises Attack.', restoreDescription.replace('successful', 'used'),
    extensionDescription + ' Raises Attack.', extensionDescription.replace('when Paldea', 'when Sinnoh')]) {
    const decoded = decodeKnownDamagePassive({ id: 999, name: 'Paldea C (Spec) Extension 3', description, childIds: [] });
    assert.ok(decoded.some(m => m.kind === 'unsupported'), description);
  }
});

test('MP restoration waits for success, happens once per move and actor, and resets per battle', () => {
  const initial = initialBattleState(['a', 'b']);
  const missed = applyActionWithTriggers(initial, { ...move, successful: false }, restore);
  assert.equal(missed.pairStates.a!.remainingUses['101'], 2);
  assert.equal(missed.pairStates.a!.firstMoveMpRestoreUsed, undefined);
  const first = applyActionWithTriggers(missed, move, restore);
  assert.equal(first.pairStates.a!.remainingUses['101'], 2);
  assert.equal(first.pairStates.a!.firstMoveMpRestoreUsed?.length, 1);
  const repeated = applyActionWithTriggers(first, { ...move, id: '101@other' }, restore);
  assert.equal(repeated.pairStates.a!.remainingUses['101'], 1);
  assert.equal(first.pairStates.a!.remainingUses['101'], 2, 'snapshots remain immutable');
  const otherMove = applyActionWithTriggers(repeated, { ...move, id: '102', kind: 'trainer-move' }, restore);
  assert.equal(otherMove.pairStates.a!.remainingUses['102'], 3);
  assert.equal(repeated.pairStates.a!.firstMoveMpRestoreUsed?.length, 1);
  const otherActor = applyActionWithTriggers(otherMove, { ...move, actorPairId: 'b' }, restore);
  assert.equal(otherActor.pairStates.b!.remainingUses['101'], 3);
  assert.equal(applyActionWithTriggers(initialBattleState(['a']), move, restore).pairStates.a!.remainingUses['101'], 3);
  assert.equal(initial.pairStates.a!.firstMoveMpRestoreUsed, undefined);
});

test('MP restoration preserves move binding, caps, duplicate protection and selected refresh outcomes', () => {
  const bound = [{ kind: 'first-move-mp-restore', amount: 2, usesPerBattle: 1, moveId: 101 } as const];
  const initial = initialBattleState(['a']);
  const other = applyActionWithTriggers(initial, { ...move, id: '102' }, bound);
  assert.equal(other.pairStates.a!.remainingUses['102'], 2);
  const capped = applyActionWithTriggers(other, move, [...bound, ...bound]);
  assert.equal(capped.pairStates.a!.remainingUses['101'], 3);
  assert.equal(capped.pairStates.a!.firstMoveMpRestoreUsed?.length, 1);
  const refresh = [...restore, { kind: 'mp-refresh', trigger: 'move-success', target: 'self', amount: 1, chance: 0.5 } as const];
  const once = applyActionWithTriggers(initial, move, refresh);
  assert.equal(applyActionWithTriggers(once, move, refresh).pairStates.a!.remainingUses['101'], 2);
  assert.equal(applyActionWithTriggers(once, { ...move, selectedOutcomeIds: ['101@ally:mp-refresh:1'] }, refresh).pairStates.a!.remainingUses['101'], 3);
  const unlimitedMove = { ...move };
  delete unlimitedMove.maximumUses;
  const unlimited = applyActionWithTriggers(initial, unlimitedMove, restore);
  assert.equal(unlimited.pairStates.a!.firstMoveMpRestoreUsed, undefined);
});

test('Paldea special circle gains 30 seconds on each allied application, including another actor', () => {
  const mechanics = new Map([['a', extension]]);
  const action: PlannerAction = { id: 'circle', actorPairId: 'b', label: 'Circle', kind: 'trainer-move', gaugeCost: 0,
    effects: [{ kind: 'apply-field', field: { kind: 'circle', id: 'Paldea Circle (Special)', side: 'allies', baseDurationSeconds: 45, remainingActions: null } }] };
  const initial = initialBattleState(['a', 'b']);
  const first = applyActionWithTeamTriggers(initial, action, mechanics, []);
  assert.equal(first.fields[0]!.totalDurationSeconds, 75);
  assert.equal(first.fields[0]!.extensionSeconds, 30);
  const reapplied = applyActionWithTeamTriggers(advanceBattleTime(first, 10), action, mechanics, []);
  assert.equal(reapplied.fields.length, 1);
  assert.equal(reapplied.fields[0]!.remainingDurationSeconds, 75);
  for (const [id, side] of [['Paldea Circle (Physical)', 'allies'], ['Paldea Circle (Special)', 'opponents']] as const) {
    const negative = { ...action, effects: [{ kind: 'apply-field' as const, field: { kind: 'circle' as const, id, side, baseDurationSeconds: 45, remainingActions: null } }] };
    assert.equal(applyActionWithTeamTriggers(initial, negative, mechanics, []).fields[0]!.totalDurationSeconds, 45);
  }
  assert.equal(applyActionWithTeamTriggers(initial, action, new Map(), []).fields[0]!.totalDurationSeconds, 45);
});

test('first-success MP mechanic language validates parameters', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify(restore)), restore);
  for (const change of [{ amount: 0 }, { amount: 1.5 }, { amount: 7 }, { usesPerBattle: 2 }, { moveId: -1 }, { chance: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...restore[0], ...change }])));
  }
});
