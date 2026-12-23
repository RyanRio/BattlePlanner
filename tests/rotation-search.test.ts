import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { startSession, type BattleSession, type Builds } from '../src/engine/battle-session.js';
import { hasMove, resolveVariableGaugeAction } from '../src/engine/battle-state.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { moveActive } from '../src/engine/move-activation.js';
import { readMoveText } from '../src/engine/move-text.js';
import { DAMAGE_CAP, replay, rotationMoves, searchRotation } from '../src/search/rotation-search.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));

const RED = '084|0025|2', HILBERT = '067|0642', BLUE = '065|0145', JULIANA = '224|1024', BALL_GUY = '165|0101', KIERAN = '234|1019|2';
// The gym's grids. Red's second one is the way to both Head Start cells.
const RED_HEAD_START = [70, 69, 68, 67, 72, 75, 74, 80, 81];
const GRIDS: Record<string, number[]> = {
  [RED]: [84, 85, 50, 49, 48, 47, 52, 55, 61, 18, 89, 39, 43, 88, 87, 86, 58, 22, 27, 10, 14, 51, 9],
  [HILBERT]: [108, 111, 114, 110, 147, 115, 116, 119, 120, 146, 126, 127, 129, 132, 131, 121, 113, 117],
  [BLUE]: [146, 111, 110, 112, 115, 147, 131, 130, 132, 135, 109, 144, 133, 129, 148, 149],
  [JULIANA]: [36, 38, 45, 47, 22, 32, 34, 25, 23, 24, 8, 44, 26, 9, 35, 6, 7],
  [BALL_GUY]: [6, 34, 36, 39, 40, 14, 18, 20, 17, 23, 25, 28, 9],
  [KIERAN]: [48, 49, 18, 30, 32, 37, 38, 20, 25, 41, 51, 50],
};
const ELECTRIC = 4, GRASS = 5, SUPER_POWERED_3 = 13016403;

function start(team: string[], weaknessTypeId: number, grids: Record<string, number[]> = {}, enemy = {}): BattleSession {
  const builds = team.map((id): PairBuildSelection => {
    const pair = pairs.find((p) => p.trackerPairId === id)!;
    const base = Math.floor(pair.grid[0]!.cellId / 1000) * 1000;
    return { pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: pair.superawakening ? 5 : 0, luckySkillId: SUPER_POWERED_3,
      selectedGridCellIds: (grids[id] ?? GRIDS[id]!).map((cell) => base + cell), isEx: true, exRoleUnlocked: pair.exRoleId !== null,
      gear: { attack: 0, specialAttack: 100, moveDamagePercent: 20, syncDamagePercent: 20 } } as PairBuildSelection;
  }) as Builds;
  return startSession({ builds, lookup, opponentCount: 3, weaknessTypeId, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigations: { defense: 0.5, specialDefense: 0.5 }, ...enemy } });
}
const pairId = (id: string) => pairs.find((p) => p.trackerPairId === id)!.id;
const withCountdown = (s: BattleSession, syncCountdown: number): BattleSession => ({ ...s, battle: { ...s.battle, syncCountdown } });

/** Plays [pair, move name or "sync", ally] steps. A sync that comes before the engine's countdown allows is let through. */
function play(session: BattleSession, steps: Array<[string, string, string?]>): BattleSession {
  return steps.reduce((s, [who, name, ally]) => {
    const action = s.actions.find((a) => a.actorPairId === pairId(who) && (name === 'sync' ? a.kind === 'sync' : a.label.split(' →')[0] === name)
      && (!ally || a.targetPairId === pairId(ally)) && hasMove(s.battle, a));
    assert.ok(action, `${name} is available`);
    return replay(name === 'sync' ? withCountdown(s, 0) : s, [action.variableGauge ? resolveVariableGaugeAction(action, action.variableGauge.maximum) : action]);
  }, session);
}
const lastHit = (s: BattleSession) => s.history.at(-1)!.perEnemy[0]!.range;
const total = (s: BattleSession) => [0, 1].map((end) => s.history.reduce((sum, turn) => sum + turn.perEnemy.reduce((t, hit) => t + hit.range[end]!, 0), 0));

const OPENER: Array<[string, string, string?]> = [[BLUE, 'Discharge'], [RED, 'I Better Go!'], [BLUE, 'sync'], [HILBERT, 'Midsummer Wildbolt Storm'],
  [RED, 'The Original Thunder'], [BLUE, 'Glory of Leadership!'], [RED, 'sync'], [HILBERT, 'A Path to Victory!', RED], [RED, 'Glorious Thunder']];
