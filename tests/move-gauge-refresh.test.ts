import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { initialBattleState, applyActionWithTeamTriggers, moveGaugeRefreshOutcomes } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

const description = 'Has a chance (40%) of charging the user\u2019s move gauge by one when its move is successful.';
const decode = (text = description, childIds: number[] = []) => decodeKnownDamagePassive({ id: 12020103,
  name: 'Move Gauge Refresh 3', description: text, childIds });
const refresh: TypedMechanic = { kind: 'move-gauge-refresh', trigger: 'move-success', target: 'self', chance: 0.4, amount: 1 };
const action: PlannerAction = { id: '29', label: 'Move', actorPairId: 'user', kind: 'move', gaugeCost: 3, effects: [] };
const run = (chosen: number[], effects: TypedMechanic[] = [refresh, refresh], override: Partial<PlannerAction> = {}) => {
  const move = { ...action, ...override };
  const outcomes = moveGaugeRefreshOutcomes(move, effects);
  return applyActionWithTeamTriggers(initialBattleState(['user', 'ally']), {
    ...move, selectedOutcomeIds: chosen.flatMap((index) => outcomes[index] ? [outcomes[index]!.id] : []),
  }, new Map([['user', effects]]), [move]);
};

test('all family ranks use explicit source percentages rather than names', async () => {
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  for (const [id, chance] of [[12020102, 0.3], [12020103, 0.4], [12020104, 0.5], [12020105, 0.6]] as const) {
    const record = catalog.passives.find((entry: { id: number }) => entry.id === id);
    assert.ok(record);
    assert.deepEqual(decodeKnownDamagePassive(record), [{ ...refresh, chance }]);
    assert.deepEqual(decodeKnownDamagePassive({ ...record, name: 'Unrelated name' }), [{ ...refresh, chance }]);
    const mechanic = decodeKnownDamagePassive(record);
    assert.equal(run([0], mechanic).moveGauge, 4);
    assert.equal(run([], mechanic).moveGauge, 3);
  }
  assert.deepEqual(decode(description.replace('\u2019', "'")), [refresh]);
});

test('similar triggers, targets, and compound clauses remain unsupported', () => {
  for (const text of [description.replace('its move', 'its sync move'),
    description.replace('user\u2019s', 'target\u2019s'), description.replace('successful', 'used'),
    description.replace('40%', '140%'), description.replace('40%', '0%'),
    description.replace('one', 'several'), description.replace('user\u2019s', 'user?s'),
    `${description} Raises the Speed of all allied sync pairs by two stat ranks when the user\u2019s move is successful.`,
    `Powers up moves by 20%. ${description}`]) {
    assert.equal(decode(text)[0]?.kind, 'unsupported', text);
  }
  assert.equal(decode(description, [123])[0]?.kind, 'unsupported');
});

test('stacked refresh chances are separate, optional, and repeatable', () => {
  const outcomes = moveGaugeRefreshOutcomes(action, [refresh, { ...refresh, chance: 0.6 }]);
  assert.equal(outcomes.length, 2);
  assert.notEqual(outcomes[0]!.id, outcomes[1]!.id);
  assert.deepEqual(outcomes.map((outcome) => outcome.chance), [0.4, 0.6]);
  assert.equal(run([]).moveGauge, 3);
  assert.equal(run([0]).moveGauge, 4);
  assert.equal(run([1]).moveGauge, 4);
  assert.equal(run([0, 1]).moveGauge, 5);
  const first = run([0, 1]);
  const second = applyActionWithTeamTriggers(first, { ...action, selectedOutcomeIds: outcomes.map((o) => o.id) },
    new Map([['user', [refresh, refresh]]]), [action]);
  assert.equal(second.moveGauge, 4);
  assert.equal(first.moveGauge, 5);
});

test('failed moves, other owners, syncs, and unselected outcomes cannot refresh', () => {
  assert.equal(run([0], [refresh], { successful: false }).moveGauge, 3);
  assert.equal(run([0], [refresh], { actorPairId: 'ally' }).moveGauge, 3);
  assert.equal(run([], [refresh], { kind: 'trainer-move', gaugeCost: 0 }).moveGauge, 6);
  const sync = { ...action, kind: 'sync' as const, gaugeCost: 0, selectedOutcomeIds: ['29:gauge-refresh:0'] };
  assert.equal(moveGaugeRefreshOutcomes(sync, [refresh]).length, 0);
  const initial = { ...initialBattleState(['user']), moveGauge: 2, syncCountdown: 0 };
  assert.equal(applyActionWithTeamTriggers(initial, sync, new Map([['user', [refresh]]]), [sync]).moveGauge, 2);
  assert.equal(run([0], [refresh], { kind: 'trainer-move', gaugeCost: 2 }).moveGauge, 5);
});

test('refresh is applied after payment, capped at six, and cannot fund an illegal move', () => {
  assert.equal(run([0, 1], [refresh, refresh], { gaugeCost: 1 }).moveGauge, 6);
  const initial = { ...initialBattleState(['user']), moveGauge: 2 };
  assert.throws(() => applyActionWithTeamTriggers(initial, { ...action, selectedOutcomeIds: ['29:gauge-refresh:0'] },
    new Map([['user', [refresh]]]), [action]), /needs 3 gauge/);
  assert.equal(initial.moveGauge, 2);
});

test('real in-scope grid tiles preserve binding and inactive tiles do not apply', async () => {
  const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  const gridAbilities = new Map<string, TypedMechanic>(catalog.gridAbilities.map((entry: { abilityId: string; mechanic: TypedMechanic }) => [entry.abilityId, entry.mechanic]));
  const pair = pairs.find((p) => p.id === '10284000000')!;
  const cell = pair.grid.find((c) => {
    const m = gridAbilities.get(c.abilityId);
    return m?.kind === 'additional-move-effect' && [12020102, 12020103, 12020104, 12020105].includes(m.passiveSkillId);
  })!;
  assert.ok(cell);
  const grid = gridAbilities.get(cell.abilityId) as Extract<TypedMechanic, { kind: 'additional-move-effect' }>;
  const record = catalog.passives.find((p: { id: number }) => p.id === grid.passiveSkillId);
  const lookup = { gridAbilities, passives: new Map([[grid.passiveSkillId, decodeKnownDamagePassive(record)]]) };
  const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
  const effects = mechanicsForBuild(build, lookup);
  const bound = effects.filter((m) => m.kind === 'move-gauge-refresh');
  assert.deepEqual(bound, [{ ...decodeKnownDamagePassive(record)[0], moveId: grid.moveId }]);
  assert.equal(mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup).filter((m) => m.kind === 'move-gauge-refresh').length, 0);
  assert.equal(run([0], effects, { id: `${grid.moveId}@ally` }).moveGauge, 4);
  assert.equal(run([0], effects, { id: `${grid.moveId + 1}` }).moveGauge, 3);
  assert.equal(lookup.passives.get(grid.passiveSkillId)?.[0] && 'moveId' in lookup.passives.get(grid.passiveSkillId)![0]!, false);
});

test('mechanic language validates refresh parameters and bindings', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([refresh, { ...refresh, moveId: 29 }])), [refresh, { ...refresh, moveId: 29 }]);
  for (const invalid of [{ chance: 0 }, { chance: 1.1 }, { chance: '0.4' }, { amount: 0 }, { amount: 1.5 },
    { amount: 7 }, { target: 'all-allies' }, { trigger: 'entry' }, { moveId: -1 }, { moveId: '29' }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...refresh, ...invalid }])), /invalid move gauge refresh/);
  }
});
