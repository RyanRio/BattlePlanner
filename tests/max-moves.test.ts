// Max moves: which pairs have them, that a pair uses one per battle, and what does and doesn't boost them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, defaultSelection, previewAction, startSession, type BattleSession } from '../src/engine/battle-session.js';
import { hasMove } from '../src/engine/battle-state.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
import { moveActive } from '../src/engine/move-activation.js';
import { targetProtectionBypasses } from '../src/engine/proc-chance.js';
import { resolvePassiveMechanics } from '../src/engine/resolve-passives.js';
import { rotationMoves, searchRotation } from '../src/search/rotation-search.js';

const { pairs } = JSON.parse(readFileSync('data/normalized/structured-pairs.json', 'utf8')) as { pairs: StructuredPair[] };
const catalog = JSON.parse(readFileSync('data/normalized/mechanics-catalog.json', 'utf8'));
const lookup = { passives: resolvePassiveMechanics(catalog.passives), gridAbilities: new Map(catalog.gridAbilities.map((entry: any) => [entry.abilityId, entry.mechanic])) };
const BALL_GUY = '10282100000';
const pairOf = (id: string) => pairs.find((pair) => pair.id === id)!;
const nobody = (name: string): StructuredPair => ({ ...pairOf(BALL_GUY), id: name, displayName: name, moves: [], maxMoves: [], syncMove: null, passiveSkillIds: [], teamSkills: [], teamSkillIds: [], superawakening: undefined } as unknown as StructuredPair);
const build = (pair: StructuredPair) => ({ pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: 0, luckySkillId: null, selectedGridCellIds: [],
  isEx: false, exRoleUnlocked: false, gear: { attack: 0, specialAttack: 0 } }) as unknown as PairBuildSelection;
const session = (pair: StructuredPair, more: StructuredPair[] = []): BattleSession => startSession({ builds: [pair, ...more, nobody('x'), nobody('y')].slice(0, 3).map(build) as any, lookup: lookup as any,
  opponentCount: 3, weaknessTypeId: 5, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false,
  enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } } as any);
const move = (s: BattleSession, name: string) => s.actions.find((action) => action.moveName === name)!;
const play = (s: BattleSession, name: string): BattleSession => { const preview = previewAction(s, move(s, name)); return commitAction(s, preview, { selected: defaultSelection(preview) }); };
const damage = (s: BattleSession, name: string) => previewAction(s, move(s, name)).across!.total.at(-1)!.damage;
const withPair = (s: BattleSession, id: string, state: object): BattleSession => ({ ...s, battle: { ...s.battle, pairStates: { ...s.battle.pairStates, [id]: { ...s.battle.pairStates[id]!, ...state } } } });

test('49 pairs have max moves, and their texts are read', () => {
  const having = pairs.filter((pair) => pair.maxMoves?.length);
  assert.equal(having.length, 49);
  const unread = new Map(having.flatMap((pair) => pair.maxMoves!.flatMap((max) => decodeMoveBattleEffects(max, pair.id).unreadText?.map((text) => [max.name, text] as const) ?? [])));
  assert.deepEqual([...unread], []);
  assert.ok(having.every((pair) => pair.maxMoves!.every((max) => decodeMoveBattleEffects(max, pair.id).kind === 'max')));
});

test('a pair uses one max move per battle, whichever it is', () => {
  const [first, second] = pairOf('10000800001').maxMoves!;
  const s = session(pairOf('10000800001'));
  const physical = s.actions.find((action) => action.id === String(first!.id))!, special = s.actions.find((action) => action.id === String(second!.id))!;
  const preview = previewAction(s, physical), after = commitAction(s, preview, { selected: defaultSelection(preview) });
  assert.ok(rotationMoves(s).includes(special));
  for (const action of [physical, special]) {
    assert.throws(() => previewAction(after, action), /no uses remaining/);
    assert.equal(hasMove(after.battle, action), true);
    assert.ok(!rotationMoves(after).some((other) => other.id === action.id));
  }
});

