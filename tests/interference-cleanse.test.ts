import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyFlinchEvent, applyInterferenceEvent, applyStatusInfliction, initialBattleState } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const description = 'Removes the confused, flinching, and trapped conditions from the user the first time they are inflicted each battle.';
const mechanic: TypedMechanic = { kind: 'interference-cleanse', trigger: 'interference-inflicted', target: 'self', scope: 'confused-flinching-trapped', usesPerBattle: 1 };
const decode = (text = description, childIds: number[] = []) => decodeKnownDamagePassive({ id: 17030301, name: 'Quick Cure', description: text, childIds });
const conditions = ['confused', 'flinching', 'trapped'] as const;
const team = new Map([['user', [mechanic, mechanic]]]);

test('raw description supports reusable full-description decoding', async () => {
  const raw = await readFile(new URL('../data/raw/brybry-structured/data__lsd__passive_skill_description_parts_en.json', import.meta.url), 'utf8');
  assert.ok(raw.includes(description));
  assert.deepEqual(decode(), [mechanic]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 1, name: 'Unrelated', description, childIds: [] }), [mechanic]);
  for (const text of [description + ' Raises the user\u2019s Speed by one stat rank.',
    description.replace('the user', 'all allies'), description.replace('the first time', 'every time'),
    description.replace('each battle', 'each turn'), description.replace('confused, flinching, and trapped', 'confused and trapped'),
    description.replace('the first time they are inflicted each battle', 'after using its sync move'),
    'Has a chance (50%) of ' + description.toLowerCase()]) {
    assert.equal(decode(text)[0]!.kind, 'unsupported', text);
  }
  assert.equal(decode(description, [123])[0]!.kind, 'unsupported');
});

// User-confirmed rule: one activation is shared by all three conditions.
test('every condition can consume the shared use; all later condition inflictions persist', () => {
  for (const firstCondition of conditions) {
    const initial = initialBattleState(['user', 'ally']);
    initial.pairStates.user!.statusConditions = ['burned'];
    let state = applyInterferenceEvent(initial, 'user', firstCondition, 'inflicted', team);
    assert.equal(state.pairStates.user!.interferenceCleanseUsed, true);
    for (const condition of conditions) assert.equal(state.pairStates.user![condition], false);
    assert.deepEqual(state.pairStates.user!.statusConditions, ['burned']);
    assert.equal(initial.pairStates.user!.interferenceCleanseUsed, false);
    for (const condition of conditions) {
      state = applyInterferenceEvent(state, 'user', condition, 'inflicted', team);
      assert.equal(state.pairStates.user![condition], true);
    }
    assert.equal(state.history.filter(e => e === 'interference-cleanse:user').length, 1);
    assert.equal(state.syncCountdown, 9);
    assert.equal(state.actionIndex, 0);
    assert.equal(state.elapsedSeconds, 0);
    assert.equal(state.moveGauge, 6);
    assert.equal(state.pairStates.user!.statusCleanseUsed, false);
    const reset = applyInterferenceEvent(initialBattleState(['user']), 'user', firstCondition, 'inflicted', team);
    assert.equal(reset.pairStates.user![firstCondition], false);
  }
});

test('no mechanic, other targets, duplicate inflictions and observed endings do not consume a use', () => {
  const initial = initialBattleState(['user', 'ally']);
  for (const condition of conditions) {
    const inactive = applyInterferenceEvent(initial, 'user', condition, 'inflicted', new Map());
    assert.equal(inactive.pairStates.user![condition], true);
    assert.equal(inactive.pairStates.user!.interferenceCleanseUsed, false);
    const duplicate = applyInterferenceEvent(inactive, 'user', condition, 'inflicted', team);
    assert.equal(duplicate.pairStates.user!.interferenceCleanseUsed, false);
    const ended = applyInterferenceEvent(duplicate, 'user', condition, 'end', team);
    assert.equal(ended.pairStates.user![condition], false);
    assert.equal(ended.pairStates.user!.interferenceCleanseUsed, false);
    const ally = applyInterferenceEvent(initial, 'ally', condition, 'inflicted', team);
    assert.equal(ally.pairStates.ally![condition], true);
    assert.equal(ally.pairStates.ally!.interferenceCleanseUsed, false);
  }
  const burned = applyStatusInfliction(initial, 'user', 'burned', team);
  assert.deepEqual(burned.pairStates.user!.statusConditions, ['burned']);
  assert.equal(burned.pairStates.user!.interferenceCleanseUsed, false);
  assert.throws(() => applyInterferenceEvent(initial, 'unknown', 'trapped', 'inflicted', team));
  assert.throws(() => applyInterferenceEvent(initial, 'user', 'burned' as 'trapped', 'inflicted', team));
  assert.throws(() => applyInterferenceEvent(initial, 'user', 'trapped', 'attempt' as 'inflicted', team));
});

