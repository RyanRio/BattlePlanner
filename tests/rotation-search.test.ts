import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { startSession, type BattleSession, type Builds, type SessionSetup } from '../src/engine/battle-session.js';
import { hasMove, resolveVariableGaugeAction } from '../src/engine/battle-state.js';
import { connectedGridCells, validateGridSelection } from '../src/engine/grid.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { moveActive } from '../src/engine/move-activation.js';
import { readMoveText } from '../src/engine/move-text.js';
import { changeGrid, countdownCells, fillGrid, freeCellsOff, searchRotationAndGrids } from '../src/search/rotation-builds.js';
import { keepsUp, lookAt, screenTeams, setupFirst } from '../src/search/screen-teams.js';
import { DAMAGE_CAP, orderValue, randomNumbers, replay, rotationMoves, searchRotation, type RotationStep } from '../src/search/rotation-search.js';
import { enemyTurnLimits } from '../src/search/turn-order.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));

const RED = '084|0025|2', HILBERT = '067|0642', BLUE = '065|0145', JULIANA = '224|1024', BALL_GUY = '165|0101', KIERAN = '234|1019|2';
// Red, Blue and Juliana: Ryan's grids and lucky skills (2026-12-24), read from pictures. Hilbert, Ball Guy and Kieran: the gym's.
const GRIDS: Record<string, number[]> = {
  [RED]: [84, 85, 18, 38, 40, 45, 46, 48, 50, 52, 53, 55, 61, 66, 69, 70, 77, 78, 80, 81, 82, 83],
  [HILBERT]: [108, 111, 114, 110, 147, 115, 116, 119, 120, 146, 126, 127, 129, 132, 131, 121, 113, 117],
  [BLUE]: [148, 149, 106, 108, 131, 133, 135, 143, 144, 145, 146, 147],
  [JULIANA]: [6, 7, 25, 28, 29, 33, 35, 37, 38, 45, 47, 49],
  [BALL_GUY]: [6, 34, 36, 39, 40, 14, 18, 20, 17, 23, 25, 28, 9],
  [KIERAN]: [7, 8, 9, 48, 49, 18, 30, 32, 37, 38, 20, 25, 41, 51, 50],
};
const ELECTRIC = 4, GRASS = 5, SUPER_POWERED_3 = 13016403, HEAD_START_1 = 15010101, ADRENALINE_1 = 15010301;
const LUCKY: Record<string, number> = { [RED]: HEAD_START_1, [BLUE]: HEAD_START_1, [HILBERT]: HEAD_START_1, [JULIANA]: ADRENALINE_1 };
// The gear of Ryan's video: on Electric pairs 20% on moves against paralyzed targets, 4% on sync moves in Electric Terrain.
const gearOf = (pair: StructuredPair) => pair.teamSkills.some((skill) => skill.theme === 'Electric') || pair.typeId === GRASS
  ? { attack: 0, specialAttack: 100, moveDamagePercent: 20, syncDamagePercent: 4 } : { attack: 0, specialAttack: 0 };

function setupOf(team: string[], weaknessTypeId: number, enemy = {}): SessionSetup {
  const builds = team.map((id): PairBuildSelection => {
    const pair = pairs.find((p) => p.trackerPairId === id)!;
    const base = Math.floor(pair.grid[0]!.cellId / 1000) * 1000;
    return { pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: pair.superawakening ? 5 : 0, luckySkillId: LUCKY[id] ?? SUPER_POWERED_3,
      selectedGridCellIds: GRIDS[id]!.map((cell) => base + cell), isEx: true, exRoleUnlocked: pair.exRoleId !== null,
      gear: gearOf(pair) } as PairBuildSelection;
  }) as Builds;
  return { builds, lookup, opponentCount: 3, weaknessTypeId, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigations: { defense: 0.5, specialDefense: 0.5 }, ...enemy } };
}
const start = (team: string[], weaknessTypeId: number, enemy = {}) => startSession(setupOf(team, weaknessTypeId, enemy));
const pairId = (id: string) => pairs.find((p) => p.trackerPairId === id)!.id;

