import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { applyAction, initialBattleState } from '../src/engine/battle-state.js';
import { createSyncAction, syncDamageMultiplier, syncTargetCount } from '../src/engine/ex-roles.js';

const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const get = (name: string) => data.pairs.find((pair) => pair.displayName === name)!;

test('Florian EX Strike and Support EX Role combine AoE with two first-sync buffs', () => {
  const pair = get('Florian  (Anniversary 2026) & Ogerpon');
  const action = createSyncAction(pair, { isEx: true, exRoleUnlocked: true });
  assert.equal(syncTargetCount(action, 3), 3);
  const ready = { ...initialBattleState([pair.id]), syncCountdown: 0 };
  assert.equal(applyAction(ready, action).syncBuffRanks, 2);
});

test('Urbain EX Strike and Tech EX Role combine AoE with the tech multiplier', () => {
  const action = createSyncAction(get('Urbain & Meganium'), { isEx: true, exRoleUnlocked: true });
  assert.equal(syncTargetCount(action, 3), 3);
  assert.equal(syncDamageMultiplier(action), 1.5);
});

test('SS Ball Guy Field EX and Sprint EX Role set Grassy Terrain and reset countdown to six', () => {
  const pair = get('Sygna Suit  Ball Guy & Electrode');
  const action = createSyncAction(pair, { isEx: true, exRoleUnlocked: true });
  const state = applyAction({ ...initialBattleState([pair.id]), syncCountdown: 0 }, action);
  assert.equal(state.syncCountdown, 6);
  assert.equal(state.fields[0]?.id, 'Grassy Terrain');
  assert.equal(state.fields[0]?.variant, 'normal');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 100);
});
