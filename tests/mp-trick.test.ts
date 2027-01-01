// MP trick (Ryan, January 1, 2027): a move queued behind another pair's sync move still works after its own passive took its last MP.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, previewAction, recordHp, startSession, undo, type BattleSession } from '../src/engine/battle-session.js';
import { isMpTrick } from '../src/engine/battle-state.js';
import { resolvePassiveMechanics } from '../src/engine/resolve-passives.js';
import { rotationMoves } from '../src/search/rotation-search.js';

const { pairs } = JSON.parse(readFileSync('data/normalized/structured-pairs.json', 'utf8')) as { pairs: StructuredPair[] };
const catalog = JSON.parse(readFileSync('data/normalized/mechanics-catalog.json', 'utf8'));
const lookup = { passives: resolvePassiveMechanics(catalog.passives), gridAbilities: new Map(catalog.gridAbilities.map((entry: any) => [entry.abilityId, entry.mechanic])) };
const MISTY = '10110900000', AKARI = '10291400000', GLADION = '10119900000', URBAIN = '10367000000';
const ALLY = '10282100000', THIRD = '10000800001', MP_REFRESH_LUCKY = 13060202;
/** At 1/5 Arc Misty doesn't have the 0 MP restore that 5/5 brings. */
const build = (id: string, cells: number[] = [], luckySkillId: number | null = null, moveLevel = 5) => ({ pair: pairs.find((pair) => pair.id === id)!, level: 200, potential: 20, moveLevel, superawakeningLevel: 0,
  luckySkillId, selectedGridCellIds: cells, isEx: false, exRoleUnlocked: false, gear: { attack: 0, specialAttack: 0 } }) as unknown as PairBuildSelection;
const PLAIN_MISTY = () => build(MISTY, [], null, 1);
const session = (own: PairBuildSelection): BattleSession => startSession({ builds: [own, build(ALLY), build(THIRD)], lookup, opponentCount: 1, weaknessTypeId: 3, syncCountdown: 0, syncBuffRanks: 0,
  enforceGauge: false, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } } as any);

const find = (s: BattleSession, id: string, move: number) => s.actions.find((action) => action.actorPairId === id && Number(action.id.split('@')[0]) === move)!;
/** Plays a move; `lucky` = its MP Refresh happens. */
const play = (s: BattleSession, id: string, move: number, lucky = false): BattleSession => {
  const preview = previewAction(s, find(s, id, move));
  const refresh = preview.outcomes.filter((o) => /MP \+1/.test(o.label)).map((o) => o.id);
  if (lucky) assert.ok(refresh.length, 'has an MP Refresh');
  return commitAction(s, preview, { selected: [...preview.outcomes.filter((o) => !o.optional).map((o) => o.id), ...(lucky ? refresh : [])] });
};
const sync = (s: BattleSession, id: string): BattleSession => {
  const ready = { ...s, battle: { ...s.battle, syncCountdown: 0 } }, action = ready.actions.find((a) => a.actorPairId === id && a.kind === 'sync')!;
  return commitAction(ready, previewAction(ready, action), { selected: [] });
};
const mp = (s: BattleSession, id: string, move: number) => s.battle.pairStates[id]!.remainingUses[move];
/** Kanto Analysis once, then an ally's sync takes the other MP. */
const queued = (own: PairBuildSelection, move: number) => sync(play(session(own), own.pair.id, move), ALLY);

test('a move that an ally\'s sync left at 0 MP can be used right after it, and stays at 0', () => {
  const s = queued(PLAIN_MISTY(), 8201), action = find(s, MISTY, 8201);
  assert.equal(mp(s, MISTY, 8201), 0);
  assert.ok(isMpTrick(s.battle, action) && rotationMoves(s).includes(action));
  const after = play(s, MISTY, 8201);
  assert.equal(after.battle.pairStates[MISTY]!.actionUses[8201], 2, 'the move itself happens');
  assert.equal(mp(after, MISTY, 8201), 0);
  assert.throws(() => previewAction(after, action), /no uses remaining/);
  assert.ok(isMpTrick(undo(after).battle, action), 'taking it back brings the trick back');
});

test('only right after the sync: another action in between ends it, an HP change doesn\'t', () => {
  const s = queued(PLAIN_MISTY(), 8201), action = find(s, MISTY, 8201);
  const other = s.actions.find((a) => a.actorPairId === THIRD && a.kind === 'move' && !a.maximumUses)!;
  assert.throws(() => previewAction(play(s, THIRD, Number(other.id.split('@')[0])), action), /no uses remaining/);
  assert.ok(previewAction(recordHp(s, MISTY, 50), action));
});

test('not behind the pair\'s own sync, nor for a move that had no MP before the sync', () => {
  const own = sync(play(session(PLAIN_MISTY()), MISTY, 8201), MISTY);
  assert.equal(mp(own, MISTY, 8201), 0);
  assert.throws(() => previewAction(own, find(own, MISTY, 8201)), /no uses remaining/);
  const empty = sync(play(play(session(PLAIN_MISTY()), MISTY, 8201), MISTY, 8201), ALLY);
  assert.throws(() => previewAction(empty, find(empty, MISTY, 8201)), /no uses remaining/);
});

test('an MP Refresh during the trick gives 1 MP, which the next ally sync takes as usual', () => {
  const one = play(queued(build(MISTY, [], MP_REFRESH_LUCKY, 1), 8201), MISTY, 8201, true);
  assert.equal(mp(one, MISTY, 8201), 1);
  const next = sync(one, ALLY);
  assert.equal(mp(next, MISTY, 8201), 0);
  assert.ok(next.battle.mpTrick?.[MISTY]?.includes('8201'), 'and it works again');
});

/** Pair, move, and the grid cell with "the first time the remaining MP is zero, restore one". */
for (const [name, id, move, cell, uses] of [['Arc Misty', MISTY, 8201, 1011090009, 1], ['Arc Gladion', GLADION, 8218, 1011990008, 1],
  ['Urbain', URBAIN, 8216, 1036700011, 1], ['Summer Akari', AKARI, 18500, 1029140045, 2]] as const) {
  test(`${name}: with the 0 MP restore the trick reaches 2 MP, and later syncs leave the MP alone`, () => {
    let s = session(build(id, [cell], MP_REFRESH_LUCKY));
    for (let i = 0; i < uses; i++) s = play(s, id, move);
    s = sync(s, ALLY);
    assert.equal(mp(s, id, move), 0);
    const one = play(s, id, move);
    assert.equal(mp(one, id, move), 1);
    assert.equal(mp(sync(one, ALLY), id, move), 1, 'stopped without an MP Refresh too');
    const two = play(s, id, move, true);
    assert.equal(mp(two, id, move), 2);
    const later = sync(two, ALLY);
    assert.equal(mp(later, id, move), 2);
    assert.equal(mp(play(play(later, id, move), id, move), id, move), 0, 'the move can still be used');
  });
}

test('without the trick the 0 MP restore leaves the sync passive working', () => {
  const s = play(play(session(build(MISTY, [1011090009])), MISTY, 8201), MISTY, 8201);
  assert.equal(mp(s, MISTY, 8201), 1);
  assert.equal(mp(sync(s, ALLY), MISTY, 8201), 0);
});

test('a stopped passive does nothing else either: no circle, no Next', () => {
  const two = play(queued(build(MISTY, [1011090009]), 8201), MISTY, 8201);
  const applied = (s: BattleSession) => (s.battle.fieldApplications ?? []).filter((field) => field.kind === 'circle').length;
  assert.equal(applied(sync(two, ALLY)), applied(two));
});