/** Plays [pair, move name or "sync", ally] steps; a sync the countdown doesn't allow yet throws. */
function play(session: BattleSession, steps: Array<[string, string, string?]>): BattleSession {
  return steps.reduce((s, [who, name, ally]) => {
    const action = s.actions.find((a) => a.actorPairId === pairId(who) && (name === 'sync' ? a.kind === 'sync' : a.label.split(' →')[0] === name)
      && (!ally || a.targetPairId === pairId(ally)) && hasMove(s.battle, a));
    assert.ok(action, `${name} is available`);
    return replay(s, [action.variableGauge ? resolveVariableGaugeAction(action, action.variableGauge.maximum) : action]);
  }, session);
}
const lastHit = (s: BattleSession) => s.history.at(-1)!.perEnemy[0]!.range;
const total = (s: BattleSession) => [0, 1].map((end) => s.history.reduce((sum, turn) => sum + turn.perEnemy.reduce((t, hit) => t + hit.range[end]!, 0), 0));

const OPENER: Array<[string, string, string?]> = [[BLUE, 'Discharge'], [RED, 'I Better Go!'], [BLUE, 'sync'], [HILBERT, 'Midsummer Wildbolt Storm'],
  [RED, 'The Original Thunder'], [BLUE, 'Glory of Leadership!'], [RED, 'sync'], [HILBERT, 'A Path to Victory!', RED], [RED, 'Glorious Thunder']];
// Ryan uses A Path to Victory! a second time when its MP comes back (30% chance), otherwise Stellar Shine! fills that place.
const BEFORE_LAST_SYNC: Array<[string, string, string?]> = [[JULIANA, 'sync'], [HILBERT, 'Midsummer Wildbolt Storm'], [RED, 'The Original Thunder'], [RED, 'sync'],
  [HILBERT, 'A Path to Victory!', RED], [JULIANA, 'Rainbow Jewel Tera Starstorm']];
const LAST_SYNC: Array<[string, string, string?]> = [[RED, 'sync'], [RED, 'Glorious Thunder']];
const REPEAT = [...BEFORE_LAST_SYNC, [JULIANA, 'Stellar Shine!'] as [string, string], ...LAST_SYNC];
/** What the opener leaves on the enemies for the next runs: Blue's Electric rebuff (Ryan, 2026-12-24). */
const AFTER_OPENER = { typeRebuffRanks: { [ELECTRIC]: -2 } };
/** Ryan's repeat run also had the 50% cheer. */
const CHEER = { damageRules: [{ kind: 'cheer', additive: 0.5 }] };

test('electric opener: Glorious Thunder does about the 2.8M per opponent Ryan sees without supereffective', () => {
  const s = play(start([RED, HILBERT, BLUE], GRASS), OPENER);
  const [low, high] = lastHit(s);
  assert.ok(low! < 2_800_000 && high! > 2_800_000, `${low}-${high}`);
  assert.deepEqual(s.enemies.map((e) => e.typeRebuffRanks), Array(3).fill(AFTER_OPENER.typeRebuffRanks));
});