test('Sygna Suit Ball Guy\'s max move: 3 off the countdown, none for the move itself, and Grassy Terrain', () => {
  const after = play(session(pairOf(BALL_GUY)), 'Max Overgrowth');
  assert.equal(after.battle.syncCountdown, session(pairOf(BALL_GUY)).battle.syncCountdown - 3);
  assert.ok(after.battle.fields.some((field) => field.id === 'Grassy Terrain'));
});

test('Moves ↑ Next and circles don\'t change a max move, and it doesn\'t use the Next effect up; sync buffs do', () => {
  const s = session(pairOf(BALL_GUY)), plain = damage(s, 'Max Overgrowth');
  const next = withPair(s, BALL_GUY, { specialMovesUpNext: 4 });
  assert.equal(damage(next, 'Max Overgrowth'), plain);
  assert.equal(play(next, 'Max Overgrowth').battle.pairStates[BALL_GUY]!.specialMovesUpNext, 4);
  const circle = { ...s, battle: { ...s.battle, fields: [{ kind: 'circle' as const, id: 'Galar Circle (Special)', side: 'allies' as const, remainingActions: null }] } };
  assert.ok(damage(circle, 'Buddy Chloroblast') > damage(s, 'Buddy Chloroblast'));
  assert.equal(damage(circle, 'Max Overgrowth'), plain);
  assert.ok(Math.abs(damage({ ...s, battle: { ...s.battle, syncBuffRanks: 2 } }, 'Max Overgrowth') / plain - 2) < 0.001);
});

test('"all opposing sync pairs" in a max move\'s text means all, though its damage hits one', () => {
  const s = session(pairOf('10247800000')), preview = previewAction(s, move(s, 'Max Wyrmwind'));
  assert.equal(preview.hitIds.length, 1);
  const after = play(s, 'Max Wyrmwind');
  assert.deepEqual(s.enemies.map((enemy) => after.battle.opponentStatRanks![enemy.id]!.attack), [-2, -2, -2]);
});

test('G-Max Stun Shock poisons or paralyzes: one pick for each enemy', () => {
  const s = session(pairOf('10011100000')), { outcomes } = previewAction(s, move(s, 'G-Max Stun Shock'));
  assert.deepEqual(defaultSelection({ outcomes } as any), []);
  const groups = new Map<string, number>();
  for (const outcome of outcomes) if (outcome.effect === 'status-condition') groups.set(outcome.group!, (groups.get(outcome.group!) ?? 0) + 1);
  assert.deepEqual([...groups.values()], [2, 2, 2]);
});

test('a move whose text ignores damage reducing passives gets past them', () => {
  const drumSolo = pairs.flatMap((pair) => pair.maxMoves ?? []).find((max) => max.name === 'G-Max Drum Solo')!;
  assert.deepEqual([...targetProtectionBypasses([], drumSolo.description)].sort(), ['critical-protection', 'damage-reduction-passives']);
  assert.equal(targetProtectionBypasses([], 'Never misses.').size, 0);
});

test('a buddy move that waits for a max move opens up with any ally\'s', () => {
  const owner = pairs.find((pair) => pair.moves.some((own) => /uses a max move one\stime/.test(own.description ?? '')))!;
  const name = owner.moves.find((own) => /uses a max move one\stime/.test(own.description ?? ''))!.name;
  const s = session(owner, [pairOf(BALL_GUY)]);
  assert.equal(moveActive(s, move(s, name)), false);
  const open = play(s, 'Max Overgrowth');
  assert.equal(moveActive(open, move(open, name)), true);
  assert.equal(moveActive(play(open, name), move(open, name)), false);
});

test('the rotation search uses max moves, once', () => {
  const found = searchRotation(session(pairOf(BALL_GUY)), { maxActions: 8, beamWidth: 4, starts: 1, tries: 50 });
  assert.equal(found.steps.filter((step) => step.action.kind === 'max').length, 1);
});
