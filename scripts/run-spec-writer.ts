// npm.cmd run mechanics:spec -- [--pair NAME ...] [--snapshot FILE] [--family ID ...] [--max-families 10]
//   [--per-session 5] [--model sonnet] [--retry] [--include-other-effects] [--dry-run] [--no-check]
// Writes accepted specs to data/mechanics/specs/, then runs import:mechanics + check; if check fails, this run's
// new specs are moved to .spec-agent/rejected/ and the catalog is regenerated. Run state lives in .spec-agent/.
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rename, rm, writeFile, appendFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { MechanicsCatalog, MechanicFamily } from '../src/development/mechanics-queue.js';
import { buildMechanicsQueue } from '../src/development/mechanics-queue.js';
import { loadMechanicsSelection } from '../src/development/mechanics-selection.js';
import { buildSpecContext, familyRequest, repairRequest, reviewSpec, specIneligibility, SPEC_BATCH_JSON_SCHEMA,
  type SpecOutcome } from '../src/development/spec-writer.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const state = join(root, '.spec-agent');
const specDir = join(root, 'data/mechanics/specs');
const json = async <T>(file: string): Promise<T> => JSON.parse(await readFile(file, 'utf8')) as T;
const save = async (file: string, value: unknown) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, `${JSON.stringify(value, null, 2)}\n`); };

const { values } = parseArgs({ options: {
  pair: { type: 'string', multiple: true }, snapshot: { type: 'string' }, 'gvg-root': { type: 'string' },
  family: { type: 'string', multiple: true }, 'max-families': { type: 'string', default: '10' },
  'per-session': { type: 'string', default: '5' }, model: { type: 'string' }, retry: { type: 'boolean', default: false },
  'include-other-effects': { type: 'boolean', default: false }, 'dry-run': { type: 'boolean', default: false },
  'no-check': { type: 'boolean', default: false },
} });
// Sonnet for bulk writing; Opus when retrying pending/failed families (user decision, 2026-12-03).
const model = values.model ?? (values.retry ? 'opus' : 'sonnet');
const maxFamilies = Number(values['max-families']);
const perSession = Math.min(10, Math.max(1, Number(values['per-session'])));

interface ClaudeResult { session_id: string; is_error: boolean; subtype: string; result?: string; structured_output?: { specs?: unknown[] };
  usage?: Record<string, unknown>; total_cost_usd?: number; modelUsage?: Record<string, unknown> }

