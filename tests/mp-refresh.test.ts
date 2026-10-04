import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { initialBattleState, applyActionWithTeamTriggers, mpRefreshOutcomes } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

const description = 'Has a chance (30%) of restoring one MP of the user\u2019s move when that move is successful.';
const refresh: TypedMechanic = { kind: 'mp-refresh', trigger: 'move-success', target: 'self', chance: 0.3, amount: 1 };
const action: PlannerAction = { id: '29@ally', label: 'Limited move', actorPairId: 'user', kind: 'trainer-move', gaugeCost: 0, maximumUses: 2, effects: [] };
const decode = (text = description, childIds: number[] = []) => decodeKnownDamagePassive({ id: 13060202, name: 'MP Refresh 2', description: text, childIds });
const run = (selectedOutcomeIds: string[] = [], mechanics: TypedMechanic[] = [refresh], override: Partial<PlannerAction> = {}) => applyActionWithTeamTriggers(
  initialBattleState(['user', 'ally']), { ...action, ...override, selectedOutcomeIds }, new Map([['user', mechanics]]), [action]);

test('source records decode all three ranks and execute selected and unselected outcomes', async () => {
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  for (const [id, chance] of [[13060201, 0.2], [13060202, 0.3], [13060203, 0.4]] as const) {
    const record = catalog.passives.find((p: { id: number }) => p.id === id);
    assert.ok(record);
    const mechanics = decodeKnownDamagePassive(record);
    assert.deepEqual(mechanics, [{ ...refresh, chance }]);
    assert.deepEqual(decodeKnownDamagePassive({ ...record, name: 'Unrelated' }), mechanics);
    const outcomes = mpRefreshOutcomes(action, mechanics);
    assert.equal(outcomes[0]!.chance, chance);
    assert.equal(run([outcomes[0]!.id], mechanics).pairStates.user!.remainingUses['29'], 2);
    assert.equal(run([], mechanics).pairStates.user!.remainingUses['29'], 1);
  }
  assert.deepEqual(decode(description.replace('\u2019', "'")), [refresh]);
});

test('similar descriptions, child effects, and compound clauses remain unsupported', () => {
  for (const text of [description.replace('one MP', 'two MP'), description.replace('user\u2019s', 'target\u2019s'),
    description.replace('that move', 'a sync move'), description.replace('successful', 'used'),
    description.replace('30%', '0%'), description.replace('30%', '130%'),
    `${description} Raises the Speed of all allied sync pairs by two stat ranks when the user\u2019s move is successful.`,
    `Powers up moves by 20%. ${description}`]) assert.equal(decode(text)[0]!.kind, 'unsupported', text);
  assert.equal(decode(description, [123])[0]!.kind, 'unsupported');
});

test('restoration respects success, owner, move binding, limited uses, and sync scope', () => {
  const chosen = ['29@ally:mp-refresh:0'];
  const overrides: Partial<PlannerAction>[] = [{ successful: false }, { actorPairId: 'ally' }, { id: '30' }];
  for (const override of overrides) {
    const state = run(chosen, [{ ...refresh, moveId: 29 }], override);
    assert.equal(state.pairStates[override.actorPairId ?? 'user']!.remainingUses[override.id ?? '29'], 1);
  }
  const { maximumUses: _maximumUses, ...unlimitedAction } = action;
  const unlimited = applyActionWithTeamTriggers(initialBattleState(['user', 'ally']),
    { ...unlimitedAction, selectedOutcomeIds: chosen }, new Map([['user', [refresh]]]), [unlimitedAction]);
  assert.deepEqual(unlimited.pairStates.user!.remainingUses, {});
  assert.equal(mpRefreshOutcomes({ ...action, kind: 'sync' }, [refresh]).length, 0);
  assert.equal(run(chosen, [refresh], { kind: 'move' }).pairStates.user!.remainingUses['29'], 2);
});

test('independent stacked outcomes cap MP, repeat, share target variants, and cannot fund exhausted moves', () => {
  const effects = [refresh, { ...refresh, chance: 0.4 }];
  const outcomes = mpRefreshOutcomes(action, effects);
  assert.equal(outcomes.length, 2);
  assert.notEqual(outcomes[0]!.id, outcomes[1]!.id);
  for (const selected of [[outcomes[0]!.id], [outcomes[1]!.id], outcomes.map(o => o.id)]) {
    const first = run(selected, effects);
    assert.equal(first.pairStates.user!.remainingUses['29'], 2);
    assert.equal(first.pairStates.user!.actionUses['29'], 1);
    const next = applyActionWithTeamTriggers(first, { ...action, id: '29@user' }, new Map([['user', effects]]), [action]);
    assert.equal(next.pairStates.user!.remainingUses['29'], 1);
    assert.equal(first.pairStates.user!.remainingUses['29'], 2);
  }
  const exhausted = run([], [refresh], { maximumUses: 1 });
  assert.throws(() => applyActionWithTeamTriggers(exhausted, { ...action, selectedOutcomeIds: outcomes.map(o => o.id) }, new Map([['user', effects]]), [action]), /no uses remaining/);
});

test('real Adaman grid preserves MP refresh move binding and selection', async () => {
  const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  const gridAbilities = new Map<string, TypedMechanic>(catalog.gridAbilities.map((e: { abilityId: string; mechanic: TypedMechanic }) => [e.abilityId, e.mechanic]));
  const pair = pairs.find(p => p.id === '10284000000')!;
  const cells = pair.grid.filter(c => { const m = gridAbilities.get(c.abilityId); return m?.kind === 'additional-move-effect' && m.passiveSkillId === 13060202; });
  assert.ok(cells.length >= 2);
  const lookup = { gridAbilities, passives: new Map([[13060202, decode()]]) };
  for (const cell of cells) {
    const grid = gridAbilities.get(cell.abilityId) as Extract<TypedMechanic, { kind: 'additional-move-effect' }>;
    const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
    const effects = mechanicsForBuild(build, lookup);
    assert.deepEqual(effects.filter(m => m.kind === 'mp-refresh'), [{ ...refresh, moveId: grid.moveId }]);
    assert.equal(mpRefreshOutcomes({ ...action, id: `${grid.moveId}@ally` }, effects).length, 1);
    assert.equal(mpRefreshOutcomes({ ...action, id: `${grid.moveId + 1}` }, effects).length, 0);
    const boundAction = { ...action, id: `${grid.moveId}@ally` };
    const chosen = mpRefreshOutcomes(boundAction, effects)[0]!.id;
    const state = applyActionWithTeamTriggers(initialBattleState(['user']), { ...boundAction, selectedOutcomeIds: [chosen] }, new Map([['user', effects]]), [boundAction]);
    assert.equal(state.pairStates.user!.remainingUses[String(grid.moveId)], 2);

    assert.equal(mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup).filter(m => m.kind === 'mp-refresh').length, 0);
  }
  assert.deepEqual(lookup.passives.get(13060202), [refresh]);
});

test('mechanic language validates MP refresh', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([refresh, { ...refresh, moveId: 29 }])), [refresh, { ...refresh, moveId: 29 }]);
  for (const invalid of [{ chance: 0 }, { chance: 1.1 }, { chance: '0.3' }, { amount: 2 }, { amount: 0 },
    { target: 'all-allies' }, { trigger: 'entry' }, { moveId: -1 }, { moveId: '29' }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...refresh, ...invalid }])), /invalid MP refresh/);
  }
});
