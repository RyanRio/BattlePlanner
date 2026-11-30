import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
import { applyAction, initialBattleState, resolveVariableGaugeAction } from '../src/engine/battle-state.js';

const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };

test('Brilliant Diamond Roar of Time reduces countdown by nine once and grants four team Next ranks', () => {
  const lucas = data.pairs.find(pair => pair.id === '10162900000')!;
  const move = lucas.moves.find(move => move.name === 'Brilliant Diamond Roar of Time')!;
  const action = decodeMoveBattleEffects(move, lucas.id);
  assert.deepEqual(action.firstUseEffects, [{ kind: 'reduce-sync-countdown', ranks: 9 }]);
  assert.deepEqual(action.effects, [
    { kind: 'grant-next', next: 'physical', ranks: 4, target: 'all-allies' },
    { kind: 'grant-next', next: 'special', ranks: 4, target: 'all-allies' },
  ]);
  const initial = initialBattleState([lucas.id, 'dawn', 'drayton']);
  initial.pairStates[lucas.id]!.syncsUsed = 1;
  initial.pairStates[lucas.id]!.actionsTaken = 1;
  const after = applyAction(initial, action);
  assert.equal(after.syncCountdown, 0);
  assert.equal(initial.syncCountdown, 9);
  for (const pair of Object.values(after.pairStates)) {
    assert.equal(pair.physicalMovesUpNext, 4);
    assert.equal(pair.specialMovesUpNext, 4);
  }
  const restored = structuredClone(after);
  restored.syncCountdown = 9;
  restored.pairStates[lucas.id]!.remainingUses[action.id] = 1;
  const second = applyAction(restored, action);
  assert.equal(second.syncCountdown, 8, 'a later use only receives the normal action countdown tick');
  assert.equal(second.pairStates.dawn!.specialMovesUpNext, 8);
});

test('decodes Meteor Quick Attack countdown and team Next effects from structured parameters', () => {
  const gloria = data.pairs.find((pair) => pair.displayName.includes('Anniversary 2025') && pair.pokemonName === 'Cinderace')!;
  const action = decodeMoveBattleEffects(gloria.moves.find((move) => move.name === 'Meteor Quick Attack')!, gloria.id);
  assert.deepEqual(action.effects, [
    { kind: 'reduce-sync-countdown', ranks: 3 },
    { kind: 'grant-next', next: 'physical', ranks: 2, target: 'all-allies' },
    { kind: 'grant-next', next: 'special', ranks: 2, target: 'all-allies' },
  ]);
});

test('Get Excited uses the selected gauge for team critical rate while always maximizing offenses', () => {
  const gloria = data.pairs.find((pair) => pair.displayName.includes('Anniversary 2025') && pair.pokemonName === 'Cinderace')!;
  const action = decodeMoveBattleEffects(gloria.moves.find((move) => move.name === 'Get Excited!')!, gloria.id);
  assert.deepEqual(action.variableGauge, { minimum: 0, maximum: 3, scaledEffects: [
    { kind: 'raise-stat', stat: 'criticalRate', ranksPerGauge: 1, target: 'all-allies' },
  ] });
  const resolved = resolveVariableGaugeAction(action, 2);
  assert.equal(resolved.gaugeCost, 2);
  let state = initialBattleState([gloria.id, 'florian', 'ball']); state = { ...state, enforceGauge: true };
  state = applyAction(state, resolved);
  for (const pairId of [gloria.id, 'florian', 'ball']) {
    assert.equal(state.pairStates[pairId]?.attackRank, 6);
    assert.equal(state.pairStates[pairId]?.specialAttackRank, 6);
    assert.equal(state.pairStates[pairId]?.criticalRateRank, 2);
  }
  assert.equal(state.moveGauge, 4);
});

test('decodes Paldea Analysis as Special Moves Up Next plus a circle', () => {
  const drayton = data.pairs.find((pair) => pair.displayName === 'Drayton & Archaludon')!;
  const action = decodeMoveBattleEffects(drayton.moves.find((move) => move.name === 'Paldea Analysis')!, drayton.id);
  assert.deepEqual(action.effects, [
    { kind: 'grant-next', next: 'special', ranks: 1, target: 'all-allies' },
    { kind: 'apply-field', field: { kind: 'circle', id: 'Paldea Circle (Special)', side: 'allies', remainingActions: null } },
  ]);
});

test('decodes SS Ball Guy ally countdown and targeted offensive buffs', () => {
  const ballGuy = data.pairs.find((pair) => pair.displayName === 'Sygna Suit  Ball Guy & Electrode')!;
  const action = decodeMoveBattleEffects(
    ballGuy.moves.find((move) => move.name === 'Remarka-ball Fireworks!')!,
    ballGuy.id,
    'florian',
  );
  assert.equal(action.targetPairId, 'florian');
  assert.deepEqual(action.effects, [
    { kind: 'reduce-sync-countdown', ranks: 1 },
    { kind: 'raise-stat', stat: 'specialAttack', ranks: 4, target: { pairId: 'florian' } },
    { kind: 'raise-stat', stat: 'criticalRate', ranks: 3, target: { pairId: 'florian' } },
  ]);
});

test('decodes SS Ball Guy buddy move as EX Grassy Terrain', () => {
  const ballGuy = data.pairs.find((pair) => pair.displayName === 'Sygna Suit  Ball Guy & Electrode')!;
  const action = decodeMoveBattleEffects(ballGuy.moves.find((move) => move.name === 'Buddy Chloroblast')!, ballGuy.id);
  assert.ok(action.firstUseEffects?.some((effect) => effect.kind === 'apply-field' && effect.field.id === 'Grassy Terrain'
    && effect.field.variant === 'ex' && effect.field.baseDurationSeconds === 50));
  assert.ok(!action.effects.some((effect) => effect.kind === 'apply-field'));
});
