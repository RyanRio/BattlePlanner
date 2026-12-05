import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ChallengeSelection } from './mechanics-queue.js';
import { parseGvgChallengeExport, type GvgChallengeExport } from '../domain/gvg-challenge.js';

export async function readEnvFile(filename: string): Promise<Record<string, string>> {
  let contents: string;
  try { contents = await readFile(filename, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  const values: Record<string, string> = {};
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([\w]+)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const raw = match[2]!;
    values[match[1]!] = /^(['"]).*\1$/.test(raw) ? raw.slice(1, -1) : raw.replace(/\s+#.*$/, '');
  }
  return values;
}

/** GVGPlanner writes this with `npm.cmd run agent -- challenge-export --remote` (hosted) or without --remote (local). */
export const DEFAULT_GVG_EXPORT = join('exports', 'gvg-challenge.json');

/** Pairs worth decoding for the current GVG: each leader's important and rebuff pairs, plus every setup category. */
export function selectionFromExport(doc: GvgChallengeExport): ChallengeSelection {
  const significantPairs: ChallengeSelection['significantPairs'] = [];
  for (const leader of doc.leaders) {
    for (const p of leader.importantPairs) significantPairs.push({ pairId: p.pairId, label: p.label, category: 'important', leaderName: leader.name });
    for (const p of leader.rebuffPairs) significantPairs.push({ pairId: p.pairId, label: p.label, category: 'rebuff', leaderName: leader.name });
  }
  for (const p of doc.setupPairs) significantPairs.push({ pairId: p.pairId, label: p.label, category: p.category, leaderName: '' });
  return { id: doc.challenge.id, name: doc.challenge.name, significantPairs };
}

export async function loadGvgSelection(
  gvgRoot: string, options: { snapshot?: string; gymId?: string } = {},
): Promise<{ selection: ChallengeSelection; source: string; fetchedAt: string }> {
  if (options.gymId) throw new Error('--gym-id is no longer used: export the challenge you want from GVGPlanner (agent challenge-export) and pass --snapshot.');
  const filename = resolve(options.snapshot ?? join(gvgRoot, DEFAULT_GVG_EXPORT));
  let raw: string;
  try { raw = await readFile(filename, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new Error(`No GVG challenge export at ${filename}. In GVGPlanner run: npm.cmd run agent -- challenge-export --remote`
      + ' (or use --pair to pick pairs directly).');
  }
  const parsed = JSON.parse(raw) as { generatedAt?: string; currentChallenge?: ChallengeSelection; schema?: string };
  // Older static-browser snapshots carry a ready-made selection.
  if (!parsed.schema && parsed.currentChallenge)
    return { selection: parsed.currentChallenge, source: filename, fetchedAt: parsed.generatedAt ?? 'unknown' };
  const doc = parseGvgChallengeExport(parsed);
  return { selection: selectionFromExport(doc), source: `GVGPlanner ${doc.source} export (${filename})`, fetchedAt: doc.exportedAt };
}
