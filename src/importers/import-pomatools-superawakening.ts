import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { StructuredPair } from '../domain/structured-pair.js';

const META_URL = 'https://pomatools.site/data/sync_meta_list.json';
const PASSIVE_DB_URL = 'https://pomatools.site/data/core/passive_database.json';
const outputPath = resolve(process.argv[2] ?? 'data/normalized/structured-pairs.json');

type MetaEntry = { meta: { specialAwaking?: boolean; passives?: Array<string | number> } };
const [metaResponse, passiveResponse] = await Promise.all([fetch(META_URL), fetch(PASSIVE_DB_URL)]);
if (!metaResponse.ok || !passiveResponse.ok) throw new Error('Could not download PoMaTools Superawakening sources.');
const metadata = await metaResponse.json() as Record<string, MetaEntry>;
const passiveDatabase = await passiveResponse.json() as Record<string, number[]>;
const document = JSON.parse(await readFile(outputPath, 'utf8')) as { schemaVersion: number; pairs: StructuredPair[] };

let supported = 0;
for (const pair of document.pairs) {
  delete pair.superawakening;
  const meta = metadata[pair.id]?.meta;
  if (!meta?.specialAwaking) continue;
  const passiveId = meta.passives?.map(String).map(Number).find((id) => Math.trunc(id / 1_000_000) === 32);
  if (!passiveId) throw new Error(`Missing Superawakening passive for ${pair.displayName} (${pair.id}).`);
  pair.superawakening = { maxLevel: 5, passiveId, passiveSkillIds: passiveDatabase[String(passiveId)] ?? [] };
  supported++;
}

await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`);
console.log(`Enriched ${supported} Superawakening-capable pairs in ${outputPath}.`);