// Ryan's video shows 6,661,245 / 6,867,262 / 6,798,589 without supereffective (rolls 97, 100 and 99%). The engine is still 10% below that;
// see docs/OPEN-QUESTIONS.md. This holds the known part: the rebuff left by the opener, the cheer and the second A Path to Victory!.
test('electric repeat: the opener\'s rebuff, the cheer and a second A Path to Victory! bring Glorious Thunder to 6.2M without supereffective', () => {
  const fresh = lastHit(play(start([JULIANA, HILBERT, RED], GRASS), REPEAT));
  const s = play(start([JULIANA, HILBERT, RED], GRASS, { ...AFTER_OPENER, ...CHEER }), BEFORE_LAST_SYNC);
  assert.ok(Math.abs(lastHit(play(start([JULIANA, HILBERT, RED], GRASS, AFTER_OPENER), REPEAT))[1]! / fresh[1]! - 1.5) < 0.001);
  const refreshed = structuredClone(s);
  Object.assign(refreshed.battle.pairStates[pairId(HILBERT)]!, { remainingUses: {}, actionUses: {} });
  const done = play(refreshed, [[HILBERT, 'A Path to Victory!', RED], ...LAST_SYNC]);
  assert.equal(done.battle.syncBuffRanks, 6);
  assert.ok(lastHit(done)[1]! > 6_150_000 && lastHit(done)[1]! < 6_250_000, String(lastHit(done)));
});

test('with No. 5\'s supereffective bonus the opener matches the recorded 24.8-29.6M', () => {
  const bonus = { damageRules: [{ kind: 'super-effective-power-bonus', additive: 0.5 }] };
  const [low, high] = total(play(start([RED, HILBERT, BLUE], ELECTRIC, bonus), OPENER));
  assert.ok(low! < 29_600_000 && high! > 24_800_000, `${low}-${high}`);
});

test('the first sync is ready when Ryan uses it: after two actions in the opener, at once in the repeat', () => {
  assert.equal(start([RED, HILBERT, BLUE], GRASS).battle.syncCountdown, 2);
  assert.equal(start([JULIANA, HILBERT, RED], GRASS).battle.syncCountdown, 0);
});

test('a move that replaces another is only there after it, and a buddy move only once its condition holds', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS);
  const move = (name: string) => s.actions.find((a) => a.label.split(' →')[0] === name)!;
  assert.equal(moveActive(s, move('Glorious Thunder')), false);
  assert.throws(() => replay(s, [move('Glorious Thunder')]), /not available/);
  assert.equal(moveActive(s, move('Almighty Syrup Bomb')), false);
  const synced = play(s, [[RED, 'The Original Thunder'], [RED, 'sync']]);
  assert.equal(moveActive(synced, move('Glorious Thunder')), true);
  assert.equal(moveActive(synced, move('Almighty Syrup Bomb')), true);
});

test('The Original Thunder is gone once used, even with MP given back, and only Glorious Thunder is left', () => {
  const s = start([RED, HILBERT, BLUE], GRASS), named = (name: string) => s.actions.find((a) => a.label === name)!;
  const original = named('The Original Thunder'), glorious = named('Glorious Thunder');
  assert.deepEqual([hasMove(s.battle, original), hasMove(s.battle, glorious)], [true, false]);
  const used = play(s, [[RED, 'I Better Go!'], [RED, 'The Original Thunder']]);
  used.battle.pairStates[pairId(RED)]!.remainingUses[original.id] = 1;
  assert.deepEqual([hasMove(used.battle, original), hasMove(used.battle, glorious)], [false, true]);
  assert.equal(moveActive(used, original), false);
  assert.throws(() => replay(used, [original]), /not available/);
});

test('an order that runs out of gauge before the last action still counts', () => {
  const s = start([RED, HILBERT, BLUE], ELECTRIC);
  const attacksOnly = (action: { damageCategory?: string | null; kind: string }) => Boolean(action.damageCategory) && action.kind !== 'sync';
  const found = searchRotation(s, { maxActions: 12, maxGauge: 4, beamWidth: 4, tries: 0, allow: attacksOnly });
  assert.ok(found.total > 0 && found.steps.length > 0 && found.gauge <= 4);
});

