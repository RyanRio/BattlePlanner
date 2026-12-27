import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { changeStartingSyncBuffs, clearEnemyCondition, commitAction, defaultSelection, fromReference, previewAction, recordHp,
  recordOpponentAction, selectedEnemy, setTarget, startSession, toReference, toggleFainted, undo, type Builds } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const attackers = pairs.filter((p) => p.syncMove && !p.forms && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status' && m.target === 'OpponentSingle')).slice(0, 3);
const builds = attackers.map((pair): PairBuildSelection => ({ pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })) as Builds;
const start = () => startSession({ builds, lookup, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] },
  enemyHp: [100000, 120000, 0], opponentCount: 3, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false });
const single = () => {
  const session = start();
  const move = attackers[0]!.moves.find((m) => m.basePower > 0 && m.category !== 'Status' && m.target === 'OpponentSingle')!;
  return { session, action: session.actions.find((a) => a.actorPairId === attackers[0]!.id && a.id === String(move.id))! };
};

test('a session starts with three enemies, previews and commits per enemy, and undoes', () => {
  const { session, action } = single();
  assert.deepEqual(session.enemies.map((e) => [e.id, e.maxHp]), [['enemy', 100000], ['enemy-2', 120000], ['enemy-3', undefined]]);
  const targeted = setTarget(session, 'enemy-2');
  const preview = previewAction(targeted, action);
  assert.deepEqual(preview.hitIds, ['enemy-2']);
  assert.ok(preview.across!.total.at(-1)!.damage > 0);
  const after = commitAction(targeted, preview, { selected: defaultSelection(preview), observedDamage: 1234, durationSeconds: 2 });
  assert.equal(after.history.length, 1);
  assert.deepEqual(after.history[0]!.perEnemy.map((p) => p.targetId), ['enemy-2']);
  assert.equal(after.history[0]!.observedDamage, 1234);
  assert.equal(targeted.history.length, 0, 'the input session is not mutated');
  assert.equal(undo(after).history.length, 0);
  assert.deepEqual(undo(after).battle, targeted.battle);
});

test('explicit events: HP, fainting (with the field count), condition endings, enemy actions', () => {
  let { session } = single();
  session = recordHp(session, attackers[0]!.id, 40);
  assert.equal(session.battle.pairStates[attackers[0]!.id]!.currentHPPercent, 40);
  session = toggleFainted(session, 'enemy');
  assert.equal(session.battle.opponentsOnField, 2);
  assert.equal(selectedEnemy(session).id, 'enemy-2', 'the target moves to an enemy on the field');
  assert.throws(() => toggleFainted(toggleFainted(session, 'enemy-2'), 'enemy-3'), /at least one/i);
  session = { ...session, enemies: session.enemies.map((e) => e.id === 'enemy-2' ? { ...e, conditions: ['Burned'] } : e) };
  session = clearEnemyCondition(session, 'enemy-2', 'Burned');
  assert.deepEqual(session.enemies.find((e) => e.id === 'enemy-2')!.conditions, []);
  const hit = recordOpponentAction(session, { actorTargetId: 'enemy-3', kind: 'move', damageCategory: 'physical', targetPairId: attackers[1]!.id, baseDamage: 1000 });
  assert.equal(hit.damage, 1000);
  assert.equal(hit.session.history.length, session.history.length + 1);
});

test('references round-trip, and ticket changes recalculate damage', () => {
  const { session, action } = single();
  const preview = previewAction(session, action);
  const after = commitAction(session, preview, { selected: defaultSelection(preview) });
  const reference = toReference(after);
  assert.equal(reference.schemaVersion, 2);
  const restored = fromReference(JSON.parse(JSON.stringify(reference)), pairs, lookup);
  assert.deepEqual(restored.history.map((t) => t.calculatedDamage), after.history.map((t) => t.calculatedDamage));
  assert.deepEqual(restored.enemies.map((e) => e.id), after.enemies.map((e) => e.id));
  const fiveTickets = changeStartingSyncBuffs(after, 5);
  assert.equal(fiveTickets.initialBattle.syncBuffRanks, 5);
  // Sync buff ×(1 + 0.5 × ranks) on all damage (docs/DAMAGE_ENGINE.md): 5 buffs = ×3.5, before rounding.
  assert.ok(Math.abs(fiveTickets.history[0]!.calculatedDamage / after.history[0]!.calculatedDamage - 3.5) < 0.1);
});

test('a condition the move leaves counts for passives that check it on the same hit, not for its damage', () => {
  // User-confirmed 2026-12-27: Arc Suit Blue's Sacred Hurricane confuses first, then his grid sees an attack on a confused opponent.
  const blue = pairs.find((p) => p.id === '10021910000')!;
  const team = [{ pair: blue, moveLevel: 5, selectedGridCellIds: [1002191120, 1002191125], gear: { attack: 0, specialAttack: 0 } }, ...builds.slice(0, 2)] as Builds;
  const fresh = (conditions: string[] = []) => startSession({ builds: team, lookup, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions },
    opponentCount: 3, weaknessTypeId: 10, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false });
  const play = (session: ReturnType<typeof fresh>, id: string, tick: RegExp) => {
    const preview = previewAction(session, session.actions.find((a) => a.actorPairId === blue.id && a.id === id)!);
    const picked = preview.outcomes.filter((o) => o.optional && tick.test(o.label)).map((o) => o.id);
    const after = commitAction(session, preview, { selected: [...defaultSelection(preview), ...picked] });
    return { preview, picked, next: after.battle.pairStates[blue.id]!.superEffectiveUpNext, conditions: after.enemies.map((e) => e.conditions) };
  };
  const hurricane = play(fresh(), '6158', /Supereffective Next/);
  assert.equal(hurricane.picked.length, 1);
  assert.equal(hurricane.next, true);
  assert.deepEqual(hurricane.conditions, [['Confused'], ['Confused'], ['Confused']]);
  assert.equal(play(fresh(), '6158', /^$/).next, false, 'only when it procs');
  assert.deepEqual(hurricane.preview.across!.total, play(fresh(['Confused']), '6158', /^$/).preview.across!.total);
  // Air Slash's flinch is a chance: without it there is nothing for the cell to see.
  assert.equal(play(fresh(), '403', /Supereffective Next/).next, false);
  assert.equal(play(fresh(), '403', /Supereffective Next|Flinching/).next, true);
});

test('weather that is only there to wear off stays on the field, but no damage counts it', () => {
  const pair = pairs.find((p) => p.syncMove && !p.forms && p.moves.some((m) => m.basePower > 0 && m.typeId === 2 && m.target === 'OpponentSingle'))!;
  const team = [{ ...builds[0], pair }, ...builds.filter((b) => b.pair.id !== pair.id).slice(0, 2)] as Builds, fire = pair.moves.find((m) => m.basePower > 0 && m.typeId === 2 && m.target === 'OpponentSingle')!;
  const deal = (sun: boolean, weatherWearsOff: boolean) => {
    const session = startSession({ builds: team, lookup, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] },
      opponentCount: 1, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false, weatherWearsOff,
      initialFields: sun ? [{ kind: 'weather', id: 'Sun', side: 'opponents', remainingActions: null }] : [] });
    const action = session.actions.find((a) => a.actorPairId === pair.id && a.id === String(fire.id))!, after = commitAction(session, previewAction(session, action), { selected: [] });
    return { damage: after.history[0]!.calculatedDamage, weather: after.battle.fields.some((f) => f.kind === 'weather') };
  };
  assert.ok(deal(true, false).damage > deal(false, false).damage);
  assert.deepEqual(deal(true, true), { damage: deal(false, false).damage, weather: true });
});
