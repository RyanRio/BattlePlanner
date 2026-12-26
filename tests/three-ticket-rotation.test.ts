// Real 3-ticket Rock rotations of Arc Suit Brock, Perrin and Paxton against No. 5's Blaine, and what the search needs for attacks that long.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { previewAction, startSession, type Builds, type SessionSetup } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { attacksAtOnce, moveActive } from '../src/engine/move-activation.js';
import { pairMoves } from '../src/engine/pair-moves.js';
import { enemyTurnLimits, extraTime } from '../src/search/turn-order.js';
import { actionsInTime, battleClock, FIELD_SECONDS_PER_ACTION, gaugeInTime, orderValue, replay, searchRotation, type RotationResult } from '../src/search/rotation-search.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const PAXTON = '258|0500', PERRIN = '237|0058', BROCK = '002|0095|2', ROCK = 13;
// Found by the grid search; the published runs don't show their grids.
const GRIDS: Record<string, number[]> = {
  [PAXTON]: [46, 49, 52, 54, 53, 25, 26, 33, 27, 44, 9, 56, 11],
  [PERRIN]: [9, 53, 11, 21, 23, 26, 7, 40, 8, 45, 46],
  [BROCK]: [32, 37, 39, 38, 48, 30, 49, 46, 34, 21, 45],
};
/** With Rock Damage Field Extension 3: the published runs still have the field 11 actions after Stealth Rock. */
const LONG_FIELD = { ...GRIDS, [PERRIN]: [9, 53, 21, 23, 26, 7, 40, 8, 45, 46, 47, 50] };
const pairOf = (id: string) => pairs.find((pair) => pair.trackerPairId === id)!;

/** Blaine from circuit 7 on: his endless sun halves moves, and supereffective hits get +50%. */
function setup(enemy = {}, grids = GRIDS): SessionSetup {
  const builds = Object.keys(GRIDS).map((id): PairBuildSelection => {
    const pair = pairOf(id), base = Math.floor(pair.grid[0]!.cellId / 1000) * 1000;
    return { pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: pair.superawakening ? 5 : 0, luckySkillId: id === PAXTON ? null : 13016403,
      selectedGridCellIds: grids[id]!.map((cell) => base + cell), isEx: true, exRoleUnlocked: pair.exRoleId !== null,
      gear: { attack: 100, specialAttack: 100, moveDamagePercent: 0, syncDamagePercent: 20 } } as PairBuildSelection;
  }) as Builds;
  return { builds, lookup, opponentCount: 3, weaknessTypeId: ROCK, syncCountdown: 9, syncBuffRanks: 5, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigations: { defense: 0.5, specialDefense: 0.5 },
      damageReductions: [{ category: 'all', fraction: 0.5, scope: 'move', weather: 'sun' }],
      damageRules: [{ kind: 'super-effective-power-bonus', additive: 0.5 }, { kind: 'cheer', additive: 0.5 }], ...enemy } } as SessionSetup;
}
type Step = [string, string, string?];
const THREE_TICKETS = { maxActions: 30, secondsPerAction: FIELD_SECONDS_PER_ACTION, luck: 5 };
/** The order as the search plays it: only possible moves, with MP refreshes where one runs out. */
function play(steps: readonly Step[], enemy = {}, grids = GRIDS): RotationResult {
  const session = startSession(setup(enemy, grids));
  const actions = steps.map(([who, name, ally]) => session.actions.find((action) => action.actorPairId === pairOf(who).id
    && (name === 'sync' ? action.kind === 'sync' : action.label.split(' →')[0] === name) && (!ally || action.targetPairId === pairOf(ally).id))!);
  const played = searchRotation(session, { ...THREE_TICKETS, maxActions: steps.length, beamWidth: 0, starts: 0, tries: 0, from: [actions] });
  assert.deepEqual(played.steps.map((step) => step.action.label), actions.map((action) => action.label));
  return played;
}

