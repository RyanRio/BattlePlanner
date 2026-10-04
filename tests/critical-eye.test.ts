import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { initialBattleState, applyActionWithTeamTriggers } from '../src/engine/battle-state.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

const description = 'Raises the user\u2019s critical-hit rate by one stat rank when its move is successful.';
const decode = (text = description, childIds: number[] = []) => decodeKnownDamagePassive({
  id: 18094401, name: 'Critical Eye 1', description: text, childIds,
});
const mechanic: TypedMechanic = { kind: 'move-success-self-stat', stat: 'criticalRate', ranks: 1 };
const action: PlannerAction = { id: '13010', label: 'Move', actorPairId: 'user', kind: 'move', gaugeCost: 0, effects: [] };
const run = (effects: TypedMechanic[] = decode(), override: Partial<PlannerAction> = {}, state = initialBattleState(['user', 'ally'])) =>
  applyActionWithTeamTriggers(state, { ...action, ...override }, new Map([['user', effects]]), [action]);

test('Critical Eye uses full source text and source ranks, not its name', () => {
  assert.deepEqual(decode(), [mechanic]);
  for (const [word, ranks] of [['one', 1], ['two', 2], ['three', 3], ['1', 1]] as const) {
    const text = description.replace('one stat rank', `${word} stat ranks`).replace('\u2019', "'");
    assert.deepEqual(decodeKnownDamagePassive({ id: 18094401, name: 'Unrelated name', description: text, childIds: [] }), [{ ...mechanic, ranks }]);
  }
  for (const text of [description + ' Restores one MP.', 'Powers up moves. ' + description,
    description + ' Raises the Speed of all allied sync pairs by one stat rank when the user\u2019s move is successful.',
    description.replace('user\u2019s', 'target\u2019s'), description.replace('its move', 'its sync move'),
    description.replace('successful', 'used'), description.replace('one', 'four'), description.replace('one', 'zero'),
    description.replace('Raises', 'Has a chance of raising'), description.replace('\u2019', '?')]) {
    assert.equal(decode(text)[0]?.kind, 'unsupported', text);
  }
  assert.equal(decode(description, [123])[0]?.kind, 'unsupported');
});

test('self boosts repeat, stack, cap at three and leave allies unchanged', () => {
  const first = run();
  assert.equal(first.pairStates.user?.criticalRateRank, 1);
  assert.equal(first.pairStates.ally?.criticalRateRank, 0);
  assert.equal(first.pairStates.user?.speedRank, 0);
  const second = run(decode(), {}, first);
  assert.equal(second.pairStates.user?.criticalRateRank, 2);
  assert.equal(run(decode(), {}, second).pairStates.user?.criticalRateRank, 3);
  assert.equal(run([mechanic, mechanic], {}, second).pairStates.user?.criticalRateRank, 3);
  assert.equal(first.pairStates.user?.criticalRateRank, 1);
});

test('failed moves, other actors, syncs and inactive mechanics do not activate', () => {
  for (const override of [{ successful: false }, { actorPairId: 'ally' }, { kind: 'sync' as const }]) {
    const initial = { ...initialBattleState(['user', 'ally']), syncCountdown: 0 };
    const state = run(decode(), override, initial);
    assert.equal(state.pairStates.user?.criticalRateRank, 0);
    assert.equal(state.pairStates.ally?.criticalRateRank, 0);
  }
  assert.equal(run([]).pairStates.user?.criticalRateRank, 0);
  assert.equal(run(decode(), { kind: 'trainer-move', successful: true }).pairStates.user?.criticalRateRank, 1);
  assert.equal(run([{ ...mechanic, moveId: 13010 }], { id: '13010@ally' }).pairStates.user?.criticalRateRank, 1);
  assert.equal(run([{ ...mechanic, moveId: 13010 }], { id: '12154' }).pairStates.user?.criticalRateRank, 0);
});

test('both relevant real grids preserve move bindings and tile activation', async () => {
  const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  const gridAbilities = new Map<string, TypedMechanic>(catalog.gridAbilities.map((entry: { abilityId: string; mechanic: TypedMechanic }) => [entry.abilityId, entry.mechanic]));
  const lookup = { gridAbilities, passives: new Map([[18094401, decode()]]) };
  for (const [pairId, cellId, moveId] of [['10301000000', 1030100034, 13010], ['10215400000', 1021540036, 12154]] as const) {
    const pair = pairs.find((p) => p.id === pairId)!;
    assert.ok(pair);
    const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cellId], gear: { attack: 0, specialAttack: 0 } };
    const effects = mechanicsForBuild(build, lookup);
    assert.deepEqual(effects.filter((m) => m.kind === 'move-success-self-stat'), [{ ...mechanic, moveId }]);
    assert.equal(run(effects, { id: String(moveId) }).pairStates.user?.criticalRateRank, 1);
    assert.equal(run(effects, { id: String(moveId + 1) }).pairStates.user?.criticalRateRank, 0);
    assert.equal(run(mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup), { id: String(moveId) }).pairStates.user?.criticalRateRank, 0);
  }
  assert.deepEqual(lookup.passives.get(18094401), [mechanic]);
});

test('mechanic language validates rank parameters and optional move binding', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic, { ...mechanic, moveId: 13010 }])), [mechanic, { ...mechanic, moveId: 13010 }]);
  for (const invalid of [{ ranks: 0 }, { ranks: 4 }, { ranks: 1.5 }, { ranks: '1' }, { stat: 'speed' },
    { target: 'all-allies' }, { chance: 0.5 }, { moveId: 0 }, { moveId: -1 }, { moveId: '13010' }, { moveId: 1.5 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, ...invalid }])), /invalid move success self stat/);
  }
});
