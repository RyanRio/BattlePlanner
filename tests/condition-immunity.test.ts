import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyInterferenceEvent, applyStatusInfliction, initialBattleState } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const confusion: TypedMechanic = { kind: 'confusion-immunity', target: 'self' };
const poison: TypedMechanic = { kind: 'status-immunity', target: 'self', scope: 'poison-and-bad-poison' };
const families = [
  { id: 17010701, name: 'Clearheaded', description: 'Prevents the user from becoming confused.', pairId: '10360000000', mechanic: confusion },
  { id: 17010101, name: 'Antitoxin', description: 'Prevents the user from getting poisoned or badly poisoned.', pairId: '10162900000', mechanic: poison },
];

for (const family of families) {
  test(`${family.name}: exact complete description, independent of name`, async () => {
    const raw = await readFile(new URL('../data/raw/brybry-structured/data__lsd__passive_skill_description_parts_en.json', import.meta.url), 'utf8');
    assert.ok(raw.includes(family.description));
    const decode = (description: string, childIds: number[] = []) => decodeKnownDamagePassive({ ...family, name: 'Other', description, childIds });
    assert.deepEqual(decode(family.description), [family.mechanic]);
    assert.deepEqual(decode(` ${family.description.toUpperCase()} `), [family.mechanic]);
    for (const description of [
      family.description + ' Raises the user\u2019s Speed by one stat rank.',
      family.description.replace('the user', 'all allies'),
      family.description.replace('.', ' when the weather is rainy.'),
      family.description.replace('Prevents', 'Has a chance (50%) of preventing'),
    ]) assert.equal(decode(description)[0]!.kind, 'unsupported');
    assert.equal(decode(family.description, [123])[0]!.kind, 'unsupported');
  });

  test(`${family.name}: strict mechanic language`, () => {
    assert.deepEqual(parseMechanicList(JSON.stringify([family.mechanic])), [family.mechanic]);
    for (const change of [{ target: 'all-allies' }, { chance: 0.5 }, { usesPerBattle: 1 }, { duration: 10 }, { moveId: 123 }, { scope: 'all-status-conditions' }]) {
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...family.mechanic, ...change }])));
    }
  });

  test(`${family.name}: real grid build activates once and deselection removes immunity`, async () => {
    const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
    const pair = data.pairs.find(p => p.id === family.pairId)!;
    assert.ok(pair);
    const catalog = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
    const cell = pair.grid.find(c => {
      const m = catalog.gridAbilities.get(c.abilityId);
      return m?.kind === 'passive-reference' && m.passiveSkillId === family.id;
    })!;
    assert.ok(cell);
    const sibling: TypedMechanic = { kind: 'stat-add', stat: 'attack', value: 7 };
    const lookup = {
      passives: new Map([[family.id, decodeKnownDamagePassive({ ...family, childIds: [] })],
        ...pair.passiveSkillIds.filter(id => id !== family.id).map(id => [id, [sibling]] as [number, TypedMechanic[]])]),
      gridAbilities: new Map([[cell.abilityId, { kind: 'passive-reference' as const, passiveSkillId: family.id }]]),
    };
    const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
    const selected = mechanicsForBuild(build, lookup);
    const unselected = mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup);
    assert.equal(selected.filter(m => m.kind === family.mechanic.kind).length, 1);
    assert.equal(unselected.filter(m => m.kind === family.mechanic.kind).length, 0);
    assert.deepEqual(selected.filter(m => m.kind === 'stat-add'), unselected.filter(m => m.kind === 'stat-add'));
    for (const [mechanics, expected] of [[selected, false], [unselected, true]] as const) {
      const initial = initialBattleState([pair.id]);
      const team = new Map([[pair.id, mechanics]]);
      const result = family.id === 17010701
        ? applyInterferenceEvent(initial, pair.id, 'confused', 'inflicted', team)
        : applyStatusInfliction(initial, pair.id, 'poisoned', team);
      assert.equal(family.id === 17010701 ? result.pairStates[pair.id]!.confused : result.pairStates[pair.id]!.statusConditions!.includes('poisoned'), expected);
      assert.equal(result.history.length, 1);
    }
  });
}

test('Clearheaded blocks repeated confusion without spending interference cleanse; other conditions still execute', () => {
  const cleanse: TypedMechanic = { kind: 'interference-cleanse', trigger: 'interference-inflicted', target: 'self', scope: 'confused-flinching-trapped', usesPerBattle: 1 };
  const team = new Map([['user', [confusion, confusion, cleanse]]]);
  const initial = initialBattleState(['user', 'ally']);
  let state = initial;
  for (let i = 0; i < 2; i++) state = applyInterferenceEvent(state, 'user', 'confused', 'inflicted', team);
  assert.equal(state.pairStates.user!.confused, false);
  assert.equal(state.pairStates.user!.interferenceCleanseUsed, false);
  assert.deepEqual(state.history, ['confused-blocked:user', 'confused-blocked:user']);
  assert.equal(applyInterferenceEvent(initial, 'ally', 'confused', 'inflicted', team).pairStates.ally!.confused, true);
  const cured = applyInterferenceEvent(state, 'user', 'trapped', 'inflicted', team);
  assert.equal(cured.pairStates.user!.interferenceCleanseUsed, true);
  assert.equal(cured.pairStates.user!.trapped, false);
  assert.equal(applyInterferenceEvent(cured, 'user', 'trapped', 'inflicted', team).pairStates.user!.trapped, true);
  assert.equal(applyInterferenceEvent(cured, 'user', 'flinching', 'inflicted', team).pairStates.user!.flinching, true);
  assert.deepEqual(initial.history, []);
  initial.pairStates.user!.confused = true;
  assert.equal(applyInterferenceEvent(initial, 'user', 'confused', 'inflicted', team).pairStates.user!.confused, true);
  assert.equal(applyInterferenceEvent(initial, 'user', 'confused', 'end', team).pairStates.user!.confused, false);
});

test('Antitoxin blocks both poisons repeatedly and preserves status cleanse for unrelated conditions', () => {
  const cleanse: TypedMechanic = { kind: 'status-cleanse', trigger: 'status-inflicted', target: 'self', scope: 'all-status-conditions', usesPerBattle: 1 };
  const team = new Map([['user', [poison, poison, cleanse]]]);
  const initial = initialBattleState(['user', 'ally']);
  let state = initial;
  for (const status of ['poisoned', 'badly poisoned', 'Poisoned', 'Badly Poisoned']) {
    state = applyStatusInfliction(state, 'user', status, team);
    assert.deepEqual(state.pairStates.user!.statusConditions, []);
    assert.equal(state.pairStates.user!.statusCleanseUsed, false);
    assert.deepEqual(applyStatusInfliction(initial, 'ally', status, team).pairStates.ally!.statusConditions, [status]);
    assert.deepEqual(applyStatusInfliction(initial, 'user', status, new Map()).pairStates.user!.statusConditions, [status]);
  }
  assert.equal(state.history.length, 4);
  const cured = applyStatusInfliction(state, 'user', 'burned', team);
  assert.equal(cured.pairStates.user!.statusCleanseUsed, true);
  assert.deepEqual(cured.pairStates.user!.statusConditions, []);
  assert.deepEqual(applyStatusInfliction(cured, 'user', 'paralyzed', team).pairStates.user!.statusConditions, ['paralyzed']);
  assert.deepEqual(initial.history, []);
  initial.pairStates.user!.statusConditions = ['poisoned'];
  assert.deepEqual(applyStatusInfliction(initial, 'user', 'badly poisoned', team).pairStates.user!.statusConditions, ['poisoned']);
});