test('activation removes all three interference states while preserving unrelated state', () => {
  const initial = initialBattleState(['user']);
  initial.pairStates.user!.confused = true;
  initial.pairStates.user!.trapped = true;
  initial.pairStates.user!.attackRank = 3;
  const cured = applyFlinchEvent(initial, 'user', 'attempt', team);
  for (const condition of conditions) assert.equal(cured.pairStates.user![condition], false);
  assert.equal(cured.pairStates.user!.attackRank, 3);
  assert.equal(initial.pairStates.user!.confused, true);
  assert.equal(initial.pairStates.user!.trapped, true);
});

test('existing flinch controls trigger cleanse; immunity blocks infliction without consuming cleanse', () => {
  const initial = initialBattleState(['user']);
  const first = applyFlinchEvent(initial, 'user', 'attempt', team);
  assert.equal(first.pairStates.user!.flinching, false);
  assert.equal(applyFlinchEvent(first, 'user', 'attempt', team).pairStates.user!.flinching, true);
  const immunity: TypedMechanic = { kind: 'flinch-immunity', target: 'self' };
  const blocked = applyFlinchEvent(initial, 'user', 'attempt', new Map([['user', [mechanic, immunity]]]));
  assert.equal(blocked.pairStates.user!.flinching, false);
  assert.equal(blocked.pairStates.user!.interferenceCleanseUsed, false);
  const naturalRemedy: TypedMechanic = { kind: 'status-cleanse', trigger: 'status-inflicted', target: 'self', scope: 'all-status-conditions', usesPerBattle: 1 };
  const both = new Map([['user', [mechanic, naturalRemedy]]]);
  const cured = applyStatusInfliction(first, 'user', 'poisoned', both);
  assert.deepEqual(cured.pairStates.user!.statusConditions, []);
  assert.equal(cured.pairStates.user!.statusCleanseUsed, true);
  assert.equal(applyInterferenceEvent(cured, 'user', 'trapped', 'inflicted', both).pairStates.user!.trapped, true);
});

test('mechanic language rejects unsupported parameters', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic])), [mechanic]);
  for (const change of [{ target: 'all-allies' }, { trigger: 'entry' }, { scope: 'all-status-conditions' },
    { usesPerBattle: 3 }, { chance: 0.5 }, { duration: 10 }, { moveId: 123 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, ...change }])));
  }
});

test('relevant real grid selection enables Quick Cure and deselection disables it', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const pair = data.pairs.find(p => p.id === '10293000000')!;
  assert.ok(pair);
  const catalog = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
  const cell = pair.grid.find(c => {
    const m = catalog.gridAbilities.get(c.abilityId);
    return m?.kind === 'passive-reference' && m.passiveSkillId === 17030301;
  })!;
  assert.ok(cell);
  const lookup = { passives: new Map([[17030301, decode()]]), gridAbilities: new Map([[cell.abilityId, { kind: 'passive-reference' as const, passiveSkillId: 17030301 }]]) };
  const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
  const selected = mechanicsForBuild(build, lookup);
  assert.ok(selected.some(m => m.kind === 'interference-cleanse'));
  assert.equal(applyInterferenceEvent(initialBattleState([pair.id]), pair.id, 'trapped', 'inflicted', new Map([[pair.id, selected]])).pairStates[pair.id]!.trapped, false);
  const unselected = mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup);
  assert.ok(!unselected.some(m => m.kind === 'interference-cleanse'));
  assert.equal(applyInterferenceEvent(initialBattleState([pair.id]), pair.id, 'trapped', 'inflicted', new Map([[pair.id, unselected]])).pairStates[pair.id]!.trapped, true);
});
