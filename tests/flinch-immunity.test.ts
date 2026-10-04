import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyFlinchEvent, applyStatusInfliction, initialBattleState } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const description = 'Prevents the user from flinching.';
const immunity: TypedMechanic = { kind: 'flinch-immunity', target: 'self' };
const decode = (text = description, childIds: number[] = []) => decodeKnownDamagePassive({ id: 17010801, name: 'Unflappable', description: text, childIds });

test('raw description and full-description decoder agree without a name exception', async () => {
  const raw = await readFile(new URL('../data/raw/brybry-structured/data__lsd__passive_skill_description_parts_en.json', import.meta.url), 'utf8');
  assert.ok(raw.includes(description));
  assert.deepEqual(decode(), [immunity]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 1, name: 'Other', description, childIds: [] }), [immunity]);
  for (const text of [description + ' Raises the user\u2019s Speed by one stat rank.',
    'Prevents all allies from flinching.', 'Prevents the user from flinching when the weather is rainy.',
    'Has a chance (50%) of preventing the user from flinching.',
    'Prevents the user from flinching, becoming confused, or becoming trapped.',
    'Removes flinching from the user.']) assert.equal(decode(text)[0]!.kind, 'unsupported');
  assert.equal(decode(description, [123])[0]!.kind, 'unsupported');
});

test('self immunity blocks repeated attempts without cleansing or affecting other targets', () => {
  const team = new Map([['user', [immunity, immunity]]]);
  const initial = initialBattleState(['user', 'ally']);
  const first = applyFlinchEvent(initial, 'user', 'attempt', team);
  const second = applyFlinchEvent(first, 'user', 'attempt', team);
  assert.equal(second.pairStates.user!.flinching, false);
  assert.deepEqual(second.history, ['flinch-blocked:user', 'flinch-blocked:user']);
  assert.deepEqual(initial.history, []);
  assert.equal(second.syncCountdown, 9);
  assert.equal(second.moveGauge, 6);
  assert.equal(second.actionIndex, 0);
  assert.equal(second.elapsedSeconds, 0);
  const ally = applyFlinchEvent(second, 'ally', 'attempt', team);
  assert.equal(ally.pairStates.ally!.flinching, true);
  assert.equal(applyFlinchEvent(ally, 'ally', 'end', team).pairStates.ally!.flinching, false);
  assert.deepEqual(applyStatusInfliction(second, 'user', 'burned', team).pairStates.user!.statusConditions, ['burned']);
  assert.equal(applyFlinchEvent(initial, 'user', 'attempt', new Map()).pairStates.user!.flinching, true);
  assert.throws(() => applyFlinchEvent(initial, 'unknown', 'attempt', team));
});

test('mechanic language accepts only unconditional self immunity', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([immunity])), [immunity]);
  for (const change of [{ target: 'all-allies' }, { chance: 0.5 }, { duration: 10 }, { moveId: 123 }, { usesPerBattle: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...immunity, ...change }])));
  }
});

test('relevant real grid selection activates immunity and deselection removes it', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const pair = data.pairs.find(p => p.id === '10245900000')!;
  assert.ok(pair);
  const catalog = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
  const cell = pair.grid.find(c => {
    const m = catalog.gridAbilities.get(c.abilityId);
    return m?.kind === 'passive-reference' && m.passiveSkillId === 17010801;
  })!;
  assert.ok(cell);
  const lookup = { passives: new Map([[17010801, decode()]]), gridAbilities: new Map([[cell.abilityId, { kind: 'passive-reference' as const, passiveSkillId: 17010801 }]]) };
  const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
  const selected = mechanicsForBuild(build, lookup);
  assert.ok(selected.some(m => m.kind === 'flinch-immunity'));
  assert.equal(applyFlinchEvent(initialBattleState([pair.id]), pair.id, 'attempt', new Map([[pair.id, selected]])).pairStates[pair.id]!.flinching, false);
  const unselected = mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup);
  assert.ok(!unselected.some(m => m.kind === 'flinch-immunity'));
  assert.equal(applyFlinchEvent(initialBattleState([pair.id]), pair.id, 'attempt', new Map([[pair.id, unselected]])).pairStates[pair.id]!.flinching, true);
});