const GIMME = 'Gimme a Nice Expression!', PASSION = 'Kalos Passion', PEBBLY = 'Pebbly Rock Slide', EDGE = 'Almighty Stone Edge', SLIDE = 'Almighty Rock Slide', BOND = 'Rock-Hard Bond!', SAVE = 'I’ll Come Save You!';
/** Ryan's, 2026-12-25. */
const RYAN: Step[] = [[PAXTON, 'Sunny Day'], [BROCK, BOND], [PERRIN, 'Stealth Rock'], [PERRIN, PEBBLY], [PERRIN, 'sync'], [PAXTON, PASSION], [PERRIN, GIMME, BROCK], [BROCK, EDGE],
  [BROCK, 'sync'], [PERRIN, GIMME, PERRIN], [PAXTON, SAVE], [BROCK, SLIDE], [PERRIN, 'Stealth Rock'], [PAXTON, PASSION], [BROCK, BOND], [PAXTON, PASSION], [PAXTON, 'sync'],
  [PERRIN, PEBBLY], [BROCK, EDGE], [PERRIN, PEBBLY], [BROCK, SLIDE], [BROCK, 'sync'], [PERRIN, 'Head Smash'], [BROCK, SLIDE]];
/** scipocketex.com, 2026-12-09 and -13: circuit 14, cheer, enemies at Def −6 and Rock rebuff −3. */
const PUBLISHED: Step[] = [[PAXTON, 'Sunny Day'], [PERRIN, 'Stealth Rock'], [BROCK, 'Potion', BROCK], [PERRIN, PEBBLY], [PERRIN, 'sync'], [PAXTON, 'Searing Spear Flare Blitz'],
  [PERRIN, GIMME, BROCK], [PAXTON, PASSION], [PAXTON, 'sync'], [PERRIN, GIMME, PERRIN], [BROCK, EDGE], [PAXTON, SAVE], [PERRIN, PEBBLY], [BROCK, 'sync'], [PAXTON, PASSION],
  [PERRIN, 'Stealth Rock'], [BROCK, BOND], [PERRIN, GIMME, PERRIN], [BROCK, SLIDE], [PERRIN, PEBBLY], [BROCK, SLIDE], [BROCK, 'sync'], [PERRIN, GIMME, BROCK], [PAXTON, PASSION],
  [BROCK, EDGE], [PERRIN, GIMME, BROCK]];

test('three tickets give 27 actions and 40 gauge, one gives 9 and 13', () => {
  assert.deepEqual([90, 180, 270].map(actionsInTime), [9, 18, 27]);
  assert.deepEqual([90, 180, 270].map((seconds) => gaugeInTime(seconds)), [13, 27, 40]);
  assert.deepEqual([90, 180, 270].map((seconds) => gaugeInTime(seconds, true)), [12, 25, 37]);
});

test('every step of Ryan\'s 24 actions is possible, the last sync just in time, for 35 gauge and two MP refreshes', () => {
  const { steps, session, chance, total } = play(RYAN);
  assert.equal(steps.reduce((sum, step) => sum + step.gauge, 0), 35);
  assert.equal(session.history[21]!.before.syncCountdown, 0);
  assert.ok(Math.abs(chance - 0.09) < 1e-9);
  // Recorded: 74 to 79M. These grids and this gear aren't that team's.
  assert.ok(total > 45_000_000 && total < 80_000_000, String(total));
});

test('the published run: sync buffs match, and its hits to about a third', () => {
  const { session, steps } = play(PUBLISHED, { defenseRank: -6, specialDefenseRank: -6, typeRebuffRanks: { [ROCK]: -3 } }, LONG_FIELD);
  const before = (action: number) => session.history[action - 1]!.before;
  assert.deepEqual([before(11).syncBuffRanks, before(25).syncBuffRanks], [8, 10]);
  assert.deepEqual([4, 11].map((action) => before(action).fields.some((field) => field.id === 'sun')), [true, false]);
  const center = (action: number) => steps[action - 1]!.damage[0]!;
  // The first Almighty Stone Edge reached the cap, which counts for the damage done as well (C15 video, 2026-12-25).
  assert.ok(center(11) > 8_000_000 && center(11) <= 9_999_999, String(center(11)));
  for (const [action, seen] of [[13, 5_328_342], [19, 2_487_389], [25, 6_718_043]] as const) assert.ok(Math.abs(center(action) / seen - 1) < 0.33, `${action}: ${center(action)}`);
});

