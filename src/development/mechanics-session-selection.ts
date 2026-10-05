import { readFile, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { ChallengeSelection, MechanicFamily } from './mechanics-queue.js';

interface SavedScope {
  challengeId: string; worktree: string; branch: string;
  selection?: ChallengeSelection;
  attempts: Record<string, { family?: MechanicFamily }>;
  worktreeRemovedAt?: string;
}

export async function findMechanicsSession(directory: string, familyId: string, filename?: string): Promise<{
  sessionFile: string; selection: ChallengeSelection;
}> {
  const candidates: Array<{ sessionFile: string; session: SavedScope }> = [];
  let files: string[] = [];
  if (filename) files = [resolve(filename)];
  else {
    try { files = (await readdir(directory)).filter((name) => name.endsWith('.json')).map((name) => join(directory, name)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  for (const sessionFile of files) {
    const session = JSON.parse(await readFile(sessionFile, 'utf8')) as SavedScope;
    if (!session.challengeId || !session.worktree || !session.branch || !session.attempts) {
      if (filename) throw new Error('Invalid mechanics session file.');
      continue;
    }
    // Only live scope records, never archived attempts or historical batch sessions.
    const suffix = basename(sessionFile).slice(session.challengeId.length);
    if (!filename && (!basename(sessionFile).startsWith(session.challengeId) || !/^-[a-f0-9]{12}\.json$/.test(suffix))) continue;
    if (session.attempts[familyId]) candidates.push({ sessionFile, session });
  }
  if (!candidates.length) throw new Error(`No saved session contains family ${familyId}. Repeat the original --pair selection or supply --session PATH. No session created.`);
  if (candidates.length > 1) throw new Error(`Family ${familyId} occurs in multiple sessions. Choose --session PATH: ${candidates.map((candidate) => candidate.sessionFile).join(', ')}. No session created.`);
  const { sessionFile, session } = candidates[0]!;
  if (session.worktreeRemovedAt) throw new Error('The saved worker checkout was removed by batch cleanup; it cannot be resumed. No session created.');
  const family = session.attempts[familyId]!.family;
  // Older sessions did not save the whole selection. A targeted operation only needs
  // the recorded family's pairs, and still uses the original session file/checkout.
  const selection = session.selection ?? (family?.pairs.length ? {
    id: session.challengeId, name: `Saved task: ${family.passives.map((passive) => passive.name).join('; ')}`,
    significantPairs: family.pairs.map((pair) => ({ pairId: pair.trackerPairId,
      label: pair.name, category: 'saved-task', leaderName: '' })),
  } : undefined);
  if (!selection) throw new Error('This legacy session has no saved pair selection. Repeat the original --pair flags. No session created.');
  return { sessionFile, selection };
}
