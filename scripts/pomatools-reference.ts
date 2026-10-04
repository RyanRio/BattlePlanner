import { parseArgs } from 'node:util';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { familyReference, fetchPomaToolsReference, loadPomaToolsReference } from '../src/development/pomatools-reference.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
async function main(): Promise<void> {
  const { values } = parseArgs({ options: { refresh: { type: 'boolean', default: false }, 'passive-id': { type: 'string', multiple: true } } });
  const ids = (values['passive-id'] ?? []).map(Number);
  if (ids.some((id) => !Number.isSafeInteger(id) || id < 1)) throw new Error('passive-id must be a positive integer.');
  const reference = values.refresh ? await fetchPomaToolsReference(root) : await loadPomaToolsReference(root);
  if (!reference) throw new Error('No reference snapshot. Run npm.cmd run mechanics:reference:refresh first.');
  if (ids.length) console.log(JSON.stringify(familyReference(reference, ids), null, 2));
  else console.log(`PoMaTools reference: ${Object.keys(reference.models).length} passive IDs; fetched ${reference.fetchedAt}. Use --passive-id ID for focused evidence.`);
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