test('without luck a move that has no MP left is not used, and fields run out only with a clock', () => {
  const session = startSession(setup()), action = (name: string) => session.actions.find((a) => a.label.split(' →')[0] === name)!;
  const play = (names: string[], options = {}) => searchRotation(session, { maxActions: names.length, beamWidth: 0, starts: 0, tries: 0, from: [names.map(action)], ...options });
  // One use, then one more for each refresh the order may count on.
  const uses = (luck: number) => play([GIMME, GIMME, GIMME, GIMME, SLIDE], { luck }).steps.length - 1;
  assert.deepEqual([uses(0), uses(1), uses(2)], [1, 2, 3]);
  const waiting = ['Stealth Rock', ...Array<string>(8).fill(SLIDE)];
  const holds = (options = {}) => play(waiting, options).session.battle.fields.some((field) => field.id === 'Rock Damage Field');
  assert.deepEqual([holds(), holds({ secondsPerAction: FIELD_SECONDS_PER_ACTION })], [true, false]);
});

test('with a battle clock, 4-gauge moves wait for the gauge, and the wait costs time and field duration', () => {
  const session = startSession(setup()), slide = session.actions.find((action) => action.label === SLIDE)!;
  const cost = slide.gaugeCost, names = Array<typeof slide>(27).fill(slide);
  assert.ok(cost > 0);
  const play = (clock?: ReturnType<typeof battleClock>) => searchRotation(session, { maxActions: 27, beamWidth: 0, starts: 0, tries: 0, from: [names], luck: 0, ...(clock ? { clock } : {}) });
  const clock = battleClock(270), timed = play(clock);
  // 3 at the start and 0.15 a second: no more than 43 gauge in 270 seconds, however cheap the last action.
  assert.ok(timed.gauge <= 3 + clock.gaugePerSecond * 270 + cost, String(timed.gauge));
  assert.ok(timed.steps.length < play().steps.length);
  // After the gauge at the start is spent, each action takes as long as its gauge needs to fill.
  const seconds = timed.steps.at(-1)!.fieldSeconds! / clock.fieldRate;
  assert.ok(Math.abs(seconds - Math.max(8, cost / clock.gaugePerSecond)) < 1e-6, String(seconds));
});

test('the search finds a better order than Ryan\'s by itself', () => {
  const session = startSession(setup());
  const options = { ...THREE_TICKETS, maxActions: 27, maxGauge: 40, luck: 2 };
  const ryan = orderValue(session, play(RYAN).steps.map((step) => step.action), options);
  // A healing move at full HP before the enemies act fails, which takes no time.
  const found = searchRotation(session, { ...options, beamWidth: 4, starts: 1, tries: 600 });
  assert.ok(found.gauge <= 40 && found.total > ryan, `${found.total} ${ryan}`);
});

test('with enemy turns, Ryan\'s order still fits and the search finds none that needs more turns than the enemies have', () => {
  const session = startSession(setup()), limits = enemyTurnLimits(3), actions = play(RYAN).steps.map((step) => step.action);
  const options = { ...THREE_TICKETS, maxActions: 27, maxGauge: 40, luck: 2, enemyTurns: limits };
  const ryan = searchRotation(session, { ...options, beamWidth: 0, starts: 0, tries: 0, from: [actions] });
  assert.equal(ryan.steps.length, 24);
  assert.equal(ryan.enemyTurns, 7);
  assert.deepEqual(ryan.steps.flatMap((step, index) => (step.before === 'lost-turn' ? [index] : [])), [8]);
  const found = searchRotation(session, { ...options, beamWidth: 4, starts: 1, tries: 300 });
  assert.ok(found.enemyTurns <= limits.most && found.steps.filter((step) => step.fieldSeconds !== 0).length + extraTime(found.enemyTurns, limits) <= 27);
  // One pair again and again: each use needs an enemy turn, so it ends when those are used up.
  const slide = session.actions.find((action) => action.label === SLIDE)!;
  const alone = (enemyTurns?: typeof limits) => searchRotation(session, { maxActions: 27, beamWidth: 0, starts: 0, tries: 0, from: [Array<typeof slide>(27).fill(slide)], ...(enemyTurns ? { enemyTurns } : {}) }).steps.length;
  assert.deepEqual([alone(), alone(limits)], [27, 13]);
});

