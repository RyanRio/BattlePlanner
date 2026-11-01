import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { StructuredPair } from '../domain/structured-pair.js';
import { selectMechanicsPairs } from './mechanics-selection.js';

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
    if (req.url !== '/api/mechanics-agent') { next(); return; }
    const reply = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    // Reject cross-site requests to this privileged local endpoint.
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`
      && req.headers.origin !== `https://${req.headers.host}`) {
      reply(403, { error: 'Use the simulator on this local server.' }); return;
    }
    if (req.method === 'GET') { reply(200, { available: true, job }); return; }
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
        if (body.length > 4096) throw new Error('Request too large.');
      }
      const pairs = validateTeamRequest(JSON.parse(body));
      const catalog = JSON.parse(await readFile(join(root, 'data/normalized/structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
      const selected = selectMechanicsPairs(pairs, catalog.pairs);
      const npmCli = process.env.npm_execpath;
      if (!npmCli) throw new Error('Start the simulator with npm run dev.');
      const current = job;
      current.pairs = selected.significantPairs.map((pair) => pair.pairId);
      const child = spawn(process.execPath, [npmCli, 'run', 'mechanics:batch', '--',
        ...current.pairs.flatMap((id) => ['--pair', id]), '--max-families', '10000',
        '--include-other-effects', '--no-input'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const append = (chunk: unknown) => { current.output = (current.output + String(chunk)).slice(-60000); };
      child.stdout.on('data', append);
      child.stderr.on('data', append);
      child.once('error', (error) => { append(error.message); current.status = 'failed'; });
      child.once('close', (code) => { current.status = code === 0 ? 'completed' : 'failed'; });
      reply(202, { available: true, job: current });
    } catch (error) {
      job = previous;
      reply(400, { error: error instanceof Error ? error.message : String(error) });
    }
  };
}