test('Love Dazzling Gleam waits for Move Gauge Acceleration', () => {
  const [LACEY, LILLIE, DIANTHA] = ['227|0210', '103|0730', '120|0282|2'];
  const builds = [LACEY, LILLIE, DIANTHA].map((id): PairBuildSelection => ({ pair: pairs.find((p) => p.trackerPairId === id)!, level: 200, potential: 20, moveLevel: 5,
    superawakeningLevel: 0, luckySkillId: null, selectedGridCellIds: [], isEx: true, exRoleUnlocked: true, gear: { attack: 0, specialAttack: 0 } }) as PairBuildSelection) as Builds;
  const s = startSession({ ...setupOf([RED, HILBERT, BLUE], 18), builds });
  const love = s.actions.find((a) => a.label === 'Love Dazzling Gleam')!;
  assert.equal(moveActive(s, love), false);
  assert.equal(moveActive(play(s, [[LILLIE, 'Let’s Make Music!']]), love), true);
});

test('Head Start and The Original Thunder bring Red\'s sync up as the second action', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS);
  const thunder = s.actions.find((a) => a.label === 'The Original Thunder')!;
  assert.ok(rotationMoves(replay(s, [thunder])).some((a) => a.kind === 'sync' && a.actorPairId === pairId(RED)));
});

test('a Multi EX lowers its type\'s rebuff on the first sync only, after its own damage', () => {
  const ready = start([BALL_GUY, KIERAN, RED], GRASS);
  const sync = ready.actions.find((a) => a.kind === 'sync' && a.actorPairId === pairId(KIERAN))!;
  const at = (s: BattleSession): BattleSession => ({ ...s, battle: { ...s.battle, syncCountdown: 0 } });
  const once = replay(at(ready), [sync]);
  assert.equal(once.enemies[0]!.typeRebuffRanks[GRASS], -2);
  assert.equal(replay(at(once), [sync]).enemies[0]!.typeRebuffRanks[GRASS], -2);
});

test('an entry passive lowers the enemies\' rebuff for the whole team, once, up to -3', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS);
  assert.deepEqual(s.enemies.map((e) => e.typeRebuffRanks), Array(3).fill({ [GRASS]: -1 }));
  assert.deepEqual(Object.values(s.battle.pairStates).map((pair) => pair.typeRebuffRanks), Array(3).fill({ [GRASS]: 1 }));
  // Ball Guy's attack gets ×1.3 from the rank Kieran took.
  const bare = structuredClone(s);
  for (const enemy of [bare.context.enemy, ...bare.enemies]) enemy.typeRebuffRanks = {};
  bare.battle.opponentRebuffRanks = {};
  const hit = (from: BattleSession) => lastHit(play(from, [[RED, 'The Original Thunder'], [BALL_GUY, 'Chloroblast']]))[1]!;
  assert.ok(Math.abs(hit(s) / hit(bare) - 1.3) < 0.001, String(hit(s) / hit(bare)));
  // Kieran's own attack isn't given the rank a second time.
  const own = (from: BattleSession) => lastHit(play(from, [[RED, 'The Original Thunder'], [KIERAN, 'Almighty Energy Ball']]))[1]!;
  assert.ok(Math.abs(own(s) / own(bare) - 1.3) < 0.001, String(own(s) / own(bare)));
  assert.equal(start([BALL_GUY, KIERAN, RED], GRASS, { typeRebuffRanks: { [GRASS]: -3 } }).enemies[0]!.typeRebuffRanks[GRASS], -3);
});

test('a circle that a sync puts up doesn\'t count for that sync, only for what comes after (Ryan, 2026-12-24)', () => {
  const ready = start([BALL_GUY, KIERAN, RED], GRASS);
  ready.battle.syncCountdown = 0;
  const turn = play(ready, [[KIERAN, 'sync']]).history.at(-1)!;
  const circles = (fields: ReadonlyArray<{ id: string }>) => fields.filter((field) => field.id.startsWith('Paldea Circle')).length;
  assert.deepEqual([circles(turn.before.fields), circles(turn.after.fields)], [0, 1]);
  assert.ok(!JSON.stringify(turn.calculatedDamage).includes('"Circle"'));
});