test('activation conditions: all but the ones the battle state has no answer for are read', () => {
  const unread = new Map<string, string>();
  for (const pair of pairs) {
    const others = pairs.filter((other) => other.id !== pair.id && other.moves.length).slice(0, 2);
    const own = pairMoves(pair).filter(({ move }) => /Activation Condition/.test(move.description ?? ''));
    if (!own.length) continue;
    const session = startSession({ ...setup(), builds: [pair, ...others].map((entry) => ({ pair: entry, level: 200, potential: 20, moveLevel: 1, superawakeningLevel: 0, luckySkillId: null,
      selectedGridCellIds: [], isEx: false, exRoleUnlocked: false, gear: { attack: 0, specialAttack: 0 } })) as unknown as Builds });
    for (const action of session.actions) {
      const answer = action.actorPairId === pair.id ? moveActive(session, action) : true;
      if (typeof answer === 'string') unread.set(`${pair.trackerPairId} ${action.label}`, answer);
    }
  }
  // Hits taken, hits counted across the team, countdown taken off so far, max moves: the battle state doesn't keep these.
  for (const [move, condition] of unread) assert.match(condition, /hit a total of|is hit by|countdown is reduced|max move|an ally’s Pokémon uses|any allies use|total of ten|Move Gauge Acceleration|gets ready to attack/, move);
});

test('a move that waits for a damage field opens up with it', () => {
  const session = startSession(setup()), move = (name: string) => session.actions.find((action) => action.label === name)!;
  assert.equal(moveActive(session, move(PEBBLY)), false);
  assert.equal(moveActive(replay(session, [move('Stealth Rock')]), move(PEBBLY)), true);
});

test('Almighty Stone Edge takes 1 more off the sync countdown for every two ranks of Defense, 3 at most', () => {
  const session = startSession(setup()), edge = session.actions.find((action) => action.label === EDGE)!, brock = pairOf(BROCK).id;
  const countdown = (defenseRank: number) => replay({ ...session, battle: { ...session.battle, syncCountdown: 9,
    pairStates: { ...session.battle.pairStates, [brock]: { ...session.battle.pairStates[brock]!, defenseRank } } } }, [edge]).battle.syncCountdown;
  assert.deepEqual([1, 2, 4, 6].map(countdown), [8, 7, 6, 5]);
});

test('a move that has to get ready first counts only while something skips that', () => {
  const builds = ['121|0793', '101|0793', PAXTON].map((id) => ({ ...setup().builds[0], pair: pairOf(id), superawakeningLevel: 0, selectedGridCellIds: [], isEx: false, exRoleUnlocked: false })) as unknown as Builds;
  const session = startSession({ ...setup(), builds }), move = (name: string) => session.actions.find((action) => action.label === name)!;
  assert.equal(attacksAtOnce(session, move('Shimmering Moon Meteor Beam')), true);
  assert.equal(attacksAtOnce(session, move('Nihil Meteor Beam')), false);
  assert.equal(attacksAtOnce(replay(session, [move('Alola Analysis')]), move('Nihil Meteor Beam')), true);
});

