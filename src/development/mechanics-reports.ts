import { readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionMergePlan, type MergeSession } from './merge-mechanics-session.js';

const execute = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
type Data = Record<string, any>;
const json = async (file: string): Promise<Data> => JSON.parse(await readFile(file, 'utf8'));

export function redactContext(text: string): string {
  return text.replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{20,}/gi, '$1[REDACTED_TOKEN]');
}
const block = (text: string): string => {
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((match) => match[0].length + 1)));
  return `${fence}\n${redactContext(text)}\n${fence}\n`;
};
const textContent = (payload: Data): string => (payload.content ?? []).map((item: Data) => item.text ?? '').join('\n');
const outputText = (payload: Data): string => typeof payload.output === 'string' ? payload.output : JSON.stringify(payload.output ?? payload, null, 2);

export function traceContext(rows: Data[]): { markdown: string; stats: Data } {
  const sections: string[] = [];
  const stats: Data = { runtimeInstructionCharacters: 0, userMessageCharacters: 0, toolOutputCharacters: 0,
    assistantCharacters: 0, toolCalls: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0,
    largestToolOutputs: [] };
  const seenUsage = new Set<string>();
  const calls = new Map<string, string>();
  for (const row of rows) {
    const p = row.payload ?? {};
    if (row.type === 'session_meta') {
      const instructions = typeof p.base_instructions === 'string' ? p.base_instructions : p.base_instructions?.text ?? '';
      stats.runtimeInstructionCharacters += instructions.length;
      sections.push(`### Recorded Codex base instructions\n\n${block(instructions)}`);
    } else if (row.type === 'turn_context') {
      const settings = Object.fromEntries(['turn_id', 'cwd', 'workspace_roots', 'model', 'approval_policy', 'sandbox_policy', 'current_date', 'timezone']
        .filter((key) => p[key] !== undefined).map((key) => [key, p[key]]));
      sections.push(`### Runtime settings\n\n${block(JSON.stringify(settings, null, 2))}`);
    } else if (row.type === 'response_item') {
      if (p.type === 'message' && p.channel !== 'analysis') {
        const text = textContent(p);
        if (p.role === 'user') stats.userMessageCharacters += text.length;
        else if (p.role === 'developer' || p.role === 'system') stats.runtimeInstructionCharacters += text.length;
        else stats.assistantCharacters += text.length;
        sections.push(`### ${p.role} message\n\n${block(text)}`);
      } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
        const input = p.input ?? p.arguments ?? '';
        calls.set(p.call_id ?? p.id, `${p.name ?? 'tool'}: ${typeof input === 'string' ? input : JSON.stringify(input)}`);
        stats.toolCalls++;
        sections.push(`### Tool call: ${p.name ?? 'tool'}\n\n${block(typeof input === 'string' ? input : JSON.stringify(input, null, 2))}`);
      } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
        const text = outputText(p);
        stats.toolOutputCharacters += text.length;
        stats.largestToolOutputs.push({ characters: text.length, call: calls.get(p.call_id) ?? p.call_id ?? 'unknown' });
        sections.push(`### Tool output (${text.length} characters)\n\n${block(text)}`);
      }
    } else if (row.type === 'token_usage_record') {
      const identity = p.response_id ?? `${row.timestamp}:${p.turn_id}`;
      if (seenUsage.has(identity)) continue;
      seenUsage.add(identity);
      const usage = p.usage ?? {};
      stats.inputTokens += usage.input_tokens ?? 0;
      stats.cachedInputTokens += usage.cached_input_tokens ?? 0;
      stats.cacheWriteTokens += usage.cache_write_input_tokens ?? 0;
      stats.outputTokens += usage.output_tokens ?? 0;
    }
  }
  stats.largestToolOutputs.sort((a: Data, b: Data) => b.characters - a.characters);
  stats.largestToolOutputs = stats.largestToolOutputs.slice(0, 10);
  return { markdown: sections.join('\n'), stats };
}

async function filesBelow(directory: string): Promise<string[]> {
  const result: string[] = [];
  try {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) result.push(...await filesBelow(path));
      else result.push(path);
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return result;
}

