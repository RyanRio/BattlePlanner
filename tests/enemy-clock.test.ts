// Move Breaks that run out: with `enemyPace` the enemies move when the turn order says so, and a Break ends after two moves of its enemy.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, defaultSelection, endBreak, fromReference, previewAction, startSession, toggleFainted, toReference, undo, type BattleSession, type Builds } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { searchRotation } from '../src/search/rotation-search.js';
import { clockAfter, ENEMY_PACE, enemiesActBefore, enemyTurnLimits, type EnemyMoves } from '../src/search/turn-order.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const plain = (p: StructuredPair) => p.moves.find((m) => m.basePower > 0 && m.category === 'Special' && m.target === 'OpponentSingle' && !/flinch/i.test(m.description ?? ''));
const team = pairs.filter((p) => p.syncMove && !p.forms && !p.displayName.startsWith('Arc Suit') && plain(p)).slice(0, 3);
const builds = team.map((pair): PairBuildSelection => ({ pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })) as Builds;

const special = { multiplier: 1.5, remainingMoves: 2 };
/** Three enemies with Special Break. */
function start(enemyPace?: number, breaksByHand?: string[]): BattleSession {
  const s = startSession({ builds, lookup, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] },
    opponentCount: 3, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false, ...(enemyPace === undefined ? {} : { enemyPace }), ...(breaksByHand ? { breaksByHand } : {}) });
  return { ...s, battle: { ...s.battle, opponentBreaks: Object.fromEntries(s.enemies.map((e) => [e.id, { special: { ...special } }])) } };
}
const attack = (s: BattleSession, who: number) => s.actions.find((a) => a.actorPairId === team[who]!.id && a.id === String(plain(team[who]!)!.id))!;
const use = (s: BattleSession, who: number) => { const preview = previewAction(s, attack(s, who)); return commitAction(s, preview, { selected: defaultSelection(preview) }); };
/** Every pair makes a move, so many times; the enemies act between two of those. */
const rounds = (s: BattleSession, count: number) => Array.from({ length: count * 3 }, (_, i) => i % 3).reduce(use, s);
const left = (s: BattleSession) => s.enemies.map((e) => s.battle.opponentBreaks?.[e.id]?.special?.remainingMoves ?? 0);

test('without a pace a Break stays, as before', () => {
  const s = rounds(start(), 8);
  assert.deepEqual([left(s), s.battle.enemyClock], [[2, 2, 2], undefined]);
});

test('one enemy moves per enemy turn: center, right, center, left', () => {
  assert.equal(ENEMY_PACE, 1);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => left(rounds(start(1), n))), [[2, 2, 2], [1, 2, 2], [1, 2, 1], [0, 2, 1], [0, 1, 1], [0, 1, 1], [0, 1, 0]]);
});

test('the pace is a setting: three moves at once, or one every second time', () => {
  assert.deepEqual([1, 2, 3].map((n) => left(rounds(start(3), n))), [[2, 2, 2], [0, 2, 1], [0, 1, 0]]);
  assert.deepEqual([2, 3, 4, 5].map((n) => left(rounds(start(0.5), n))), [[2, 2, 2], [1, 2, 2], [1, 2, 2], [1, 2, 1]]);
  assert.throws(() => start(0), /pace/);
});

test('an enemy that fell is passed over', () => {
  assert.deepEqual([2, 3, 4].map((n) => left(rounds(toggleFainted(start(1), 'enemy'), n))), [[2, 2, 1], [2, 1, 1], [2, 1, 0]]);
  // With one side left, it and the center take turns; alone, the center moves every time.
  assert.deepEqual([2, 3, 4, 5].map((n) => left(rounds(toggleFainted(start(1), 'enemy-2'), n))), [[1, 2, 2], [1, 2, 1], [0, 2, 1], [0, 2, 0]]);
  assert.deepEqual([2, 3].map((n) => left(rounds(toggleFainted(toggleFainted(start(1), 'enemy-2'), 'enemy-3'), n))), [[1, 2, 2], [0, 2, 2]]);
  // With all of them moving, two that are left move once each.
  assert.deepEqual(left(rounds(toggleFainted(start(3), 'enemy-2'), 2)), [1, 2, 1]);
});