test('Sygna Suit Lusamine\'s Meteor Beam renews the Rock Zone with an MP of Rock Wish, and stops when none is left', () => {
  const builds = ['101|0793', PERRIN, PAXTON].map((id) => ({ ...setup().builds[0], pair: pairOf(id), superawakeningLevel: 0, selectedGridCellIds: [], isEx: false, exRoleUnlocked: false })) as unknown as Builds;
  let session = startSession({ ...setup(), builds });
  const lusamine = pairOf('101|0793').id, beam = session.actions.find((action) => action.label === 'Shimmering Moon Meteor Beam')!;
  const wishes = session.actions.find((action) => action.label === 'Rock Wish')!;
  const seen = [1, 2, 3].map(() => {
    const before = session.battle.pairStates[lusamine]!;
    session = replay({ ...session, battle: { ...session.battle, fields: [] } }, [beam]);
    const after = session.battle.pairStates[lusamine]!;
    return [after.remainingUses[wishes.id], session.battle.fields.some((field) => field.id === 'Rock Zone'), after.syncMoveUpNext - before.syncMoveUpNext];
  });
  // Wishing for an Ultra Coexistence: Sync Move Up Next +3 whenever an ally sets the zone.
  assert.deepEqual(seen, [[1, true, 3], [0, true, 3], [0, false, 0]]);
});

test('an order does not count on an MP refresh of Fairy Wish, because Diantha\'s syncs spend its MP too', () => {
  const builds = ['120|0282|2', '227|0210', '103|0730'].map((id) => ({ ...setup().builds[0], pair: pairOf(id), superawakeningLevel: 0, selectedGridCellIds: [], isEx: false, exRoleUnlocked: false })) as unknown as Builds;
  // MP Refresh 2 and the way to it.
  const base = Math.floor(builds[0].pair.grid[0]!.cellId / 1000) * 1000;
  builds[0] = { ...builds[0], selectedGridCellIds: [20, 22, 26].map((cell) => base + cell) };
  const session = startSession({ ...setup(), builds }), wish = session.actions.find((action) => action.label === 'Fairy Wish')!;
  const { steps } = searchRotation(session, { ...THREE_TICKETS, maxActions: 9, beamWidth: 0, starts: 0, tries: 0,
    from: [[...Array(6).fill(wish), session.actions.find((action) => action.label === 'Dazzling Gleam')!]] });
  assert.equal(steps.filter((step) => step.action === wish).length, wish.maximumUses);
});

test('a lucky MP refresh gives the use back in another form too', () => {
  const brassius = pairOf('243|0185'), potion = 19000;
  const refresh = [Math.floor(brassius.grid[0]!.cellId / 1000) * 1000 + 50]; // Potion: MP Refresh
  const builds = [brassius, pairOf(PERRIN), pairOf(PAXTON)].map((pair) => ({ ...setup().builds[0], pair, luckySkillId: null, superawakeningLevel: 0, isEx: false, exRoleUnlocked: false,
    selectedGridCellIds: pair === brassius ? refresh : [] })) as unknown as Builds;
  const session = startSession({ ...setup(), builds });
  const heal = session.actions.find((action) => action.actorPairId === brassius.id && action.label.startsWith('Potion'))!;
  assert.notEqual(session.battle.pairStates[brassius.id]!.form, undefined);
  const uses = (state: typeof session) => state.battle.pairStates[brassius.id]!.remainingUses[String(potion)];
  const chance = previewAction(session, heal).outcomes.find((outcome) => outcome.id.includes(':mp-refresh:'))!;
  assert.equal(uses(replay(session, [heal])), heal.maximumUses! - 1);
  assert.equal(uses(replay(session, [{ action: heal, damage: [], gauge: 0, lucky: { id: chance.id, chance: 0.4 } }])), heal.maximumUses);
});

test('Drayton\'s first Thunder Wave breaks only the opponent it targets', () => {
  const builds = ['245|1018', PERRIN, PAXTON].map((id) => ({ ...setup().builds[0], pair: pairOf(id), superawakeningLevel: 0, selectedGridCellIds: [], isEx: false, exRoleUnlocked: false })) as unknown as Builds;
  const session = startSession({ ...setup(), builds }), after = replay(session, [session.actions.find((action) => action.label === 'Thunder Wave')!]);
  assert.deepEqual(after.enemies.map((enemy) => Boolean(after.battle.opponentBreaks?.[enemy.id]?.special)), [true, false, false]);
});
