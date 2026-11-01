import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { StructuredPair } from '../domain/structured-pair.js';
import { selectMechanicsPairs } from './mechanics-selection.js';
import { ignoredPassiveCategory } from '../domain/passive-scope.js';
import { buildMechanicsQueue, type MechanicsCatalog } from './mechanics-queue.js';

interface SavedWebSession {
  branch?: string;
  totalTokens: number;
  worktreeRemovedAt?: string;
  attempts: Record<string, { status: string; threadId?: string;
    result?: { questions?: string[]; summary?: string }; plan?: { questions?: string[]; rationale?: string };
    family?: { id: string; memberFamilies?: Array<{ id: string }>; passives: Array<{ name: string; description?: string; childIds?: number[] }> } }>;
}

export function webRunOptions(value: { action?: unknown; maxTokens?: unknown; familiesPerPrompt?: unknown }) {
  const action = value.action ?? 'batch';
  if (action !== 'batch' && action !== 'resume' && action !== 'research' && action !== 'retry-research') throw new Error('Unknown agent action.');
  const maxTokens = value.maxTokens ?? 2000000;
  const familiesPerPrompt = value.familiesPerPrompt ?? 3;
  if (!Number.isSafeInteger(maxTokens) || Number(maxTokens) < 100000 || Number(maxTokens) > 10000000)
    throw new Error('Token limit must be an integer between 100000 and 10000000.');
  if (!Number.isSafeInteger(familiesPerPrompt) || Number(familiesPerPrompt) < 1 || Number(familiesPerPrompt) > 5)
    throw new Error('Families per prompt must be an integer from 1 to 5.');
  return { action, maxTokens: Number(maxTokens), familiesPerPrompt: Number(familiesPerPrompt) };
}

