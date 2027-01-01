// What an attack is worth to the ones after it (src/search/follow-ups.ts): rebuffs stay on the enemies until the stage falls.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { startSession, type Builds, type SessionSetup } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { damageAfter, startAfter, type FollowUp } from '../src/search/follow-ups.js';
import { playOrder, searchRotation, type RotationSearchOptions } from '../src/search/rotation-search.js';
import { enemyTurnLimits } from '../src/search/turn-order.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const FLYING = 10, sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
const setupOf = (team: string[]): SessionSetup => ({ lookup, opponentCount: 3, weaknessTypeId: FLYING, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false,
  builds: team.map((id) => { const pair = pairs.find((p) => p.trackerPairId === id)!; return { pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: pair.superawakening ? 5 : 0, selectedGridCellIds: [], isEx: true, exRoleUnlocked: pair.exRoleId !== null, gear: { attack: 0, specialAttack: 0 } }; }) as unknown as Builds,
  enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] } });
// Anniversary 2026 Blue has no rebuff of his own. Arc Suit Ethan lowers Flying Type Rebuff on entry.
const BLUE = '065|0149', ETHAN = '075|0249|2', LUCAS = '145|0483|2', PAXTON = '258|0500';
const options: RotationSearchOptions = { maxActions: 9, beamWidth: 3, tries: 60, openings: false, enemyTurns: enemyTurnLimits(1) };
const next = setupOf([BLUE, LUCAS, PAXTON]), found = searchRotation(startSession(next), options);
const followUp: FollowUp = { setup: next, actions: found.steps.map((step) => step.action), options };
const withRebuff = (ranks: number) => startSession({ ...next, enemy: { ...next.enemy, typeRebuffRanks: ranks ? { [FLYING]: -ranks } : {} } });

test('a follow-up does more with the rebuff an attack left, and the same as when it is played on those enemies', () => {
  const after = damageAfter([followUp]), none = [0, 0, 0];
  assert.ok(Math.abs(after(withRebuff(0), none) - sum(found.perEnemy)) < 1);
  const [one, three] = [after(withRebuff(1), none), after(withRebuff(3), none)];
  assert.ok(one > after(withRebuff(0), none) * 1.1 && three > one);
  assert.ok(Math.abs(one - sum(playOrder(startSession(startAfter(next, withRebuff(1))), followUp.actions, options).perEnemy)) < 1);
  // Two in a row: the second gets what the first adds as well.
  assert.ok(damageAfter([followUp, followUp])(withRebuff(1), none) >= 2 * one);
});

test('only damage up to the HP that is left counts, and nothing on an enemy that is down', () => {
  const after = damageAfter([followUp], { enemyHp: [1000, 1000, 1000] });
  assert.equal(after(withRebuff(0), [0, 400, 1000]), 1600);
  const down = startSession({ ...next, faintedEnemies: ['enemy-2'] });
  assert.ok(damageAfter([followUp], { enemyWeights: [0, 1, 0] })(down, [0, 0, 0]) === 0);
});

test('a search that counts the follow-up finds an opener with which both attacks together do at least as much', () => {
  const start = startSession(setupOf([BLUE, ETHAN, LUCAS])), leaves = damageAfter([followUp]);
  const plain = searchRotation(start, options), counted = searchRotation(start, { ...options, leaves, from: [plain.steps.map((step) => step.action)] });
  const both = (result: typeof plain) => sum(result.perEnemy) + leaves(result.session, result.perEnemy);
  assert.ok(both(counted) >= both(plain) - 1);
  assert.ok(Math.abs(counted.total - both(counted)) < 1);
  assert.ok(counted.session.enemies.every((enemy) => enemy.typeRebuffRanks[FLYING]! < 0));
});