test('the search respects countdown, uses, gauge and the damage cap, and replays to the same damage', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS);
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

test('with a rule for fainted opponents the search leaves them alone and stops when all are down', () => {
  const s = start([BALL_GUY, KIERAN, RED], GRASS);
  const hp = [600_000, 150_000, 150_000];
  const settle = (session: BattleSession, perEnemy: readonly number[]): BattleSession => {
    const enemies = session.enemies.map((e, i) => perEnemy[i]! >= hp[i]! ? { ...e, fainted: true } : e);
    const alive = enemies.filter((e) => !e.fainted);
    return { ...session, enemies, target: (alive.find((e) => e.id === session.target) ?? alive[0] ?? enemies[0]!).id, battle: { ...session.battle, opponentsOnField: alive.length } };
  };
  const options = { maxActions: 9, beamWidth: 12, starts: 2, tries: 300, enemyHp: hp, settle };
  const found = searchRotation(s, options);
  const dealt = [0, 0, 0];
  for (const { damage } of found.steps) {
    assert.ok(dealt.some((sum, i) => sum < hp[i]!), 'nothing is played after the last opponent falls');
    damage.forEach((hit, i) => { if (dealt[i]! >= hp[i]!) assert.equal(hit, 0); dealt[i]! += hit; });
  }
  assert.equal(found.total, 900_000);
  assert.ok(found.session.enemies.every((e) => e.fainted));
  // Winning sooner is better: with a useless action in front the same order is worth less, for the same damage.
  const order = found.steps.map((step) => step.action), idle = s.actions.find((a) => a.label.startsWith('A Lotta Fun!'))!;
  assert.ok(order.length < 9 && orderValue(s, order, options) > orderValue(s, [idle, ...order], options));
});

test('grid changes keep to the energy, the move level and the connections', () => {
  const random = randomNumbers(7);
  for (const id of [BALL_GUY, KIERAN, RED]) for (const level of [3, 5] as const) {
    const pair = pairs.find((p) => p.trackerPairId === id)!;
    let cells: number[] = [], most = 0;
    for (let i = 0; i < 200; i++) {
      cells = changeGrid(pair, cells, level, random) ?? cells;
      const { errors, energy } = validateGridSelection(pair, cells, level);
      assert.deepEqual(errors, []);
      most = Math.max(most, energy);
    }
    assert.ok(most > 50, String(most));
  }
});

test('searching the grids too beats the order search alone, and the order replays with the builds it returns', () => {
  const setup = setupOf([BALL_GUY, KIERAN, RED], ELECTRIC), options = { maxActions: 6, beamWidth: 9, starts: 2, tries: 200 };
  const alone = searchRotation(startSession(setup), options);
  const found = searchRotationAndGrids(setup, { ...options, rounds: 2, gridTries: 60 });
  assert.ok(found.total > alone.total, `${found.total} ${alone.total}`);
  for (const build of found.builds) assert.deepEqual(validateGridSelection(build.pair, build.selectedGridCellIds, build.moveLevel).errors, []);
  assert.ok(Math.abs(orderValue(startSession({ ...setup, builds: found.builds }), found.steps.map((step) => step.action), options) - found.total) < 1);
});

test('the same three pairs get the same result in whatever order the team is given', () => {
  const orders = [[BALL_GUY, KIERAN, RED], [RED, BALL_GUY, KIERAN], [KIERAN, RED, BALL_GUY]], options = { maxActions: 5, beamWidth: 4, starts: 2, tries: 150 };
  const found = orders.map((team) => searchRotation(start(team, GRASS), options));
  const withGrids = orders.map((team) => searchRotationAndGrids(setupOf(team, GRASS), { ...options, rounds: 1, gridTries: 30, rankCells: false }));
  for (const results of [found, withGrids]) for (const result of results) {
    assert.deepEqual(result.steps.map(({ action }) => [action.id, action.targetPairId]), results[0]!.steps.map(({ action }) => [action.id, action.targetPairId]));
    assert.equal(Math.round(result.total), Math.round(results[0]!.total));
  }
  const gridsOf = (builds: Builds) => Object.fromEntries(builds.map((build) => [build.pair.trackerPairId, build.selectedGridCellIds]));
  withGrids.forEach(({ builds, session }, index) => {
    assert.deepEqual(builds.map((build) => build.pair.trackerPairId), orders[index], 'the builds stay in the order of the team');
    assert.deepEqual(session.builds.map((build) => build.pair.trackerPairId), orders[index]);
    assert.deepEqual(gridsOf(builds), gridsOf(withGrids[0]!.builds));
  });
});

