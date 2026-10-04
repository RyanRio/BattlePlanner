import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRYBRY_BASE_URL, BRYBRY_FILES, localStructuredFilename } from './brybry-sources.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = join(root, 'data/raw/brybry-structured');
await mkdir(output, { recursive: true });

const files = [];
for (const remotePath of BRYBRY_FILES) {
  const url = `${BRYBRY_BASE_URL}/${remotePath}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed ${response.status} ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const localName = localStructuredFilename(remotePath);
  await writeFile(join(output, localName), bytes);
  files.push({
    url,
    file: `data/raw/brybry-structured/${localName}`,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
}

const manifest = { fetchedAt: new Date().toISOString(), provider: 'brybry-structured', files };
await writeFile(join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Fetched ${files.length} structured files (${files.reduce((sum, file) => sum + file.bytes, 0)} bytes).`);
