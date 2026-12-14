// npm.cmd run import:forms — in-battle forms and evolved stats: writes data/normalized/pair-forms.json and puts the forms
// on data/normalized/structured-pairs.json (run after import:brybry; update:data does).
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPairForms, withPairForms } from './pair-forms.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const raw = async (name: string) => { const v = JSON.parse(await readFile(join(root, `data/raw/brybry-structured/data__${name}.json`), 'utf8')); return v.entries ?? v; };
const resources = { digits: await raw('proto__MoveAndPassiveSkillDigit'), numberNames: await raw('lsd__passive_skill_and_move_number_en'),
  tagNames: await raw('lsd__tag_name_with_prepositions_en'), moveNames: await raw('lsd__move_name_en'), passiveNames: await raw('lsd__passive_skill_name_en'),
  passiveNameParts: await raw('lsd__passive_skill_name_parts_en'), passiveDescriptions: await raw('lsd__passive_skill_description_en'),
  passiveDescriptionParts: await raw('lsd__passive_skill_description_parts_en') };
const sheet = JSON.parse(await readFile(join(root, 'data/normalized/pairs.json'), 'utf8'));
const structuredPath = join(root, 'data/normalized/structured-pairs.json');
const structured = JSON.parse(await readFile(structuredPath, 'utf8'));
// Recompute from the pairs as imported (idempotent: earlier forms/stat fixes are ignored by matching on passives and names).
const forms = buildPairForms(Array.isArray(sheet) ? sheet : sheet.pairs ?? Object.values(sheet), structured.pairs,
  Object.keys(resources.passiveNames).map(Number), resources as never, await raw('proto__Monster'));
await writeFile(join(root, 'data/normalized/pair-forms.json'), `${JSON.stringify(forms, null, 2)}\n`);
await writeFile(structuredPath, `${JSON.stringify({ ...structured, pairs: withPairForms(structured.pairs, forms) }, null, 2)}\n`);
const values = Object.values(forms.pairs);
console.log(`${values.length} pairs with forms (${values.filter((v) => v.baseStats).length} evolved-stat fixes; ${forms.reworded?.length ?? 0} passives matched by name only, text reworded since the sheet snapshot).`);
if (forms.skippedPairs?.length) console.log(`Forms left out (unidentified passives): ${forms.unresolved!.join('; ')}`);