export async function teamWebSession(root: string, queries: string[]) {
  const catalog = JSON.parse(await readFile(join(root, 'data/normalized/structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
  const selected = selectMechanicsPairs(queries, catalog.pairs);
  let activeFamilies: Set<string> | undefined;
  try {
    const mechanics = JSON.parse(await readFile(join(root, 'data/normalized/mechanics-catalog.json'), 'utf8')) as MechanicsCatalog;
    activeFamilies = new Set(buildMechanicsQueue(selected, catalog.pairs, mechanics).families.map((family) => family.id));
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const sessionFile = join(root, '.mechanics-agent/sessions', `${selected.id}-${selected.id.slice(6)}.json`);
  let session: SavedWebSession | undefined;
  try { session = JSON.parse(await readFile(sessionFile, 'utf8')) as SavedWebSession; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const resumable = session && !session.worktreeRemovedAt ? Object.entries(session.attempts)
    .filter(([, attempt]) => attempt.status === 'failed' && attempt.threadId)
    .map(([familyId, attempt]) => ({ familyId, name: attempt.family?.passives.map((passive) => passive.name).join(', ') ?? familyId,
      totalTokens: session!.totalTokens })) : [];
  const ledgerFile = join(root, '.mechanics-agent/batches', `${selected.id}-${selected.id.slice(6)}.json`);
  let ledger: { families: Record<string, { status: string }>; runs: Array<{ branch: string }> } | undefined;
  try { ledger = JSON.parse(await readFile(ledgerFile, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const sessions = session ? [session] : [];
  if (ledger) {
    const branches = new Set(ledger.runs.map((run) => run.branch));
    const directory = join(root, '.mechanics-agent/sessions');
    for (const file of await readdir(directory)) {
      if (!file.endsWith('.json')) continue;
      const saved = JSON.parse(await readFile(join(directory, file), 'utf8')) as SavedWebSession;
      if (saved.branch && branches.has(saved.branch) && saved.attempts) sessions.push(saved);
    }
  }
  const tasks = new Map<string, SavedWebSession['attempts'][string]>();
  for (const saved of sessions) for (const [id, attempt] of Object.entries(saved.attempts)) {
    const members = attempt.family?.memberFamilies?.map((member) => member.id) ?? [id];
    if (attempt.status === 'needs-research' && members.some((member) => (!activeFamilies || activeFamilies.has(member))
      && (!ledger || ledger.families[member]?.status === 'needs-research')))
      tasks.set(id, attempt);
  }
  const research = [...tasks]
    .filter(([, attempt]) => !attempt.family?.passives.every((passive) => passive.description !== undefined
      && ignoredPassiveCategory({ description: passive.description, childIds: passive.childIds ?? [] })))
    .map(([familyId, attempt]) => ({ familyId,
      name: attempt.family?.passives.map((passive) => passive.name).join(', ') ?? familyId,
      ...((attempt.result?.summary || attempt.plan?.rationale) ? { notes: attempt.result?.summary ?? attempt.plan?.rationale } : {}),
      questions: attempt.result?.questions?.length ? attempt.result.questions : attempt.plan?.questions?.length ? attempt.plan.questions
        : ['Provide game-rule evidence for the missing rules described in the saved notes. These older results have no saved question list; use Retry deferred mechanics if you need the agent to ask specific questions.'],
      memberIds: attempt.family?.memberFamilies?.map((member) => member.id) ?? [familyId] }));
  return { selected, sessionFile, resumable, research };
}

export function researchEvidence(questions: string[], answers: unknown): string {
  if (!questions.length || !Array.isArray(answers) || answers.length !== questions.length
    || answers.some((answer) => typeof answer !== 'string' || !answer.trim()))
    throw new Error('Answer each saved research question before continuing.');
  const text = questions.map((question, index) => `Question: ${question}\nUser answer: ${answers[index].trim()}`).join('\n\n');
  if (text.length > 24000) throw new Error('Research answers exceed 24000 characters.');
  return text;
}

export function validateTeamRequest(value: unknown): string[] {
  const pairs = (value as { pairs?: unknown } | null)?.pairs;
  if (!Array.isArray(pairs) || !pairs.length || pairs.length > 3
    || pairs.some((id) => typeof id !== 'string' || !id.trim() || id.length > 200)) {
    throw new Error('Select one to three team pairs.');
  }
  return [...new Set(pairs as string[])];
}

/** Local Vite middleware only: never bundled into the public simulator. */
export function mechanicsWebMiddleware(root: string) {
  let job: { status: 'running' | 'completed' | 'failed'; pairs: string[]; output: string; startedAt: string } | null = null;
  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/api/mechanics-agent') { next(); return; }
    const reply = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    // Reject cross-site requests to this privileged local endpoint.
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`
      && req.headers.origin !== `https://${req.headers.host}`) {
      reply(403, { error: 'Use the simulator on this local server.' }); return;
    }
    if (req.method === 'GET') {
      try {
        const pairs = url.searchParams.getAll('pair');
        const state = pairs.length ? await teamWebSession(root, validateTeamRequest({ pairs })) : undefined;
        reply(200, { available: true, job, resumable: state?.resumable ?? [], research: state?.research ?? [] });
      } catch (error) { reply(400, { error: error instanceof Error ? error.message : String(error) }); }
      return;
    }
    if (req.method !== 'POST') { reply(405, { error: 'Use GET or POST.' }); return; }
    if (req.headers['content-type'] !== 'application/json') { reply(415, { error: 'Expected application/json.' }); return; }
    if (job?.status === 'running') { reply(409, { error: 'A mechanics agent run is already active.', job }); return; }
    // Reserve the runner before asynchronous request/catalog reads.
    const previous = job;
    job = { status: 'running', pairs: [], output: '', startedAt: new Date().toISOString() };
    try {
      let body = '';
      for await (const chunk of req) {
        body += String(chunk);
        if (body.length > 100000) throw new Error('Request too large.');
      }
      const request = JSON.parse(body);
      const pairs = validateTeamRequest(request);
      const options = webRunOptions(request);
      const { selected, sessionFile, resumable, research } = await teamWebSession(root, pairs);
      const questionTask = research.find((item) => item.familyId === request.familyId);
      let evidenceFile: string | undefined;
      if (options.action === 'research') {
        if (!questionTask) throw new Error('This team has no saved research task with that ID.');
        const evidence = researchEvidence(questionTask.questions, request.answers);
        const directory = join(root, '.mechanics-agent/answers');
        await mkdir(directory, { recursive: true });
        evidenceFile = join(directory, `${randomUUID()}.txt`);
        await writeFile(evidenceFile, evidence);
      }
      const attempt = resumable.find((item) => item.familyId === request.familyId);
      if (options.action === 'resume' && (!attempt || options.maxTokens <= attempt.totalTokens))
        throw new Error('Choose a saved failed attempt and a total token limit higher than its usage.');
      const npmCli = process.env.npm_execpath;
      if (!npmCli) throw new Error('Start the simulator with npm run dev.');
      const current = job;
      current.pairs = selected.significantPairs.map((pair) => pair.pairId);
      const append = (chunk: unknown) => { current.output = (current.output + String(chunk)).slice(-60000); };
      const run = (script: string, args: string[]): Promise<void> => new Promise((accept, reject) => {
        append(`\nStarting ${script}\n`);
        const child = spawn(process.execPath, [npmCli, 'run', script, '--', ...args],
          { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', append); child.stderr.on('data', append);
        child.once('error', reject);
        child.once('close', (code) => code === 0 ? accept() : reject(new Error(`${script} stopped (${code}). Saved work preserved.`)));
      });
      const work = async () => {
        if (options.action === 'resume') {
          await run('mechanics:agent', ['--session', sessionFile, '--resume-family', attempt!.familyId,
            '--max-tokens', String(options.maxTokens), '--no-input']);
          await run('mechanics:merge', ['--session', sessionFile]);
        } else {
          await run('mechanics:batch', [...current.pairs.flatMap((id) => ['--pair', id]),
            ...(options.action === 'retry-research' ? ['--retry-researched'] : []),
            ...(questionTask && options.action === 'research' ? [...questionTask.memberIds.flatMap((id) => ['--only-family', id]),
              '--retry-researched', '--clarification-file', evidenceFile!] : []),
            '--max-families', '10000', '--families-per-prompt', String(options.familiesPerPrompt),
            '--max-tokens', String(options.maxTokens), '--include-other-effects', '--no-input']);
        }
      };
      void work().then(() => { current.status = 'completed'; }, (error: unknown) => {
        append(error instanceof Error ? error.message : String(error)); current.status = 'failed';
      });
      reply(202, { available: true, job: current });
    } catch (error) {
      job = previous;
      reply(400, { error: error instanceof Error ? error.message : String(error) });
    }
  };
}
