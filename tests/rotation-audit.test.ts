// What replaying every saved rotation and calculating each hit in PoMaTools turned up (docs/POMATOOLS_COMPARISON.md, 2026-12-26).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { evaluateActionDamageAcross } from '../src/engine/action-damage.js';
import { commitAction, defaultSelection, previewAction, startSession, type BattleSession, type Builds } from '../src/engine/battle-session.js';
import { applyAction, effectiveAttackGaugeCost, initialBattleState } from '../src/engine/battle-state.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const file = (name: string) => new URL(`../data/normalized/${name}`, import.meta.url);
const { pairs } = JSON.parse(readFileSync(file('structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
const mechanics = await loadMechanicsCatalog(file('mechanics-catalog.json').pathname.replace(/^\/(\w:)/, '$1'));
const pairOf = (id: string) => pairs.find((pair) => String(pair.id) === id)!;
const DIANTHA = '10158900000', LYSANDRE = '10196110000', ELIO = '10122900000', KIERAN = '10357900000', KELDEO = '10158400000', VICTOR = '10242410001',
  KORRINA = '10012900000', LANA = '10160100000', FLANNERY = '10029400000', LACEY = pairs.find((pair) => pair.trackerPairId === '227|0210')!.id;

const start = (ids: string[], options: { grid?: Record<string, number[]>; weakness?: number; defense?: number } = {}): BattleSession => startSession({
  builds: ids.map((id) => ({ pair: pairOf(id), level: 200, potential: 20, moveLevel: 5, selectedGridCellIds: options.grid?.[id] ?? [], gear: { attack: 0, specialAttack: 0 } })) as unknown as Builds,
  lookup: mechanics, opponentCount: 3, weaknessTypeId: options.weakness ?? 18, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false,
  enemy: { defense: options.defense ?? 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } as never });
const play = (s: BattleSession, label: string) => {
  const preview = previewAction(s, s.actions.find((action) => action.label === label)!);
  return commitAction(s, preview, { selected: defaultSelection(preview) });
};
const damageOf = (s: BattleSession, label: string) => {
  const result = evaluateActionDamageAcross(s.battle, s.actions.find((action) => action.label === label)!, { builds: s.builds, mechanics, enemy: s.enemies[0]!,
    weaknessTypeId: s.context.weaknessTypeId, opponentCount: 3 }, s.enemies, 'enemy')!.perEnemy[0]!.evaluation!;
  const damage = result!.damage!;
  return { ...damage, text: damage.trace.map((line) => `${line.label}: ${line.operation}`).join('\n') };
};

test('Sync Move ↑ Next stops at ten ranks, like the other two', () => {
  const grant = (next: 'sync' | 'physical'): PlannerAction => ({ id: '1', label: 'x', actorPairId: 'a', kind: 'trainer-move', gaugeCost: 0,
    effects: [{ kind: 'grant-next', next, ranks: 7, target: 'self' }] });
  let state = initialBattleState(['a', 'b', 'c']);
  for (const next of ['sync', 'sync', 'physical', 'physical'] as const) state = applyAction(state, grant(next));
  assert.equal(state.pairStates.a!.syncMoveUpNext, 10);
  assert.equal(state.pairStates.a!.physicalMovesUpNext, 10);
});

test("a type's Team Skill also helps that type's attacks from a pair of another type", () => {
  const cell = pairOf(VICTOR).grid.find((candidate) => candidate.learnsMoveId === 370)!.cellId;
  const teamSkills = (others: string[]) => Number(damageOf(start([VICTOR, ...others], { grid: { [VICTOR]: [cell] } }), 'Close Combat').text.match(/Team Skills \+(\d+)/)![1]);
  assert.equal(teamSkills([KELDEO, LACEY]), 0, 'one Fighting pair gives nothing');
  assert.equal(teamSkills([KELDEO, KORRINA]), 56);
});

test("Secret Sword goes against the target's Defense", () => {
  const damage = (defense: number) => damageOf(start([KELDEO, LACEY, ELIO], { weakness: 7, defense }), 'Secret Sword').defense;
  assert.ok(damage(166) > damage(83) * 1.9);
});

test('opponents take 20% more special damage from the whole team with SSA Lysandre & Chi-Yu', () => {
  const s = start([DIANTHA, LYSANDRE, LACEY]);
  const extra = /Opponents take more special damage[^\n]*/;
  assert.match(damageOf(s, 'Almighty Dazzling Gleam').text, extra);
  assert.doesNotMatch(damageOf(start([DIANTHA, ELIO, LACEY]), 'Almighty Dazzling Gleam').text, extra);
  const swap = damageOf(start([ELIO, LYSANDRE, LACEY], { weakness: 17 }), 'Sunsteel Strike');
  assert.doesNotMatch(swap.text, extra, 'physical attacks get nothing');
});

test("Champion Elio & Necrozma's attacks cost one more gauge slot and are 1.5 times as strong", () => {
  const s = start([ELIO, LACEY, DIANTHA], { weakness: 17 });
  assert.equal(s.battle.pairStates[ELIO]!.attackRank, 6);
  const action = s.actions.find((candidate) => candidate.label === 'Sunsteel Strike')!;
  assert.equal(effectiveAttackGaugeCost(action, mechanics.passives.get(99026501)!, s.battle), action.gaugeCost + 1);
  assert.match(damageOf(s, 'Sunsteel Strike').text, /× 1\.5/);
});

test('moves that need fewer gauge slots in a form or on a field', () => {
  const s = start([DIANTHA, LACEY, KIERAN]);
  const gleam = s.actions.find((action) => action.label === 'Almighty Dazzling Gleam')!;
  assert.equal(effectiveAttackGaugeCost(gleam, [], s.battle), 4);
  const mega = play({ ...s, battle: { ...s.battle, syncCountdown: 0 } }, 'Sudden Light Divine Moonblast');
  assert.equal(effectiveAttackGaugeCost(gleam, [], mega.battle), 2);
  const cut = decodeMoveBattleEffects(pairOf(LANA).moves.find((move) => move.name === 'Neo Psycho Cut')!, LANA);
  assert.deepEqual(cut.gaugeCut, { slots: 2, while: 'Psychic Terrain' });
});

test("Cuprite Tera Blast is ten times as strong three times, while the team has no sync buff", () => {
  const s = start([FLANNERY, LACEY, ELIO], { weakness: 2 });
  const power = (uses: number, syncBuffRanks = 0) => damageOf({ ...s, battle: { ...s.battle, syncBuffRanks,
    pairStates: { ...s.battle.pairStates, [FLANNERY]: { ...s.battle.pairStates[FLANNERY]!, actionUses: { 4055: uses } } } } }, 'Cuprite Tera Blast').movePower;
  assert.ok(power(2) > power(3) * 9);
  assert.equal(power(0, 1), power(3));
});

test('a passive that says more than what is read stays unsupported', () => {
  const read = (name: string, description: string) => decodeKnownDamagePassive({ id: 1, name, description, childIds: [] }).map((mechanic) => mechanic.kind);
  const COUNTDOWN = 'Reduces the user’s sync move countdown by one the first time it enters a battle each battle.';
  const EXTENSION = 'Extends the duration of the Rock Zone when the zone turns into a Rock Zone while the user is on the field.';
  assert.deepEqual(read('Debut: Sync CD ↓ 1', COUNTDOWN), ['countdown-reduction']);
  assert.deepEqual(read('Debut: Sync CD ↓ & more', `${COUNTDOWN} Raises the user’s Attack by six stat ranks the first time it enters a battle each battle.`), ['unsupported']);
  assert.deepEqual(read('Rock Zone Extension 3', EXTENSION), ['field-duration-extension']);
  assert.deepEqual(read('1st Hit: Rock Zone & Extension 3', `Turns the field of play’s zone into a Rock Zone the first time the user’s attack move is successful each battle. ${EXTENSION}`), ['unsupported']);
});

test('the same team passive on two pairs counts once, different ones for the same theme add up', () => {
  const ARC_BLUE = '10021910000', ARC_ETHAN = '10112900000', ANNI_BLUE = '10021400000', RED = pairs.find((pair) => pair.trackerPairId === '084|0025|2')!.id;
  const boosts = (ids: string[], theme: string) => damageOf(start(ids, { weakness: 10 }), 'Almighty Air Slash').text.match(new RegExp(`${theme} team scaling \\+\\d+%`, 'g'));
  assert.deepEqual(boosts([ARC_BLUE, ARC_ETHAN, LACEY], 'Flying'), ['Flying team scaling +20%'], 'Sky Myth');
  assert.equal(boosts([ARC_BLUE, ANNI_BLUE, RED], 'Kanto')!.length, 2, "Kanto's Wings of Mercy and Another Kanto Origin");
});