test('a flinched enemy loses its move and lets the others go first, as in youtu.be/rGB6FhJrdWg', () => {
  // Who moves before each round, by the Breaks that get older.
  const movers = (s: BattleSession, count: number) => { const many = { ...s, battle: { ...s.battle, opponentBreaks: Object.fromEntries(s.enemies.map((e) => [e.id, { special: { multiplier: 1.5, remainingMoves: 99 } }])) } };
    let at: BattleSession = many; return Array.from({ length: count }, () => { const was = left(at); at = rounds(at, 1); return left(at).findIndex((n, i) => n < was[i]!); }); };
  const flinch = (s: BattleSession, ids: string[], own = false) => { const enemies = s.enemies.map((e) => (ids.includes(e.id) ? { ...e, conditions: ['Flinching'] } : e)), after = { ...s, enemies };
    const outcomes = own ? [{ id: 'f', label: 'f', optional: false, apply: { kind: 'enemy-condition', condition: 'Flinching' } }] : [];
    return { ...after, battle: { ...s.battle, enemyClock: { ...clockAfter(s.battle.enemyClock!, s, { action: attack(s, 2), outcomes } as never, after), order: s.battle.enemyClock!.order } } }; };
  const one = rounds(start(1), 1);
  assert.deepEqual(movers(one, 6), [0, 2, 0, 1, 0, 2]);
  // The center flinches with its move queued: right, left, then the center again.
  assert.deepEqual(movers(flinch(one, ['enemy']), 6), [2, 1, 0, 2, 0, 1]);
  // Later the center has its move queued again, and all three flinch: the left side uses a trainer move and moves once more, then the center.
  const later = rounds(flinch(one, ['enemy']), 4), all = later.enemies.map((e) => e.id);
  const fresh = { ...later, enemies: later.enemies.map((e) => ({ ...e, conditions: [] })) };
  assert.deepEqual(movers(fresh, 2), [0, 1]);
  assert.deepEqual(movers(flinch(fresh, all, true), 3), [1, 1, 0]);
});

test('one enemy\'s Break can wait for the player to end it, while the others run out', () => {
  const s = rounds(start(1, ['enemy']), 9), over = endBreak(s, 'enemy', 'special');
  assert.deepEqual([left(s), left(over)], [[2, 0, 0], [0, 0, 0]]);
  assert.equal(over.history.at(-1)!.action.label, `${s.enemies[0]!.label} Special Break ended`);
  assert.deepEqual(undo(over).battle, s.battle);
  assert.deepEqual(left(use(over, 0)), [0, 0, 0]);
  // Only that one, also for an enemy that would have kept it for a while.
  assert.deepEqual(left(endBreak(rounds(start(1), 1), 'enemy-2', 'special')), [2, 0, 2]);
});

test('damage is ×1.5 up to the move that ends the Break, and the preview knows it', () => {
  const before = rounds(start(1), 3), broken = previewAction(before, attack(before, 0)), whole = previewAction({ ...before, battle: { ...before.battle, opponentBreaks: {} } }, attack(before, 0));
  assert.deepEqual(broken.across!.total, whole.across!.total);
  assert.equal(left(before)[0], 1, 'the second move of the center comes right before this attack');
  const third = rounds(start(1), 2), still = previewAction(third, attack(third, 0)), never = previewAction({ ...third, battle: { ...third.battle, opponentBreaks: {} } }, attack(third, 0));
  assert.ok(Math.abs(still.across!.total.at(-1)!.damage / never.across!.total.at(-1)!.damage - 1.5) < 0.05);
});

test('undo takes the enemies\' move back, and the history shows the Break the hit met', () => {
  const before = rounds(start(1), 3), after = use(before, 0);
  assert.equal(after.history.at(-1)!.before.opponentBreaks!.enemy!.special, undefined);
  assert.deepEqual(undo(after).battle, before.battle);
  const met = enemiesActBefore(before, attack(before, 0));
  assert.equal(enemiesActBefore(met, attack(met, 0)), met, 'the enemies act once');
  assert.deepEqual(use(met, 0).battle, after.battle);
  const saved = fromReference(JSON.parse(JSON.stringify(toReference(after))), pairs, lookup);
  assert.deepEqual(left(use(saved, 1)), left(use(after, 1)));
});

