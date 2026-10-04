import type { StructuredPair } from './structured-pair.js';

export interface OwnedPairBuild {
  pair: StructuredPair;
  trackerPairId: string;
  moveLevel: 1 | 2 | 3 | 4 | 5;
  isEx: boolean;
  rawValue: string | null;
  availableGridCellIds: number[];
}

export interface OwnedRoster {
  source: 'sync-pairs-tracker' | 'gvg-snapshot';
  owner: string | null;
  pairs: OwnedPairBuild[];
  unmatchedPairIds: string[];
  ambiguousPairIds: string[];
}
