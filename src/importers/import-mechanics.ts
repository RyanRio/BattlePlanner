import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ResolvedPassiveText } from '../domain/mechanics.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { decodeGridAbility, decodeKnownDamagePassive, type RawAbility } from '../engine/decode-mechanics.js';
import { localStructuredFilename } from './brybry-sources.js';
import { ignoredPassiveMechanics } from '../domain/passive-scope.js';
import { LUCKY_SKILLS } from '../domain/lucky-skills.js';
import { canonicalText, specTypedMechanics, type MechanicSpec } from '../domain/mechanic-spec.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import { resolvePassiveDescription, resolvePassiveName, type TextResources } from './resolve-text.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const raw = join(root, 'data/raw/brybry-structured');
const output = join(root, 'data/normalized');
const load = async <T>(remotePath: string): Promise<T> => JSON.parse(
  await readFile(join(raw, localStructuredFilename(remotePath)), 'utf8'),
) as T;
const entries = async (remotePath: string): Promise<Record<string, unknown>[]> =>
  (await load<{ entries: Record<string, unknown>[] }>(remotePath)).entries;

const resources: TextResources = {
  digits: await entries('data/proto/MoveAndPassiveSkillDigit.json'),
  numberNames: await load('data/lsd/passive_skill_and_move_number_en.json'),
  tagNames: await load('data/lsd/tag_name_with_prepositions_en.json'),
  moveNames: await load('data/lsd/move_name_en.json'),
  passiveNames: await load('data/lsd/passive_skill_name_en.json'),
  passiveNameParts: await load('data/lsd/passive_skill_name_parts_en.json'),
  passiveDescriptions: await load('data/lsd/passive_skill_description_en.json'),
  passiveDescriptionParts: await load('data/lsd/passive_skill_description_parts_en.json'),
};
const childRows = await entries('data/proto/PassiveSkillChild.json');
const children = new Map(childRows.map((row) => [Number(row.passiveSkillId), (row.passiveSkillChildIds as unknown[]).map(Number)]));
const abilities = await entries('data/proto/Ability.json') as unknown as RawAbility[];
const pairData = JSON.parse(await readFile(join(output, 'structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };

const passiveIds = new Set<number>(pairData.pairs.flatMap((pair) => [
  ...pair.passiveSkillIds,
  ...(pair.luckyCookies ?? []).map((skill) => skill.id),
  // In-battle forms bring their own passives (Mega Metagross, Terapagos's Terastal Form, …).
  ...(pair.forms ?? []).flatMap((form) => form.passiveSkillIds),
  ...(pair.superawakening ? [pair.superawakening.passiveId, ...pair.superawakening.passiveSkillIds] : []),
]));
for (const skill of LUCKY_SKILLS) passiveIds.add(skill.id);
for (const pair of pairData.pairs) {
  for (const cell of pair.grid) {
    const ability = abilities.find((candidate) => candidate.abilityId === cell.abilityId);
    if (ability?.passiveId) passiveIds.add(Number(ability.passiveId));
  }
}
const queue = [...passiveIds];
while (queue.length) {
  const id = queue.pop()!;
  for (const child of children.get(id) ?? []) if (!passiveIds.has(child)) { passiveIds.add(child); queue.push(child); }
}

// Mechanic specs (docs/MECHANIC-SPEC.md) outrank the regex decoder for their passives.
const specDirectory = join(root, 'data/mechanics/specs');
const specFiles = (await readdir(specDirectory).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).sort();
const specMechanics = new Map<number, { family: string; text: string; mechanics: TypedMechanic[] }>();
for (const file of specFiles) {
  const spec = JSON.parse(await readFile(join(specDirectory, file), 'utf8')) as MechanicSpec;
  for (const [passiveId, mechanics] of specTypedMechanics(spec)) {
    if (specMechanics.has(passiveId)) throw new Error(`Passive ${passiveId} is covered by two specs (${specMechanics.get(passiveId)!.family}, ${spec.family}).`);
    specMechanics.set(passiveId, { family: spec.family, text: spec.passives.find((p) => p.id === passiveId)!.text, mechanics });
  }
}

const passives = [...passiveIds].sort((a, b) => a - b).map((id) => {
  const text: ResolvedPassiveText = {
    id, name: resolvePassiveName(id, resources), description: resolvePassiveDescription(id, resources), childIds: children.get(id) ?? [],
  };
  const spec = specMechanics.get(id);
  if (spec && canonicalText(spec.text) !== canonicalText(text.description))
    throw new Error(`Spec ${spec.family} quotes passive ${id} as "${spec.text}" but the data now says "${text.description}". Re-check the spec.`);
  const mechanics = spec?.mechanics ?? ignoredPassiveMechanics(text) ?? decodeKnownDamagePassive(text);
  return { ...text, mechanics };
});
const unknownSpecPassives = [...specMechanics.keys()].filter((id) => !passiveIds.has(id));
if (unknownSpecPassives.length) console.warn(`Specs cover passives not referenced by any pair: ${unknownSpecPassives.join(', ')}`);
const usedAbilityIds = new Set(pairData.pairs.flatMap((pair) => pair.grid.map((cell) => cell.abilityId)));
const gridAbilities = abilities.filter((ability) => usedAbilityIds.has(ability.abilityId)).map((ability) => ({
  abilityId: ability.abilityId,
  mechanic: decodeGridAbility({ ...ability, type: Number(ability.type), passiveId: Number(ability.passiveId), moveId: Number(ability.moveId), value: Number(ability.value) }),
}));
// Names for the moves that grid cells change or teach and the pair data doesn't list: max moves, sync moves after evolution, moves learned
// from the grid.
const moveNames = Object.fromEntries([...new Set(gridAbilities.flatMap(({ mechanic }) => 'moveId' in mechanic && mechanic.moveId ? [Number(mechanic.moveId)] : []))]
  .sort((a, b) => a - b).flatMap((id) => resources.moveNames[String(id)] ? [[id, resources.moveNames[String(id)]!.replaceAll('\n', ' ')]] : []));
const decodedPassives = passives.filter((passive) => passive.mechanics.every((mechanic) => mechanic.kind !== 'unsupported')).length;
const report = {
  generatedAt: new Date().toISOString(),
  referencedPassiveCount: passives.length,
  decodedPassiveCount: decodedPassives,
  ignoredHealingPassiveCount: passives.filter((passive) => passive.mechanics.some((mechanic) => mechanic.kind === 'ignored-healing')).length,
  ignoredGaugeOrStatusPassiveCount: passives.filter((passive) => passive.mechanics.some((mechanic) => mechanic.kind === 'ignored-passive')).length,
  unsupportedPassiveCount: passives.length - decodedPassives,
  gridAbilityCount: gridAbilities.length,
  unsupportedGridAbilityCount: gridAbilities.filter((ability) => ability.mechanic.kind === 'unsupported').length,
  gridMoveNameCount: Object.keys(moveNames).length,
  specFileCount: specFiles.length,
  specPassiveCount: specMechanics.size,
};
await writeFile(join(output, 'mechanics-catalog.json'), `${JSON.stringify({ schemaVersion: 1, passives, gridAbilities, moveNames }, null, 2)}\n`);
await writeFile(join(output, 'mechanics-import-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