function runClaude(prompt: string, contextFile: string, resumeSession?: string): Promise<ClaudeResult> {
  const args = ['-p', '--model', model, '--output-format', 'json', '--json-schema', JSON.stringify(SPEC_BATCH_JSON_SCHEMA),
    '--tools', '', '--system-prompt-file', contextFile, '--setting-sources', '', '--strict-mcp-config',
    ...(resumeSession ? ['--resume', resumeSession] : [])];
  return new Promise((resolvePromise, reject) => {
    // Neutral cwd: no project CLAUDE.md or settings are loaded into the session.
    const child = spawn('claude', args, { cwd: state, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        const parsed = JSON.parse(out) as ClaudeResult;
        if (parsed.is_error) reject(new Error(`claude ${parsed.subtype}: ${parsed.result ?? err}`.slice(0, 600)));
        else resolvePromise(parsed);
      } catch { reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 600)}`)); }
    });
    child.stdin.end(prompt);
  });
}

function run(command: string): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const child = spawn(command, { cwd: root, shell: true, stdio: 'inherit' });
    child.on('close', (code) => resolvePromise(code === 0));
  });
}

const selected = await loadMechanicsSelection(root, resolve(values['gvg-root'] ?? join(root, '../GVGPlanner')),
  { ...(values.pair ? { pairs: values.pair } : {}), ...(values.snapshot ? { snapshot: values.snapshot } : {}) });
const [pairs, catalog] = await Promise.all([
  json<{ pairs: StructuredPair[] }>(join(root, 'data/normalized/structured-pairs.json')),
  json<MechanicsCatalog>(join(root, 'data/normalized/mechanics-catalog.json')),
]);
const queue = buildMechanicsQueue(selected.selection, pairs.pairs, catalog);
const existing = new Set((await readdir(specDir).catch(() => [] as string[])).map((f) => f.replace(/\.json$/, '')));
const pendingDir = join(state, 'pending'); const failedDir = join(state, 'failed');
const previous = new Set([...(await readdir(pendingDir).catch(() => [] as string[])), ...(await readdir(failedDir).catch(() => [] as string[]))]
  .map((f) => f.replace(/\.json$/, '')));

const skipped: string[] = [];
const eligible = queue.families.filter((family) => {
  if (values.family?.length) return values.family.includes(family.id);
  if (existing.has(family.id)) return false;
  if (previous.has(family.id) && !values.retry) return false;
  if (values.retry && !previous.has(family.id)) return false;
  if (!values['include-other-effects'] && family.damagePriority === 'other') return false;
  const why = specIneligibility(family);
  if (why) { skipped.push(`${family.id} (${why})`); return false; }
  return true;
}).slice(0, maxFamilies);

console.log(`${queue.challenge.name}: ${queue.families.length} unsupported families; ${eligible.length} selected for spec writing with ${model}`
  + ` (${Math.ceil(eligible.length / perSession)} sessions of up to ${perSession}).`);
if (skipped.length) console.log(`Skipped (not spec-able yet): ${skipped.length}. e.g. ${skipped.slice(0, 3).join('; ')}`);
for (const f of eligible) console.log(`  ${f.id} [${f.damagePriority}] ${f.pattern.slice(0, 110)}`);
if (values['dry-run'] || !eligible.length) process.exit(0);

await mkdir(state, { recursive: true });
const contextFile = join(state, 'context.md');
await writeFile(contextFile, await buildSpecContext(root));
const pomatools = await json<Record<string, unknown>>(join(root, 'data/raw/upstream/pomatools-reference/passive-models.json')).catch(() => ({}));
const written: string[] = [];
const tally = { accepted: 0, pending: 0, invalid: 0, missing: 0 };

for (let start = 0; start < eligible.length; start += perSession) {
  const batch = eligible.slice(start, start + perSession);
  const byId = new Map<string, MechanicFamily>(batch.map((f) => [f.id, f]));
  console.log(`\nSession ${start / perSession + 1}: ${batch.map((f) => f.id).join(', ')}`);
  let result: ClaudeResult;
  try { result = await runClaude(familyRequest(batch, pomatools, pairs.pairs), contextFile); }
  catch (error) { console.error(`  stopped: ${(error as Error).message}`); break; } // e.g. usage limit reached
  const log = { at: new Date().toISOString(), model, session: result.session_id, families: [...byId.keys()], usage: result.usage, costUsd: result.total_cost_usd };
  await appendFile(join(state, 'runs.jsonl'), `${JSON.stringify(log)}\n`);
  const provenance = { author: 'claude' as const, model, session: result.session_id, createdAt: new Date().toISOString().slice(0, 10) };
  const returned = (specs: unknown[] | undefined) => new Map((specs ?? []).map((s) => [String((s as { family?: unknown })?.family), s]));
  let outcomes = new Map<string, SpecOutcome>([...byId].map(([id, f]) => [id, reviewSpec(returned(result.structured_output?.specs).get(id), f, provenance)]));
  const invalid = [...outcomes].filter(([, o]) => o.status === 'invalid' || o.status === 'missing');
  if (invalid.length) {
    console.log(`  repairing ${invalid.length} spec(s) in the same session`);
    try {
      const repaired = await runClaude(repairRequest(invalid.map(([family, o]) => ({ family,
        errors: o.status === 'invalid' ? o.errors : ['no spec was returned for this family'] }))), contextFile, result.session_id);
      await appendFile(join(state, 'runs.jsonl'), `${JSON.stringify({ ...log, at: new Date().toISOString(), repair: true, usage: repaired.usage, costUsd: repaired.total_cost_usd })}\n`);
      const again = returned(repaired.structured_output?.specs);
      for (const [id] of invalid) outcomes.set(id, reviewSpec(again.get(id), byId.get(id)!, provenance));
    } catch (error) { console.error(`  repair failed: ${(error as Error).message}`); }
  }
  for (const [id, o] of outcomes) {
    tally[o.status]++;
    if (o.status === 'accepted') {
      await save(join(specDir, `${id}.json`), o.spec); written.push(id); console.log(`  ✓ ${id}`);
      for (const dir of [pendingDir, failedDir]) await rm(join(dir, `${id}.json`), { force: true });
    }
    else if (o.status === 'pending') { await save(join(pendingDir, `${id}.json`), { reason: o.reason, spec: o.spec }); console.log(`  ? ${id}: ${o.reason.slice(0, 160)}`); }
    else { await save(join(failedDir, `${id}.json`), o); console.log(`  ✗ ${id}: ${o.status === 'invalid' ? o.errors.slice(0, 2).join('; ') : 'no spec returned'}`); }
  }
  outcomes = new Map();
}

console.log(`\nAccepted ${tally.accepted}, needs your input ${tally.pending}, failed ${tally.invalid + tally.missing}.`);
if (tally.pending) console.log(`Questions and missing building blocks: ${pendingDir}`);
if (!written.length || values['no-check']) process.exit(0);
console.log('\nRegenerating the catalog and running checks…');
if (await run('npm.cmd run import:mechanics') && await run('npm.cmd run check')) {
  console.log(`Verified. ${written.length} new spec(s) in data/mechanics/specs (not committed).`);
} else {
  const rejected = join(state, 'rejected');
  await mkdir(rejected, { recursive: true });
  for (const id of written) await rename(join(specDir, `${id}.json`), join(rejected, `${id}.json`));
  await run('npm.cmd run import:mechanics');
  console.error(`Checks failed; moved this run's ${written.length} spec(s) to ${rejected} and restored the catalog.`);
  process.exitCode = 1;
}