test('grid cells that bring the sync move sooner are tried with an order of their own', () => {
  const red = pairs.find((p) => p.trackerPairId === RED)!, juliana = pairs.find((p) => p.trackerPairId === JULIANA)!;
  const base = Math.floor(red.grid[0]!.cellId / 1000) * 1000, headStart = [base + 80, base + 81];
  assert.deepEqual(countdownCells(red, 5, lookup), headStart, 'Head Start 1 and 2');
  assert.deepEqual(countdownCells(red, 1, lookup), [], 'they need move level 3');
  assert.deepEqual(countdownCells(juliana, 5, lookup), [], 'Endurance mentions no countdown the engine counts');

  // Without them nobody can sync within five actions, and turning them on adds nothing to an order without a sync.
  const full = setupOf([RED, HILBERT, BLUE], ELECTRIC);
  const setup = { ...full, builds: full.builds.map((build) => ({ ...build, luckySkillId: null, selectedGridCellIds: build.selectedGridCellIds.filter((id) => !headStart.includes(id)) })) as unknown as Builds };
  const options = { maxActions: 5, beamWidth: 9, starts: 2, tries: 200 }, firstSync = (steps: readonly RotationStep[]) => steps.findIndex((step) => step.action.kind === 'sync');
  const alone = searchRotation(startSession(setup), options), found = searchRotationAndGrids(setup, { ...options, rounds: 2, gridTries: 40, rankCells: false });
  assert.deepEqual([firstSync(alone.steps), firstSync(found.steps)], [-1, 2]);
  assert.deepEqual(found.builds[0].selectedGridCellIds.filter((id) => headStart.includes(id)).sort(), headStart);
  assert.ok(found.total > 2 * alone.total, `${found.total} ${alone.total}`);
});

test('a free cell that needs a neighbour can be turned on, and energy the order has no use for goes back to the old grid', () => {
  const red = pairs.find((p) => p.trackerPairId === RED)!, circles = Math.floor(red.grid[0]!.cellId / 1000) * 1000 + 84;
  assert.ok(freeCellsOff(red, [], 5, lookup).includes(circles), 'circles on his first sync move');
  const cells = changeGrid(red, [], 5, randomNumbers(1), circles)!;
  assert.ok(connectedGridCells(red, cells, 5).has(circles) && !cells.includes(circles), 'only what leads there is paid for');
  assert.ok(!freeCellsOff(red, cells, 5, lookup).includes(circles));

  const setup = setupOf([RED, HILBERT, BLUE], ELECTRIC);
  // Three actions without a sync: what Red doesn't need goes to the grid he came with.
  const found = searchRotationAndGrids(setup, { maxActions: 3, beamWidth: 4, starts: 1, tries: 40, rounds: 0, gridTries: 10, rankCells: false, allow: (action) => action.kind !== 'sync' });
  found.builds.forEach((build, index) => {
    assert.ok(validateGridSelection(build.pair, build.selectedGridCellIds, 5).valid);
    assert.deepEqual(fillGrid(build.pair, build.selectedGridCellIds, setup.builds[index]!.selectedGridCellIds, 5), build.selectedGridCellIds, 'no energy is left that the old grid could use');
  });
  assert.ok(fillGrid(red, [], setup.builds[0].selectedGridCellIds, 5).length > 10);
});

