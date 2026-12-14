import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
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