const REPEAT: Array<[string, string, string?]> = [[JULIANA, 'sync'], [HILBERT, 'Midsummer Wildbolt Storm'], [RED, 'The Original Thunder'], [RED, 'sync'],
  [HILBERT, 'A Path to Victory!', RED], [JULIANA, 'Rainbow Jewel Tera Starstorm'], [RED, 'sync'], [RED, 'Glorious Thunder']];

test('electric opener: Glorious Thunder does about the 2.8M per opponent Ryan sees without supereffective', () => {
  const [low, high] = lastHit(play(start([RED, HILBERT, BLUE], GRASS), OPENER));
  assert.ok(low! < 2_800_000 && high! > 2_800_000, `${low}-${high}`);
});

test('electric repeat: about 6.8M per opponent with No. 5\'s supereffective bonus, and the run total matches the recorded 28.6-30.9M', () => {
  const s = play(start([JULIANA, HILBERT, RED], ELECTRIC, {}, { damageRules: [{ kind: 'super-effective-power-bonus', additive: 0.5 }] }), REPEAT);
  const [low, high] = lastHit(s);
  assert.ok(low! < 6_800_000 && high! > 6_800_000, `${low}-${high}`);
  const [least, most] = total(s);
  assert.ok(least! < 30_900_000 && most! > 28_600_000, `${least}-${most}`);
});

test('a move that replaces another is only there after it, and a buddy move only once its condition holds', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS, { [RED]: RED_HEAD_START });
  const move = (name: string) => s.actions.find((a) => a.label.split(' →')[0] === name)!;
  assert.equal(moveActive(s, move('Glorious Thunder')), false);
  assert.throws(() => replay(s, [move('Glorious Thunder')]), /not available/);
  assert.equal(moveActive(s, move('Almighty Syrup Bomb')), false);
  const synced = play(s, [[RED, 'The Original Thunder'], [RED, 'sync']]);
  assert.equal(moveActive(synced, move('Glorious Thunder')), true);
  assert.equal(moveActive(synced, move('Almighty Syrup Bomb')), true);
});

test('Head Start and The Original Thunder bring Red\'s sync up as the second action', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS, { [RED]: RED_HEAD_START });
  const thunder = s.actions.find((a) => a.label === 'The Original Thunder')!;
  assert.ok(rotationMoves(replay(s, [thunder])).some((a) => a.kind === 'sync' && a.actorPairId === pairId(RED)));
});

test('a Multi EX lowers its type\'s rebuff on the first sync only, after its own damage', () => {
  const once = play(start([BALL_GUY, KIERAN, RED], GRASS), [[KIERAN, 'sync']]);
  assert.equal(once.enemies[0]!.typeRebuffRanks[GRASS], -1);
  assert.equal(play(once, [[KIERAN, 'sync']]).enemies[0]!.typeRebuffRanks[GRASS], -1);
});

test('the search respects countdown, uses, gauge and the damage cap, and replays to the same damage', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS, { [RED]: RED_HEAD_START });
  const found = searchRotation(s, { maxActions: 6, beamWidth: 12, starts: 2, tries: 300, maxGauge: 8 });
  assert.ok(found.steps.length <= 6 && found.gauge <= 8);
  assert.ok(found.steps.every((step) => step.damage.every((damage) => damage <= DAMAGE_CAP)));
  assert.equal(found.session.history.length, found.steps.length);
  assert.ok(found.session.battle.syncBuffRanks > 0, 'it syncs');
  const again = searchRotation(s, { maxActions: 6, beamWidth: 12, starts: 2, tries: 300, maxGauge: 8 });
  assert.deepEqual(again.steps.map((step) => step.action.id), found.steps.map((step) => step.action.id));
  const total = found.session.history.reduce((sum, turn) => sum + turn.perEnemy.reduce((t, hit) => t + hit.rolls!.reduce((n, r) => n + Math.min(DAMAGE_CAP, r.damage), 0) / hit.rolls!.length, 0), 0);
  assert.ok(Math.abs(total - found.total) < 1);
});

test('move text: a sentence about stats that no pattern covers completely is reported, not applied', () => {
  const read = readMoveText('Never misses. Lowers the target’s Sp. Def by six stat ranks. Raises the user’s Attack by one stat rank while nobody is looking.');
  assert.equal(read.unread.length, 1);
  assert.equal(read.effects.length, 0);
  assert.match(read.unread[0]!, /nobody is looking/);
});