test('a search counts the Break only while it lasts, and its order replays to the same damage', () => {
  const options = { maxActions: 18, beamWidth: 4, tries: 20, enemyTurns: enemyTurnLimits(2) };
  const [ends, stays] = [searchRotation(start(1), options), searchRotation(start(), options)];
  assert.ok(ends.total < stays.total);
  assert.equal(left(ends.session)[0], 0);
  assert.equal(ends.session.battle.enemyClock!.order.enemyTurns, ends.enemyTurns);
});

test('a session can start with what an attack before left: a Break with the moves it still lasts, and who is down', () => {
  const base = { builds, lookup, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] },
    opponentCount: 3 as const, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false, enemyPace: 1 };
  const s = startSession({ ...base, opponentBreaks: { 'enemy-2': { special: { multiplier: 1.5, remainingMoves: 1 } } }, faintedEnemies: ['enemy'] });
  assert.deepEqual([left(s), s.target, s.battle.opponentsOnField], [[0, 1, 0], 'enemy-2', 2]);
  assert.deepEqual([1, 2, 3].map((n) => left(rounds(s, n))[1]), [1, 1, 0]);
  assert.throws(() => startSession({ ...base, faintedEnemies: ['enemy', 'enemy-2', 'enemy-3'] }), /stay on the field/);
});

test('the search can weigh the enemies, and value what the attack leaves', () => {
  const options = { maxActions: 6, beamWidth: 4, tries: 40, enemyTurns: enemyTurnLimits(1) }, plainly = searchRotation(start(1), options);
  const center = searchRotation(start(1), { ...options, enemyWeights: [1, 0, 0], from: [plainly.steps.map((step) => step.action)] });
  assert.ok(Math.abs(center.total - center.perEnemy[0]!) < 1);
  assert.ok(center.perEnemy[0]! >= plainly.perEnemy[0]!);
  // Only a Break that is still on counts here, so an order that lets it run out loses.
  const kept = searchRotation(start(1), { ...options, enemyWeights: [0, 0, 0], leaves: (s) => left(s).reduce((a, b) => a + b, 0) });
  assert.ok(left(kept.session).reduce((a, b) => a + b, 0) >= left(plainly.session).reduce((a, b) => a + b, 0));
  assert.ok(kept.total > 0);
});

test('what the enemies really did can be told turn by turn, and the calculation goes on from there', () => {
  const told = (enemyMoves: EnemyMoves) => startSession({ builds, lookup, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] },
    opponentCount: 3, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false, enemyPace: 1, enemyMoves, opponentBreaks: Object.fromEntries(['enemy', 'enemy-2', 'enemy-3'].map((id) => [id, { special: { ...special } }])) });
  const after = (enemyMoves: EnemyMoves, s = told(enemyMoves)) => [2, 3, 4].map((n) => left(rounds(s, n)));
  assert.deepEqual(after({}), [[1, 2, 2], [1, 2, 1], [0, 2, 1]]);
  // The left side instead of the center, by a trainer move; then the order goes on after the left side.
  const tm = { enemyId: 'enemy-2', trainer: true };
  assert.deepEqual(after({ 1: tm }), [[2, 1, 2], [1, 1, 2], [1, 1, 1]]);
  // Nobody: the center is still next. Everything else stays calculated.
  assert.deepEqual(after({ 1: { enemyId: null } }), [[2, 2, 2], [1, 2, 2], [1, 2, 1]]);
  // The same enemy twice in a row, when that was seen. One that is down can't have moved.
  assert.deepEqual(after({ 1: { enemyId: 'enemy' }, 2: { enemyId: 'enemy' } })[1], [0, 2, 2]);
  assert.deepEqual(after({}, toggleFainted(told({ 1: tm }), 'enemy-2')), after({}, toggleFainted(told({}), 'enemy-2')));
  const s = rounds(told({ 1: tm }), 2), { since } = s.history[3]!.before.enemyClock!;
  assert.deepEqual([since!.turn, since!.lost, since!.calculated, since!.seen], [1, false, ['enemy'], tm]);
  assert.deepEqual([1, 2, 4, 5].map((i) => s.history[i]!.before.enemyClock!.since), [undefined, undefined, undefined, undefined]);
  assert.deepEqual(rounds(told({ 1: tm }), 1).battle, undo(undo(undo(s))).battle);
});

