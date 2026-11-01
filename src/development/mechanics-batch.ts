import { execFile, spawn } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { mkdir, open, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMechanicsQueue, type MechanicFamily, type MechanicsCatalog } from './mechanics-queue.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { loadMechanicsSelection } from './mechanics-selection.js';
import { familyReference, hasNewReferenceEvidence, loadPomaToolsReference } from './pomatools-reference.js';
import { assertMergeReady, sessionMergePlan, type MergeSession } from './merge-mechanics-session.js';
import { groupMechanicFamilies, mechanicTaskIds } from './mechanics-groups.js';
import { applyDamageScope } from './damage-scope.js';

const execute = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const agentRoot = join(root, '.mechanics-agent');
const json = async <T>(file: string): Promise<T> => JSON.parse(await readFile(file, 'utf8')) as T;
const optionalJson = async <T>(file: string): Promise<T | undefined> => {
  try { return await json<T>(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
};
const save = async (file: string, value: unknown): Promise<void> => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  await rename(`${file}.tmp`, file);
};
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await execute('git', args, { cwd, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

interface BatchAttempt {
  status: 'running' | 'failed' | 'verified' | 'needs-research';
  pomaToolsEvidence?: unknown; commit?: string; error?: string;
  family?: MechanicFamily;
}
interface BatchSession extends MergeSession {
  challengeId: string; worktree: string; totalTokens: number;
  attempts: Record<string, BatchAttempt>; worktreeRemovedAt?: string;
}
interface Ledger {
  schemaVersion: 1;
  families: Record<string, { status: BatchAttempt['status']; pomaToolsEvidence?: unknown }>;
  runs: Array<{ familyId: string; sessionFile: string; branch: string; status: string; tokens: number }>;
}

export function batchEligible(family: MechanicFamily, previous: Ledger['families'][string] | undefined,
  currentEvidence: unknown, includeOther: boolean, retryResearched = false): boolean {
  if (!includeOther && family.damagePriority === 'other') return false;
  if (!previous) return true;
  return previous.status === 'needs-research' && (retryResearched || hasNewReferenceEvidence(previous.pomaToolsEvidence, currentEvidence));
}

export function batchWorkspaceTasks(families: MechanicFamily[], maxFamilies: number, familiesPerPrompt: number): MechanicFamily[] {
  if (!Number.isSafeInteger(maxFamilies) || maxFamilies < 1) throw new Error('max-families must be a positive integer.');
  return groupMechanicFamilies(families.slice(0, maxFamilies), familiesPerPrompt);
}

/** A failed cycle never reaches cleanup. Merge/check failures retain its checkout too. */
export async function freshFamilyCycle(options: {
  work: () => Promise<'verified' | 'needs-research'>;
  merge: () => Promise<void>;
  cleanup: () => Promise<void>;
}): Promise<'verified' | 'needs-research'> {
  const status = await options.work();
  if (status === 'verified') await options.merge();
  await options.cleanup();
  return status;
}

export async function removeBatchWorktree(cwd: string, session: { worktree: string; branch: string }): Promise<void> {
  const allowedRoot = resolve(cwd, '.mechanics-agent/workspaces');
  const target = resolve(session.worktree);
  const within = relative(allowedRoot, target);
  if (!within || within === '..' || within.startsWith(`..\\`) || within.startsWith('../') || isAbsolute(within)) {
    throw new Error(`Refusing cleanup outside mechanics workspaces: ${target}`);
  }
  const registry = await git(cwd, 'worktree', 'list', '--porcelain');
  const registered = registry.split(/\r?\n\r?\n/).some((block) => {
    const lines = block.split(/\r?\n/);
    const path = lines.find((line) => line.startsWith('worktree '))?.slice(9);
    return path && resolve(path) === target && lines.includes(`branch refs/heads/${session.branch}`);
  });
  if (!registered || !session.branch.startsWith('mechanics-agent/')) throw new Error('Worker path/branch does not match Git worktree registry. Nothing removed.');
  if (await git(target, 'status', '--porcelain')) throw new Error('Worker has uncommitted changes; checkout retained.');
  // Git removes the registered checkout, including its ignored node_modules. Never force it.
  await git(cwd, 'worktree', 'remove', target);
}

async function npm(script: string, args: string[] = []): Promise<void> {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw new Error('Launch through npm.cmd run mechanics:batch.');
  await new Promise<void>((accept, reject) => {
    const child = spawn(process.execPath, [npmCli, 'run', script, ...(args.length ? ['--', ...args] : [])],
      { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? accept() : reject(new Error(`${script} stopped (${signal ?? code}). Worker state preserved.`)));
  });
}

export async function runMechanicsBatch(args = process.argv.slice(2)): Promise<void> {
  const { values } = parseArgs({ args, options: {
    pair: { type: 'string', multiple: true },
    'only-family': { type: 'string', multiple: true },
    'clarification-file': { type: 'string' },
    'families-per-prompt': { type: 'string', default: '1' },
    'no-input': { type: 'boolean', default: false },
    'retry-researched': { type: 'boolean', default: false },
    'max-families': { type: 'string', default: '5' }, 'max-tokens': { type: 'string', default: '1000000' },
    'max-total-tokens': { type: 'string', default: '3000000' }, 'max-minutes': { type: 'string', default: '15' },
    'max-batch-minutes': { type: 'string', default: '60' }, 'max-repairs': { type: 'string', default: '2' },
    'include-other-effects': { type: 'boolean', default: false }, 'dry-run': { type: 'boolean', default: false },
    model: { type: 'string' }, 'env-file': { type: 'string' }, snapshot: { type: 'string' },
    'gvg-root': { type: 'string' }, 'gym-id': { type: 'string' },
  } });
  const integer = (key: keyof typeof values, minimum = 1): number => {
    const number = Number(values[key]);
    if (!Number.isSafeInteger(number) || number < minimum) throw new Error(`${key} must be an integer >= ${minimum}.`);
    return number;
  };
  const maxFamilies = integer('max-families'), perFamilyTokens = integer('max-tokens');
  if (values['clarification-file'] && !values['only-family']?.length) throw new Error('Batch clarification requires only-family scope.');
  const familiesPerPrompt = integer('families-per-prompt');
  const totalTokenLimit = integer('max-total-tokens'), minutes = integer('max-minutes');
  const batchMinutes = integer('max-batch-minutes'), repairs = integer('max-repairs', 0);
  const selected = await loadMechanicsSelection(root, resolve(values['gvg-root'] ?? join(root, '../GVGPlanner')), {
    ...(values.pair ? { pairs: values.pair } : {}),
    ...(values.snapshot ? { snapshot: values.snapshot } : {}), ...(values['gym-id'] ? { gymId: values['gym-id'] } : {}),
  });
  const scope = createHash('sha256').update(JSON.stringify([...new Set(selected.selection.significantPairs.map((pair) => pair.pairId))].sort())).digest('hex').slice(0, 12);
  const sessionFile = join(agentRoot, 'sessions', `${selected.selection.id}-${scope}.json`);
  const ledgerFile = join(agentRoot, 'batches', `${selected.selection.id}-${scope}.json`);
  const ledger = await optionalJson<Ledger>(ledgerFile) ?? { schemaVersion: 1, families: {}, runs: [] };
  const existing = await optionalJson<BatchSession>(sessionFile);
  // A group deferred on now-excluded healing must not keep its other members
  // deferred forever merely because external reference evidence is unchanged.
  for (const attempt of Object.values(existing?.attempts ?? {})) {
    if (attempt.status !== 'needs-research' || !attempt.family?.memberFamilies) continue;
    const scoped = applyDamageScope(attempt.family);
    if (scoped.passives.length === attempt.family.passives.length) continue;
    for (const member of scoped.memberFamilies ?? []) {
      if (ledger.families[member.id]?.status === 'needs-research') delete ledger.families[member.id];
    }
  }
  for (const [id, attempt] of Object.entries(existing?.attempts ?? {})) {
    const family = attempt.family ? applyDamageScope(attempt.family) : undefined;
    const scopeChanged = family && family.passives.length !== attempt.family!.passives.length;
    for (const member of family?.memberFamilies ?? (family ? [family] : [])) {
      if (scopeChanged) continue;
      if (!ledger.families[member.id] && attempt.status === 'needs-research') ledger.families[member.id] = {
        status: attempt.status, ...(attempt.pomaToolsEvidence ? { pomaToolsEvidence: attempt.pomaToolsEvidence } : {}),
      };
    }
    if (!attempt.family && !ledger.families[id] && attempt.status === 'needs-research') ledger.families[id] = {
      status: attempt.status, ...(attempt.pomaToolsEvidence ? { pomaToolsEvidence: attempt.pomaToolsEvidence } : {}),
    };
  }
  const reference = await loadPomaToolsReference(root);
  const processedThisRun = new Set<string>();
  let deferredCount = 0;
  const queue = async () => {
    const [data, catalog] = await Promise.all([
      json<{ pairs: StructuredPair[] }>(join(root, 'data/normalized/structured-pairs.json')),
      json<MechanicsCatalog>(join(root, 'data/normalized/mechanics-catalog.json')),
    ]);
    const result = buildMechanicsQueue(selected.selection, data.pairs, catalog);
    deferredCount = result.families.filter((family) => ledger.families[family.id]?.status === 'needs-research').length;
    if (result.unmatchedPairs.length || result.missingPassiveIds.length) throw new Error('Refresh data: selected pairs or passive records are missing.');
    return result.families.filter((family) => (!values['only-family'] || values['only-family'].includes(family.id)) && !processedThisRun.has(family.id) && batchEligible(family, ledger.families[family.id],
      familyReference(reference, (ledger.families[family.id]?.pomaToolsEvidence as { passiveModels?: { id: number }[] } | undefined)?.passiveModels?.map((record) => record.id) ?? family.passives.map((passive) => passive.id)), values['include-other-effects']!, values['retry-researched']!));
  };
  const initial = await queue();
  if (!initial.length && deferredCount) console.log(`No eligible new work. ${deferredCount} currently undecoded families are deferred for research. Answer their saved questions or explicitly use --retry-researched to revisit them; zero processed does not mean all mechanics are decoded.`);
  console.log(`${selected.selection.name}: ${initial.length} eligible families. Fresh session per group of up to ${familiesPerPrompt} families; automatic local merge and checkout cleanup.`);
  console.log(`Limits: ${maxFamilies} families, ${perFamilyTokens} tokens/workspace, ${totalTokenLimit} tokens/batch, ${batchMinutes} minutes/batch. Token limits are checked between model turns; a turn can exceed them.`);
  if (values['dry-run']) {
    const groups = batchWorkspaceTasks(initial, maxFamilies, familiesPerPrompt);
    console.log(`Planned workspaces: ${groups.length}.`);
    groups.forEach((group, index) => console.log(`Workspace ${index + 1}: ${mechanicTaskIds(group).length} families | ${group.passives.map((passive) => passive.name).join('; ')}`));
    console.log('Dry run: no workers, API calls, merges, or cleanup.'); return;
  }
  await assertMergeReady(root);
  if (existing && Object.values(existing.attempts).some((attempt) => attempt.status === 'failed' || attempt.status === 'running')) {
    throw new Error('The current session has failed/running work. Resume or resolve it before starting a batch; nothing discarded.');
  }
  if (!process.env.npm_execpath) throw new Error('Launch through npm.cmd run mechanics:batch.');
  await mkdir(agentRoot, { recursive: true });
  const owner = randomUUID(), lockFile = join(agentRoot, 'batch.lock');
  let lock;
  try { lock = await open(lockFile, 'wx'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Error(`Another batch holds ${lockFile}. If a prior process was interrupted, confirm no worker is running before removing that lock.`);
  }
  try {
    await lock.writeFile(JSON.stringify({ owner, pid: process.pid, startedAt: new Date().toISOString() }));
    await lock.close();
    if (existing && (await sessionMergePlan(root, existing)).pending.length) {
      console.log('Merging the existing verified session before continuing the batch.');
      await npm('mechanics:merge', ['--session', sessionFile]);
    }
    const snapshot = join(agentRoot, 'batches', `selection-${owner}.json`);
    await save(snapshot, { currentChallenge: selected.selection, generatedAt: selected.fetchedAt });
    await npm('import:mechanics');
    await npm('check');
    let spent = 0, completed = 0, workspaces = 0;
    const started = Date.now();
    while (completed < maxFamilies) {
      if (spent >= totalTokenLimit || Date.now() - started >= batchMinutes * 60_000) break;
      const family = batchWorkspaceTasks(await queue(), maxFamilies - completed, familiesPerPrompt)[0];
      if (!family) break;
      const members = family.memberFamilies ?? [family];
      await assertMergeReady(root);
      const previous = await optionalJson<BatchSession>(sessionFile);
      console.log(`\nBatch workspace ${workspaces + 1}: ${members.length} families (${completed}/${maxFamilies} processed): ${family.passives[0]!.name} (${family.id})`);
      let session: BatchSession | undefined;
      try {
        await freshFamilyCycle({
          work: async () => {
            await npm('mechanics:agent', ['--new-session', ...members.flatMap((member) => ['--task-family', member.id]),
              '--families-per-prompt', String(familiesPerPrompt), '--max-families', String(members.length),
              '--snapshot', snapshot, '--batch-owner', owner,
              '--max-tokens', String(Math.min(perFamilyTokens, totalTokenLimit - spent)),
              '--max-minutes', String(Math.min(minutes, Math.max(1, Math.ceil(batchMinutes - (Date.now() - started) / 60_000)))),
              '--max-repairs', String(repairs), ...(values.model ? ['--model', values.model] : []),
              ...(values['clarification-file'] ? ['--clarification-file', resolve(values['clarification-file'])] : []),
              ...(values['no-input'] ? ['--no-input'] : []),
              ...(values['env-file'] ? ['--env-file', resolve(values['env-file'])] : [])]);
            session = await json<BatchSession>(sessionFile);
            const attempt = session.attempts[family.id];
            if (session.branch === previous?.branch || Object.keys(session.attempts).length !== 1 || !attempt
              || (attempt.status !== 'verified' && attempt.status !== 'needs-research')) throw new Error('Expected a fresh, completed one-group session. Checkout retained.');
            return attempt.status;
          },
          merge: async () => { await npm('mechanics:merge', ['--session', sessionFile]); },
          cleanup: async () => {
            await removeBatchWorktree(root, session!);
            session!.worktreeRemovedAt = new Date().toISOString();
            await save(sessionFile, session);
            await save(join(agentRoot, 'sessions', `batch-${session!.branch.replaceAll('/', '-')}.json`), session);
            console.log(`Removed worker checkout. Branch and session evidence retained: ${session!.branch}`);
          },
        });
      } finally {
        const saved = await optionalJson<BatchSession>(sessionFile);
        if (saved && saved.branch !== previous?.branch && saved.attempts[family.id]) {
          const attempt = saved.attempts[family.id]!;
          spent += saved.totalTokens;
          for (const member of members) ledger.families[member.id] = { status: attempt.status,
            ...(attempt.pomaToolsEvidence ? { pomaToolsEvidence: attempt.pomaToolsEvidence } : {}) };
          ledger.runs.push({ familyId: family.id, sessionFile, branch: saved.branch, status: attempt.status, tokens: saved.totalTokens });
          await save(ledgerFile, ledger);
        }
      }
      completed += members.length;
      members.forEach((member) => processedThisRun.add(member.id));
      workspaces++;
    }
    console.log(`Batch finished: ${completed} families processed in ${workspaces} workspaces; ${spent} tokens this batch. Ledger: ${ledgerFile}. Nothing pushed.`);
  } finally {
    await lock.close().catch(() => {});
    await unlink(lockFile);
  }
}