test('lucky skills are tried on the pairs that don\'t deal the damage, and only when the search may', () => {
  const HEAD_START = 15010101, full = setupOf([RED, HILBERT, BLUE], ELECTRIC);
  const setup = { ...full, builds: full.builds.map((build) => ({ ...build, luckySkillId: null })) as unknown as Builds };
  // One quick search can end below another by chance, so the best of two, as the finder does.
  const options = { maxActions: 4, beamWidth: 6, starts: 1, tries: 400, rounds: 3, gridTries: 100, rankCells: false };
  const best = (more: object) => [1, 2].map((seed) => searchRotationAndGrids(setup, { ...options, ...more, seed })).reduce((a, b) => (b.total > a.total ? b : a));
  const own = best({}), found = best({ luckySkills: [HEAD_START] });
  assert.deepEqual(own.builds.map((build) => build.luckySkillId), [null, null, null]);
  assert.ok(found.builds.some((build) => build.luckySkillId === HEAD_START));
  assert.ok(found.total > own.total, `${found.total} ${own.total}`);
});

test('a healing move at full HP takes no time before the enemies act, but takes the sync countdown down', () => {
  const session = startSession(setupOf([RED, HILBERT, BLUE], ELECTRIC)), dots = session.actions.find((action) => action.label === '... ... ...!')!;
  const strike = session.actions.find((action) => action.actorPairId === pairId(BLUE) && action.kind === 'move' && action.damageCategory)!;
  const play = (actions: PlannerAction[], enemyTurns?: ReturnType<typeof enemyTurnLimits>) => searchRotation(session, { maxActions: 1, beamWidth: 0, starts: 0, tries: 0, secondsPerAction: 6.5, from: [actions], ...(enemyTurns ? { enemyTurns } : {}) });
  assert.equal(play([dots, strike], enemyTurnLimits(1)).steps.length, 2);
  assert.equal(play([dots, strike], enemyTurnLimits(1)).steps[0]!.fieldSeconds, 0);
  assert.equal(play([strike, strike], enemyTurnLimits(1)).steps.length, 1);
  assert.equal(play([dots, strike]).total, 0, 'without enemy turns every action counts');
  assert.equal(play([dots, strike], enemyTurnLimits(1)).session.battle.syncCountdown, session.battle.syncCountdown - 2);
});

test('two early sync moves are found although they pay off late (Ryan, 2026-12-26)', () => {
  // Two tickets on enemies a setup run weakened; Head Start on Red and Korrina, and grids that suit Ryan's opening.
  const team: Array<[string, number, number[]]> = [
    [RED, HEAD_START_1, [65, 68, 73, 72, 75, 81, 80, 38, 46, 49, 40, 57, 63, 53, 50, 48, 11, 16, 21, 20, 66]],
    ['049|0448|2', HEAD_START_1, [48, 30, 20, 42, 22, 23, 24, 28, 40, 32, 38, 37, 26, 35]],
    ['126|0068', SUPER_POWERED_3, [30, 34, 23, 25, 28, 36, 39, 41, 32, 24, 35, 53, 31, 45, 46, 49, 42]]];
  const builds = team.map(([id, luckySkillId, cells]) => {
    const pair = pairs.find((p) => p.trackerPairId === id)!, base = Math.floor(pair.grid[0]!.cellId / 1000) * 1000;
    return { pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: pair.superawakening ? 5 : 0, luckySkillId, selectedGridCellIds: cells.map((cell) => base + cell), isEx: true, exRoleUnlocked: pair.exRoleId != null,
      gear: { attack: 100, specialAttack: 100, moveDamagePercent: 20, syncDamagePercent: 4 } };
  }) as unknown as Builds;
  const session = startSession({ builds, lookup, opponentCount: 3, weaknessTypeId: 7, syncCountdown: 9, syncBuffRanks: 2, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: -6, specialDefenseRank: -6, typeRebuffRanks: { 7: -2 }, conditions: ['Paralyzed'], statReductionMitigations: { defense: 0.5, specialDefense: 0.5 },
      damageRules: [{ kind: 'cheer', additive: 0.5 }, { kind: 'super-effective-only' }] } } as unknown as SessionSetup);
  const options = { maxActions: 18, maxGauge: 25, secondsPerAction: 6.5, luck: 1, enemyTurns: enemyTurnLimits(2), beamWidth: 4, starts: 2, tries: 100 };
  const without = searchRotation(session, { ...options, openings: false }), found = searchRotation(session, options);
  const second = found.steps.flatMap((step, index) => (step.action.kind === 'sync' ? [index] : []))[1]!;
  assert.ok(second <= 6, `the second sync is action ${second + 1}`);
  // The gap was over 3% until Korrina's entry passive counted again on Mega Evolution, which helps the plain order more.
  assert.ok(found.total > 1.015 * without.total, `${found.total} ${without.total}`);
});