export async function mechanicsReports(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    ledger: { type: 'string' }, family: { type: 'string' }, output: { type: 'string' },
  } });
  const mode = positionals[0];
  if (positionals.length !== 1 || (mode !== 'status' && mode !== 'context')) throw new Error('Expected status or context.');
  let ledgerFile = values.ledger ? resolve(values.ledger) : undefined;
  if (!ledgerFile) {
    const candidates = await Promise.all((await filesBelow(join(root, '.mechanics-agent/batches')))
      .filter((file) => file.endsWith('.json') && !file.includes('selection-'))
      .map(async (file) => ({ file, modified: (await stat(file)).mtimeMs })));
    ledgerFile = candidates.sort((a, b) => b.modified - a.modified)[0]?.file;
  }
  if (!ledgerFile) throw new Error('No batch ledger found.');
  const ledger = await json(ledgerFile);
  if (!Array.isArray(ledger.runs)) throw new Error('Invalid batch ledger.');
  const sessions = new Map<string, { file: string; data: Data }>();
  for (const file of await filesBelow(join(root, '.mechanics-agent/sessions'))) {
    if (!file.endsWith('.json')) continue;
    const data = await json(file);
    if (data.branch && data.attempts) sessions.set(data.branch, { file, data });
  }
  const traceFiles = mode === 'context' ? await filesBelow(join(root, '.mechanics-agent/codex-home/sessions')) : [];
  const summary: Data[] = [];
  const transcripts: string[] = [];
  const promptOnly: string[] = [];
  for (const run of ledger.runs as Data[]) {
    if (values.family && run.familyId !== values.family) continue;
    const saved = sessions.get(run.branch);
    const attempt = saved?.data.attempts[run.familyId];
    const name = attempt?.family?.passives?.[0]?.name ?? run.familyId;
    let applied: boolean | null = null;
    if (attempt?.status === 'verified') {
      const plan = await sessionMergePlan(root, saved!.data as MergeSession);
      applied = plan.pending.length === 0;
    }
    let checkoutPresent = false;
    if (saved?.data.worktree) {
      try { await stat(saved.data.worktree); checkoutPresent = true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    const status = attempt?.status ?? run.status;
    const row: Data = { family: run.familyId, name, status, applied, checkoutPresent,
      error: attempt?.error, completedTurnTokens: run.tokens, threadId: attempt?.threadId, sessionFile: saved?.file };
    summary.push(row);
    console.log(`${run.familyId} | ${name} | ${status} | merged: ${applied === null ? 'n/a' : applied} | checkout: ${checkoutPresent ? 'retained' : 'removed'}`);
    if (attempt?.error) console.log(`  ${attempt.error}`);
    if (status === 'failed' && attempt?.threadId) console.log(`  Resume: npm.cmd run mechanics:agent -- --resume-family ${run.familyId}`);
    if (mode === 'context') {
      const trace = traceFiles.find((file) => attempt?.threadId && file.endsWith(`${attempt.threadId}.jsonl`));
      let exported: ReturnType<typeof traceContext> | undefined;
      if (trace) {
        const rows = (await readFile(trace, 'utf8')).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Data);
        exported = traceContext(rows);
        const suppliedMessages = rows.filter((row) => row.type === 'response_item' && row.payload?.type === 'message'
          && row.payload?.role === 'user').map((row) => block(textContent(row.payload)));
        promptOnly.push(`## ${name} — ${run.familyId}\n\n${suppliedMessages.join('\n')}`);
        row.contextStats = exported.stats;
        row.trace = trace;
      }
      transcripts.push(`## ${name} — ${run.familyId}\n\n${block(JSON.stringify(row, null, 2))}
### Saved controller prompt/schema captures\n\n${block(JSON.stringify(attempt?.contextTurns ?? 'Not captured by this version; actual prompts are available in the trace below.', null, 2))}
### Saved supplied source evidence\n\n${block(JSON.stringify({ family: attempt?.family, plan: attempt?.plan,
        pomaToolsEvidence: attempt?.pomaToolsEvidence, clarification: attempt?.clarification, repairs: attempt?.repairs }, null, 2))}
${exported?.markdown ?? 'Worker trace unavailable; supplied source evidence above is all that remains recorded.'}`);
    }
  }
  const reportDirectory = join(root, '.mechanics-agent/reports');
  await mkdir(reportDirectory, { recursive: true });
  const statusFile = join(reportDirectory, 'latest-batch-status.json');
  await writeFile(statusFile, `${redactContext(JSON.stringify({ ledgerFile, families: summary }, null, 2))}\n`);
  const failures = summary.filter((row) => row.status === 'failed' || row.status === 'running'
    || (row.status === 'verified' && (row.applied === false || row.checkoutPresent)));
  console.log(`Unfinished/failed entries: ${failures.length}. Research-only entries: ${summary.filter((row) => row.status === 'needs-research').length}. Report: ${statusFile}`);
  if (mode === 'context') {
    const output = resolve(values.output ?? join(reportDirectory, 'latest-batch-context.md'));
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, `# Recorded mechanics-worker context\n\nLedger: ${ledgerFile}\n\nThis export contains recorded base/runtime instructions, actual user prompts, supplied evidence, tool calls and full tool outputs, and visible assistant replies in chronological order within each thread. It is a trace, not the exact serialized input of every model request: compaction, unavailable tool-definition/platform metadata and context-window truncation may differ. Reasoning/encrypted records are excluded. Recognizable API keys and bearer tokens are redacted; environment credential files are never read by this exporter. Historical output schemas were not saved; future attempts capture exact controller prompts and output schemas.\n\nCharacter counts measure visible text, not tokens. Usage sums per-response records (deduplicated by response ID); cached input is already included in input totals. Failed turns may have trace usage even when the controller recorded zero completed-turn tokens.\n\n${transcripts.join('\n')}\n`, 'utf8');
    const promptsFile = join(reportDirectory, 'latest-batch-prompts.md');
    await writeFile(promptsFile, `# Actual recorded user prompts\n\nTask prompts and user-role runtime/context messages from the selected worker traces. The full context report also includes runtime instructions, tools and file outputs.\n\n${promptOnly.join('\n')}\n`, 'utf8');
    console.log(`Context exported: ${output}`);
    console.log(`Prompts-only view: ${promptsFile}`);
  }
}