test('a turn lost to a flinch can still have a trainer move', () => {
  const flinched = (enemyMoves: EnemyMoves) => { const s = start(1), clock = s.battle.enemyClock!; return { ...s, battle: { ...s.battle, enemyClock: { ...clock, seen: enemyMoves, order: { ...clock.order, moved: team.map((p) => p.id), moves: 3, flinch: { held: null } } } } }; };
  const lost = use(flinched({}), 0), tm = use(flinched({ 1: { enemyId: 'enemy-3', trainer: true } }), 0);
  assert.deepEqual([left(lost), left(tm)], [[2, 2, 2], [2, 2, 1]]);
  assert.deepEqual([lost, tm].map((s) => [s.history[0]!.before.enemyClock!.since!.lost, s.battle.enemyClock!.turns, s.battle.enemyClock!.order.enemyTurns]), [[true, 1, 0], [true, 1, 0]]);
  assert.deepEqual(left(undo(tm)), [2, 2, 2]);
});

test('Perrin\'s Staggering on the center costs it its attack: Lusamine\'s sync move comes first, and all three pairs move again', () => {
  const ids = ['10120110000', '10338000000', '10360000000'], rock = ids.map((id) => pairs.find((p) => p.id === id)!);
  const s = startSession({ // The last cell gives Head Smash Staggering 4.
    builds: rock.map((pair): PairBuildSelection => ({ pair, moveLevel: 5, selectedGridCellIds: pair.id === ids[1] ? [1033800004, 1033800046, 1033800049, 1033800010] : [], gear: { attack: 0, specialAttack: 0 } })) as Builds, lookup,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] }, opponentCount: 3, weaknessTypeId: 13, syncCountdown: 2, syncBuffRanks: 0, enforceGauge: false, enemyPace: 1 });
  const play = (at: BattleSession, label: RegExp | 'sync', flinch = false) => {
    const preview = previewAction(at, at.actions.find((a) => (label === 'sync' ? a.kind === 'sync' && a.actorPairId === ids[0] : a.kind !== 'sync' && label.test(a.label)))!), proc = preview.outcomes.filter((o) => o.optional && /flinch/i.test(o.label));
    if (flinch) assert.equal(proc.length, 1, preview.outcomes.map((o) => o.label).join());
    return commitAction(at, preview, { selected: [...defaultSelection(preview), ...(flinch ? [proc[0]!.id] : [])] }); };
  const opening = (flinch: boolean, target = 'enemy') => play(play({ ...play(s, /Power Gem/), target }, /^Head Smash/, flinch), 'sync');
  /** Before which steps the enemies had a turn, and who moved. */
  const turns = (at: BattleSession) => at.history.flatMap((t, i) => { const since = t.before.enemyClock?.since; return since ? [[i, since.lost ? 'lost' : since.calculated.join()]] : []; });
  assert.deepEqual(turns(opening(false)), [[2, 'enemy']]);
  assert.deepEqual(turns(opening(true)), [[2, 'lost']]);
  assert.deepEqual(turns(opening(true, 'enemy-2')), [[2, 'enemy']], 'the left side flinches, and the center attacks as usual');
  const row = [/Power Gem/, /Thunder Wave/, /^Head Smash/, /Power Gem/].reduce((at, label) => play(at, label), opening(true));
  assert.deepEqual(turns(row), [[2, 'lost'], [6, 'enemy-3']]);
  assert.deepEqual(undo(opening(true)).battle, play(play(s, /Power Gem/), /^Head Smash/, true).battle);
});