test('trying third pairs: weak teams are dropped after a short look, and nobody ends below it', () => {
  assert.deepEqual(keepsUp([100, 49, 60, 20], { share: 0.5, atLeast: 1 }), [true, false, true, false]);
  assert.deepEqual(keepsUp([100, 49, 30, 20], { share: 0.5, atLeast: 3 }), [true, true, true, false], 'the best three stay whatever their share');
  assert.deepEqual(keepsUp([], { share: 0.5, atLeast: 3 }), []);

  const options = { maxActions: 6 }, setups = [RED, HILBERT, BLUE].map((id) => ({ id, setup: setupOf([BALL_GUY, KIERAN, id], ELECTRIC) }));
  const known = searchRotation(startSession(setups[0]!.setup), { ...options, beamWidth: 4, tries: 50 }).steps.map((step) => step.action);
  const [syncFirst] = setupFirst(setups[1]!.setup, known);
  assert.equal(syncFirst![0]!.actorPairId, pairId(HILBERT), 'the new pair sets up first');
  assert.ok(!syncFirst!.some((action) => action.actorPairId === pairId(RED)), 'the known order\'s own third pair is left out');
  assert.ok(known.some((action) => action.actorPairId === pairId(KIERAN)) && syncFirst!.at(-1)!.actorPairId !== pairId(HILBERT));

  const short = { beamWidth: 1, starts: 1, tries: 10, rounds: 0, gridTries: 5 };
  const once = screenTeams(setups, options, [known], [{ effort: short, share: 1, atLeast: 1 }]);
  const ranked = screenTeams(setups, options, [known], [{ effort: short, share: 1, atLeast: 1 }, { effort: { ...short, tries: 40 }, share: 0, atLeast: 1 }]);
  assert.deepEqual(ranked.map((team) => team.stages), [2, 1, 1]);
  assert.equal(ranked[0]!.id, once[0]!.id);
  assert.ok(ranked[0]!.found.total >= once[0]!.found.total);

  // Several orders: with nothing else to go on, the search ends at least as high as each order brings it.
  const still = { effort: { ...short, tries: 0, gridTries: 0, starts: 0 }, share: 1, atLeast: 1 }, team = setups[1]!.setup, other = [...known].reverse();
  const from = (...orders: PlannerAction[][]) => lookAt(team, options, still, orders).total;
  assert.ok(from(known, other) >= Math.max(from(known), from(other)) - 1);
});

test('move text: a sentence about stats that no pattern covers completely is reported, not applied', () => {
  const read = readMoveText('Never misses. Lowers the target’s Sp. Def by six stat ranks. Raises the user’s Attack by one stat rank while nobody is looking.');
  assert.equal(read.unread.length, 1);
  assert.equal(read.effects.length, 0);
  assert.match(read.unread[0]!, /nobody is looking/);
});
