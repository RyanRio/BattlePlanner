import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { buildGameForms, type FormTables } from '../src/importers/game-forms.js';
import type { PairFormsFile } from '../src/importers/pair-forms.js';

test('in-battle forms carry their own passives (Mega Metagross, Drayton’s Tera form, Terapagos)', async () => {
  const forms = JSON.parse(await readFile(new URL('../data/normalized/pair-forms.json', import.meta.url), 'utf8')) as PairFormsFile;
  const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: Array<{ id: string; displayName: string }> };
  const of = (name: string) => forms.pairs[pairs.find((p) => p.displayName === name)!.id]!;
  const steven = of('Arc Suit Steven & Metagross');
  assert.equal(steven.baseForm, 'Metagross');
  assert.ok(steven.forms.find((f) => f.kind === 'mega')!.passiveSkillIds.includes(11011109), 'Team Triage Tank 9 replaces Triage Tank 9');
  assert.ok(of('Drayton & Archaludon').forms.find((f) => f.kind === 'tera')!.passiveSkillIds.includes(99041101), 'Life Strolling on the Scenic Path');
  const terapagos = of('Juliana  (Anniversary 2026) & Terapagos');
  assert.deepEqual(terapagos.forms.map((f) => f.kind), ['other', 'tera', 'tera']);
  const brendan = pairs.find((p) => p.displayName === 'Brendan & Treecko') as unknown as { stats: { maxLevel: { attack: number } }; baseForm: string };
  assert.deepEqual([brendan.baseForm, brendan.stats.maxLevel.attack], ['Sceptile', 502], 'evolution pairs fight fully evolved (user rule)');
  assert.deepEqual(of('Wikstrom & Aegislash').forms.map((f) => f.kind), ['alternate', 'alternate']);
  assert.equal(terapagos.baseForm, 'Terapagos Normal Form');
});

const curve = (last: number) => [1, 2, 3, 4, 5, 6, last];
const monster = (monsterId: string, monsterBaseId: number, attack: number) => ({ monsterId, monsterBaseId, hpValues: curve(800), atkValues: curve(attack),
  defValues: curve(200), spaValues: curve(300), spdValues: curve(200), speValues: curve(350) });
const scales = { atkScale: 100, defScale: 100, spaScale: 100, spdScale: 100, speScale: 100 };
const tables = (variations: FormTables['variations'], extra: Partial<FormTables> = {}): FormTables => ({
  trainers: [{ trainerId: '1', passive1Id: 11, passive2Id: 12 }], monsters: [monster('m', 1, 464), monster('m2', 2, 501)],
  monsterBases: [{ monsterBaseId: 1, actorId: 'a', monsterNameId: 1 }, { monsterBaseId: 2, actorId: 'b', monsterNameId: 2 }, { monsterBaseId: 3, actorId: 'mega', monsterNameId: 3 }],
  evolutions: [], enhancements: [], variations, monsterNames: { 1: 'Venipede', 2: 'Scolipede', 3: 'Mega Scolipede' }, formNames: {}, ...extra });
const pair = [{ id: '1', monsterId: 'm', displayName: 'X' }] as StructuredPair[];

test('a form replaces the passives its variation names and scales the base stats', () => {
  const forms = buildGameForms(pair, tables([{ ...scales, monsterId: 'm', form: 1, actorId: 'mega', atkScale: 120, passive2Id: 99 }])).pairs['1']!;
  assert.deepEqual(forms.forms.map((f) => [f.name, f.kind, f.passiveSkillIds]), [['Venipede', 'other', [11, 12]], ['Mega Scolipede', 'mega', [11, 99]]]);
  assert.deepEqual([forms.forms[1]!.stats!.maxLevel.attack, forms.forms[1]!.stats!.maxLevel.hp], [556, 800], '120% of 464, rounded down');
});

test('evolving pairs use the last stage; look-only variations and Gigantamax are no forms; unknown kinds stop the import', () => {
  const evolved = buildGameForms(pair, tables([], { evolutions: [{ trainerId: '1', monsterIdNext: 'm2' }] })).pairs['1']!;
  assert.deepEqual([evolved.baseForm, evolved.baseStats!.maxLevel.attack], ['Scolipede', 501]);
  assert.deepEqual(buildGameForms(pair, tables([{ ...scales, monsterId: 'm', form: 2, actorId: 'a' }, { ...scales, monsterId: 'm', form: 4, actorId: 'mega' }])).pairs, {});
  assert.throws(() => buildGameForms(pair, tables([{ ...scales, monsterId: 'm', form: 9, actorId: 'mega' }])), /unknown in-battle form kind 9/);
});

test('new pairs have their Mega form and Superawakening as soon as the game data does', async () => {
  const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const scolipede = pairs.find((p) => p.id === '10369000000')!;
  // Stats as listed in the absolutelypm 2.76 datamine.
  assert.deepEqual(scolipede.forms!.find((f) => f.kind === 'mega')!.stats!.maxLevel,
    { hp: 829, attack: 556, defense: 302, specialAttack: 444, specialDefense: 247, speed: 444 });
  assert.ok(scolipede.superawakening!.passiveSkillIds.length > 0);
});
