import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ChallengeSelection } from './mechanics-queue.js';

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

interface JoinedPair { sync_pairs: { id: string; display_label: string } | Array<{ id: string; display_label: string }> | null }
interface RawChallenge {
  id: string; name: string;
  gym_challenge_leaders: Array<{ leader_name: string; gym_challenge_leader_pairs: JoinedPair[];
    gym_challenge_leader_setup_pairs: JoinedPair[] }>;
  gym_challenge_setup_pairs: Array<JoinedPair & { setup_category: string }>;
}

export async function loadGvgSelection(
  gvgRoot: string, options: { snapshot?: string; gymId?: string } = {},
): Promise<{ selection: ChallengeSelection; source: string; fetchedAt: string }> {
  if (options.snapshot) {
    const filename = resolve(options.snapshot);
    const snapshot = JSON.parse(await readFile(filename, 'utf8')) as {
      generatedAt?: string; currentChallenge?: ChallengeSelection;
    };
    if (!snapshot.currentChallenge) throw new Error('Snapshot has no currentChallenge. Refresh the GVG browser data.');
    return { selection: snapshot.currentChallenge, source: filename, fetchedAt: snapshot.generatedAt ?? 'unknown' };
  }
  const env = { ...await readEnvFile(join(gvgRoot, '.env.local')),
    ...await readEnvFile(join(gvgRoot, '.env.seed.local')), ...process.env };
  const base = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321').replace(/\/$/, '');
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY ?? env.VITE_SUPABASE_ANON_KEY;
  if (!apiKey) throw new Error('No GVG Supabase credentials configured. Use --snapshot for offline selection.');
  let accessToken = apiKey;
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    const response = await fetch(`${base}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: env.LOCAL_MEMBER_EMAIL ?? 'member@gvgplanner.local',
        password: env.LOCAL_MEMBER_PASSWORD ?? 'GauntletMember123!' }), signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`GVG sign-in failed (HTTP ${response.status}).`);
    accessToken = (await response.json() as { access_token: string }).access_token;
  }
  const params = new URLSearchParams({ is_current: 'eq.true', limit: '2', select:
    'id,name,gym_challenge_leaders(leader_name,gym_challenge_leader_pairs(sync_pairs(id,display_label)),gym_challenge_leader_setup_pairs(sync_pairs(id,display_label))),gym_challenge_setup_pairs(setup_category,sync_pairs(id,display_label))' });
  if (options.gymId) params.set('gym_id', `eq.${options.gymId}`);
  const response = await fetch(`${base}/rest/v1/gym_challenges?${params}`, {
    headers: { apikey: apiKey, Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Reading current GVG failed (HTTP ${response.status}). Use --snapshot if offline.`);
  const rows = await response.json() as RawChallenge[];
  if (rows.length !== 1) throw new Error(`Found ${rows.length} current challenges; select --gym-id or set a current challenge.`);
  const challenge = rows[0]!;
  const significantPairs: ChallengeSelection['significantPairs'] = [];
  const add = (entries: JoinedPair[], category: string, leaderName: string): void => {
    for (const entry of entries) {
      const pair = Array.isArray(entry.sync_pairs) ? entry.sync_pairs[0] : entry.sync_pairs;
      if (pair) significantPairs.push({ pairId: pair.id, label: pair.display_label, category, leaderName });
    }
  };
  for (const leader of challenge.gym_challenge_leaders ?? []) {
    add(leader.gym_challenge_leader_pairs ?? [], 'important', leader.leader_name);
    add(leader.gym_challenge_leader_setup_pairs ?? [], 'rebuff', leader.leader_name);
  }
  for (const entry of challenge.gym_challenge_setup_pairs ?? []) add([entry], entry.setup_category, '');
  return { selection: { id: challenge.id, name: challenge.name, significantPairs },
    source: 'GVGPlanner current challenge (Supabase read-only)', fetchedAt: new Date().toISOString() };
}
