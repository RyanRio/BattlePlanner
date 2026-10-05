import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StructuredPair } from '../domain/structured-pair.js';
import type { ChallengeSelection } from './mechanics-queue.js';
import { loadGvgSelection } from './gvg-selection.js';

const normalize = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim();

/** Resolve explicit names/IDs to the same tracker identifiers used by GVG selections. */
export function selectMechanicsPairs(queries: string[], pairs: StructuredPair[]): ChallengeSelection {
  if (!queries.length) throw new Error('Provide at least one --pair.');
  const selected = new Map<string, StructuredPair>();
  for (const query of queries) {
    let name = normalize(query);
    const champion = name.match(/^(?:neo champion|nc) (.+)$/);
    if (champion) name = `${champion[1]} (champion)`;
    const idMatches = pairs.filter((pair) => pair.id === query.trim() || pair.trackerPairId === query.trim());
    const matches = idMatches.length ? idMatches : pairs.filter((pair) =>
      normalize(pair.displayName) === name || normalize(pair.displayName.split('&')[0]!) === name);
    if (matches.length !== 1) {
      const suggestions = pairs.filter((pair) => normalize(pair.displayName).includes(name))
        .map((pair) => `${pair.displayName} [${pair.trackerPairId}]`);
      throw new Error(`${matches.length ? 'Ambiguous' : 'Unknown'} pair: ${query}. Use an exact display name, trainer name, or pair ID.${suggestions.length ? ` Candidates: ${suggestions.join(', ')}` : ''}`);
    }
    const pair = matches[0]!;
    selected.set(pair.trackerPairId, pair);
  }
  const ids = [...selected.keys()].sort();
  return {
    id: `pairs-${createHash('sha256').update(JSON.stringify(ids)).digest('hex').slice(0, 12)}`,
    name: `Selected pairs: ${[...selected.values()].map((pair) => pair.displayName).join(', ')}`,
    significantPairs: ids.map((id) => ({ pairId: id, label: selected.get(id)!.displayName,
      category: 'explicit', leaderName: '' })),
  };
}

export async function loadMechanicsSelection(root: string, gvgRoot: string,
  options: { pairs?: string[]; snapshot?: string; gymId?: string } = {},
): Promise<{ selection: ChallengeSelection; source: string; fetchedAt: string }> {
  if (!options.pairs?.length) return loadGvgSelection(gvgRoot, options);
  if (options.snapshot || options.gymId) throw new Error('--pair cannot be combined with --snapshot or --gym-id.');
  const catalog = JSON.parse(await readFile(join(root, 'data/normalized/structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
  return { selection: selectMechanicsPairs(options.pairs, catalog.pairs),
    source: 'Explicit local pair selection', fetchedAt: new Date().toISOString() };
}
