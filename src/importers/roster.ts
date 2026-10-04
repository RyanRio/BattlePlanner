import type { OwnedPairBuild, OwnedRoster } from '../domain/roster.js';
import type { StructuredPair } from '../domain/structured-pair.js';

const MOVE_LEVELS = [1, 2, 3, 4, 5, 5, 5, 5, 5, 5] as const;

interface GvgPair {
  pairId: string;
  syncLevel: number;
  isEx: boolean;
  rawValue?: string;
}

function indexPairs(catalog: StructuredPair[]): Map<string, StructuredPair[]> {
  const result = new Map<string, StructuredPair[]>();
  for (const pair of catalog) result.set(pair.trackerPairId, [...result.get(pair.trackerPairId) ?? [], pair]);
  return result;
}

function buildOwned(pair: StructuredPair, moveLevel: number, isEx: boolean, rawValue: string | null): OwnedPairBuild {
  const bounded = Math.max(1, Math.min(5, Math.trunc(moveLevel))) as OwnedPairBuild['moveLevel'];
  return {
    pair,
    trackerPairId: pair.trackerPairId,
    moveLevel: bounded,
    isEx,
    rawValue,
    availableGridCellIds: pair.grid.filter((node) => node.requiredMoveLevel <= bounded).map((node) => node.cellId),
  };
}

function resolve(entries: GvgPair[], catalog: StructuredPair[], source: OwnedRoster['source'], owner: string | null): OwnedRoster {
  const index = indexPairs(catalog);
  const pairs: OwnedPairBuild[] = [];
  const unmatchedPairIds: string[] = [];
  const ambiguousPairIds: string[] = [];
  for (const entry of entries) {
    const candidates = index.get(entry.pairId) ?? [];
    if (candidates.length === 0) { unmatchedPairIds.push(entry.pairId); continue; }
    if (candidates.length > 1) ambiguousPairIds.push(entry.pairId);
    pairs.push(buildOwned(candidates[0]!, entry.syncLevel, entry.isEx, entry.rawValue ?? null));
  }
  return { source, owner, pairs, unmatchedPairIds, ambiguousPairIds };
}

export function importSyncPairsTrackerRoster(payload: Record<string, string>, catalog: StructuredPair[]): OwnedRoster {
  const entries = Object.entries(payload).map(([pairId, rawValue]) => {
    const fields = rawValue.split('|');
    const storedIndex = Number.parseInt(fields[0] ?? '0', 10);
    return {
      pairId,
      syncLevel: MOVE_LEVELS[Number.isNaN(storedIndex) ? 0 : storedIndex] ?? 1,
      isEx: Number.parseInt(fields[1] ?? '0', 10) > 0,
      rawValue,
    };
  });
  return resolve(entries, catalog, 'sync-pairs-tracker', null);
}

export function importGvgSnapshotMember(member: { displayName?: string; pairs: GvgPair[] }, catalog: StructuredPair[]): OwnedRoster {
  return resolve(member.pairs, catalog, 'gvg-snapshot', member.displayName ?? null);
}
