import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import { join } from 'node:path';

export const referenceDirectory = 'data/raw/upstream/pomatools-reference';
const origin = 'https://pomatools.site';
const tableNames = ['SINGLE_STAT_SYNC_MULTIPLIERS', 'SINGLE_STAT_MOVE_MULTIPLIERS',
  'TOTAL_STAT_SYNC_MULTIPLIERS', 'TOTAL_STAT_MOVE_MULTIPLIERS', 'GAUGE_SYNC_MULTIPLIERS'] as const;
interface ReferenceSource { url: string; file: string; sha256: string; bytes: number }
export interface PomaToolsReference {
  schemaVersion: 1;
  fetchedAt: string;
  sources: ReferenceSource[];
  tables: Record<string, number[]>;
  models: Record<string, unknown>;
}

export function extractScalingTables(bundle: string): Record<string, number[]> {
  const tables: Record<string, number[]> = {};
  for (const name of tableNames) {
    const match = bundle.match(new RegExp(`\\b${name}\\s*=\\s*\\[([^\\]]+)\\]`));
    if (!match) throw new Error(`PoMaTools bundle no longer exposes ${name}; inspect upstream before using scaling evidence.`);
    const values = match[1]!.split(',').map((value) => Number(value.trim()));
    if (values.some((value) => !Number.isFinite(value) || value < 0) || values[0] !== 0 || values.length < 7) {
      throw new Error(`Invalid PoMaTools scaling table ${name}.`);
    }
    tables[name] = values;
  }
  return tables;
}

/** Public data is fetched by the local controller, never by the sandboxed worker. */
export async function fetchPomaToolsReference(root: string): Promise<PomaToolsReference> {
  const directory = join(root, referenceDirectory);
  await mkdir(directory, { recursive: true });
  const sources: ReferenceSource[] = [];
  const get = async (path: string, filename: string): Promise<string> => {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new Error('Unexpected PoMaTools source origin.');
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`PoMaTools reference fetch failed: ${response.status} ${url}`);
    const text = await response.text();
    if (/^\s*<!doctype|^\s*<html/i.test(text) && filename !== 'index.html') {
      throw new Error(`Expected data/JavaScript, received HTML from ${url}.`);
    }
    await writeFile(join(directory, filename), text, 'utf8');
    sources.push({ url: url.href, file: filename, bytes: Buffer.byteLength(text),
      sha256: createHash('sha256').update(text).digest('hex') });
    return text;
  };
  const html = await get('/', 'index.html');
  const asset = html.match(/src=["'](\/assets\/index-[^"']+\.js)["']/)?.[1];
  if (!asset) throw new Error('Cannot find current PoMaTools application bundle.');
  const bundle = await get(asset, 'app.js');
  const tables = extractScalingTables(bundle);
  const models = JSON.parse(await get('/data/generated_passive_models.json', 'passive-models.json')) as Record<string, unknown>;
  if (!models || Array.isArray(models) || typeof models !== 'object') throw new Error('Invalid PoMaTools passive models.');
  await get('/data/core/passive_database.json', 'passive-database.json');
  const reference: PomaToolsReference = { schemaVersion: 1, fetchedAt: new Date().toISOString(), sources, tables, models };
  // Publish manifest last; an interrupted refresh fails hash validation rather than mixing snapshots.
  const { models: _models, ...manifest } = reference;
  await cp(join(root, 'docs/POMATOOLS_MECHANIC_REFERENCE.md'), join(directory, 'research-guide.md'));
  await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return reference;
}

export async function loadPomaToolsReference(root: string): Promise<PomaToolsReference | undefined> {
  let manifest: Omit<PomaToolsReference, 'models'>;
  try { manifest = JSON.parse(await readFile(join(root, referenceDirectory, 'manifest.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.sources)) throw new Error('Invalid PoMaTools reference manifest. Refresh it.');
  let models: Record<string, unknown> | undefined;
  for (const source of manifest.sources) {
    if (!/^[a-z-]+\.(?:js|json|html)$/.test(source.file)) throw new Error('Invalid PoMaTools reference filename.');
    const contents = await readFile(join(root, referenceDirectory, source.file), 'utf8');
    if (createHash('sha256').update(contents).digest('hex') !== source.sha256) {
      throw new Error(`PoMaTools reference hash mismatch: ${source.file}. Run npm.cmd run mechanics:reference:refresh.`);
    }
    if (source.file === 'passive-models.json') models = JSON.parse(contents) as Record<string, unknown>;
    if (source.file === 'app.js' && JSON.stringify(extractScalingTables(contents)) !== JSON.stringify(manifest.tables)) {
      throw new Error('PoMaTools scaling tables disagree with the recorded bundle. Refresh the reference.');
    }
  }
  if (!models) throw new Error('PoMaTools passive models missing from reference.');
  return { ...manifest, models };
}

export function familyReference(reference: PomaToolsReference | undefined, passiveIds: number[]): unknown {
  if (!reference) return undefined;
  const passiveModels = passiveIds.map((id) => ({ id, models: reference.models[String(id)] ?? null }));
  const serialized = JSON.stringify(passiveModels);
  const scalingTables = Object.fromEntries(Object.entries(reference.tables).filter(([name]) =>
    (serialized.includes('SingleStatScaling') && name.startsWith('SINGLE_STAT_'))
    || (serialized.includes('TotalStatScaling') && name.startsWith('TOTAL_STAT_'))
    || (serialized.includes('GaugeScaling') && name.startsWith('GAUGE_'))));
  return {
    source: 'PoMaTools public calculator reference; not independent proof of game behavior',
    fetchedAt: reference.fetchedAt, sources: reference.sources,
    passiveModels,
    scalingTables,
    researchGuide: `${referenceDirectory}/research-guide.md`,
    localBundle: `${referenceDirectory}/app.js`,
    caution: 'A dynamic model boost.value of zero is a placeholder; inspect condition.logic and the matching calculation. Missing models, special handlers, conflicts and omitted clauses still require research. Do not copy upstream implementation code.',
  };
}

export function hasNewReferenceEvidence(previous: unknown, current: unknown): boolean {
  if (!current || typeof current !== 'object') return false;
  const evidence = current as { passiveModels?: { models?: unknown }[]; fetchedAt?: string };
  if (!evidence.passiveModels?.some((record) => Array.isArray(record.models) && record.models.length > 0)) return false;
  const fingerprint = (value: unknown): string => {
    if (!value || typeof value !== 'object') return '';
    const { fetchedAt: _fetchedAt, ...contents } = value as Record<string, unknown>;
    return JSON.stringify(contents);
  };
  return fingerprint(previous) !== fingerprint(current);
}

export async function copyPomaToolsReference(root: string, worktree: string): Promise<void> {
  if (root === worktree) return;
  await cp(join(root, referenceDirectory), join(worktree, referenceDirectory), { recursive: true });
  // Existing worker baselines predate this guide; copy only ignored research material.
  await cp(join(root, 'docs/POMATOOLS_MECHANIC_REFERENCE.md'), join(worktree, referenceDirectory, 'research-guide.md'));
}
