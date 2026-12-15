// Download the brybry files the gear catalog is built from into data/raw/brybry-gear/ (gitignored), named as
// scripts/gear/build_catalog.py expects. Then `npm run import:gear` rebuilds data/gear/gear-catalog.json.
// See docs/GEAR.md "Refreshing the snapshot".
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRYBRY_BASE_URL, GEAR_FILES } from './brybry-sources.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = join(root, 'data/raw/brybry-gear');
await mkdir(output, { recursive: true });

const files = [];
for (const [localName, remotePath] of Object.entries(GEAR_FILES)) {
  const url = `${BRYBRY_BASE_URL}/${remotePath}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed ${response.status} ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(join(output, localName), bytes);
  files.push({ url, file: `data/raw/brybry-gear/${localName}`, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
}
await writeFile(join(output, 'manifest.json'), `${JSON.stringify({ fetchedAt: new Date().toISOString(), provider: 'brybry-gear', files }, null, 2)}\n`);
console.log(`Fetched ${files.length} gear files (${files.reduce((sum, file) => sum + file.bytes, 0)} bytes) into data/raw/brybry-gear.`);
