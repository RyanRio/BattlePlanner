import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMechanicsSelection } from './mechanics-selection.js';

const execute = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await execute('git', args, { cwd, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

export interface MergeSession {
  branch: string;
  attempts: Record<string, { status: string; commit?: string }>;
}

export async function sessionMergePlan(cwd: string, session: MergeSession): Promise<{
  pending: string[]; skipped: string[];
}> {
  if (!session.branch?.startsWith('mechanics-agent/') || !session.attempts || typeof session.attempts !== 'object') {
    throw new Error('Invalid mechanics session.');
  }
  const history = (await git(cwd, 'log', '--reverse', '--format=%H %s', session.branch, '--')).split('\n');
  const verified = new Set<string>();
  for (const [family, attempt] of Object.entries(session.attempts)) {
    if (attempt.status !== 'verified') continue;
    const matches = history.filter((line) => line.endsWith(` Support mechanic family ${family}`));
    const match = attempt.commit
      ? matches.find((line) => line.split(' ')[0] === attempt.commit)
      : matches.length === 1 ? matches[0] : undefined;
    if (!match) throw new Error(`Cannot uniquely resolve verified commit for family ${family}; inspect the worker history.`);
    verified.add(match.split(' ')[0]!);
  }
  // git cherry detects patch-equivalent cherry-picks as well as commits already in HEAD.
  const unmerged = new Map((await git(cwd, 'cherry', 'HEAD', session.branch)).split('\n').filter(Boolean)
    .map((line) => [line.slice(2), line[0]]));
  const pending: string[] = [];
  const skipped: string[] = [];
  // A conflict resolution changes patch identity. Preserve cherry-pick provenance
  // so a previously merged worker commit is not scheduled again on the next run.
  const appliedHistory = await git(cwd, 'log', '--format=%B', 'HEAD');
  const applied = new Set([...appliedHistory.matchAll(/\(cherry picked from commit ([a-f0-9]{40})\)/g)].map((match) => match[1]));
  for (const line of history) {
    const commit = line.split(' ')[0]!;
    if (!verified.has(commit)) continue;
    (unmerged.get(commit) === '+' && !applied.has(commit) ? pending : skipped).push(commit);
  }
  return { pending, skipped };
}

export async function assertMergeReady(cwd: string): Promise<void> {
  if (await git(cwd, 'branch', '--show-current') !== 'main') throw new Error('Run mechanics:merge from the main branch.');
  if (await git(cwd, 'status', '--porcelain')) throw new Error('Commit or stash local changes before mechanics:merge. Nothing changed.');
  for (const name of ['CHERRY_PICK_HEAD', 'MERGE_HEAD', 'REBASE_HEAD']) {
    try { await git(cwd, 'rev-parse', '--verify', name); }
    catch { continue; }
    throw new Error(`A Git operation is already in progress (${name}); finish it before mechanics:merge.`);
  }
}

export async function mergeMechanicsSession(): Promise<void> {
  const { values } = parseArgs({ options: {
    pair: { type: 'string', multiple: true },
    session: { type: 'string' }, 'dry-run': { type: 'boolean', default: false },
    'gvg-root': { type: 'string' }, snapshot: { type: 'string' }, 'gym-id': { type: 'string' },
  } });
  let sessionFile = values.session ? resolve(values.session) : undefined;
  if (!sessionFile) {
    const selected = await loadMechanicsSelection(root, resolve(values['gvg-root'] ?? join(root, '../GVGPlanner')), {
      ...(values.pair ? { pairs: values.pair } : {}),
      ...(values.snapshot ? { snapshot: values.snapshot } : {}), ...(values['gym-id'] ? { gymId: values['gym-id'] } : {}),
    });
    const scopeHash = createHash('sha256').update(JSON.stringify([...new Set(
      selected.selection.significantPairs.map((pair) => pair.pairId))].sort())).digest('hex').slice(0, 12);
    sessionFile = join(root, '.mechanics-agent/sessions', `${selected.selection.id}-${scopeHash}.json`);
  }
  const session = JSON.parse(await readFile(sessionFile, 'utf8')) as MergeSession;
  const plan = await sessionMergePlan(root, session);
  console.log(`Session: ${sessionFile}\nWorker branch: ${session.branch}`);
  console.log(`Already applied: ${plan.skipped.length}. Verified commits to cherry-pick: ${plan.pending.length}.`);
  for (const commit of plan.pending) console.log(`  ${commit}`);
  if (values['dry-run']) { console.log('Dry run: no commits applied.'); return; }
  if (!plan.pending.length) { console.log('Nothing to cherry-pick.'); return; }
  await assertMergeReady(root);
  try {
    const result = await execute('git', ['cherry-pick', '-x', ...plan.pending], { cwd: root, maxBuffer: 8 * 1024 * 1024 });
    console.log(result.stdout.trim());
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string };
    throw new Error(`Cherry-pick stopped. Earlier commits may already be applied.\n${failure.stdout ?? ''}\n${failure.stderr ?? failure.message}\nResolve conflicts, then run git cherry-pick --continue, or git cherry-pick --abort to undo this batch.\nAfter continuing, run npm.cmd run import:mechanics and npm.cmd run check.`);
  }
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw new Error('Commits applied. Run npm.cmd run import:mechanics and npm.cmd run check.');
  for (const script of ['import:mechanics', 'check']) {
    try {
      const result = await execute(process.execPath, [npmCli, 'run', script], { cwd: root, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
      console.log(result.stdout.trim());
    } catch (error) {
      const failure = error as Error & { stdout?: string; stderr?: string };
      throw new Error(`Commits applied, but ${script} failed. No commits were undone.\n${failure.stdout ?? ''}\n${failure.stderr ?? failure.message}`);
    }
  }
  console.log(`Applied ${plan.pending.length} verified commits and passed local checks. Nothing pushed.`);
}
