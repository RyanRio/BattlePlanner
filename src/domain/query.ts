export type TeamPoolPolicy = 'all-pairs' | 'owned-roster';
export type BuildPolicy = 'theoretical-max' | 'owned-builds' | 'custom-focal';
export const TEAM_SKILL_LEVEL = 4 as const;
export type DamageHorizon =
  | { kind: 'snapshot' }
  | { kind: 'first-sync' }
  | { kind: 'sync-number'; number: number }
  | { kind: 'allied-actions'; count: number };
export type DamageObjective = 'maximum-hit' | 'expected-total' | 'minimum-total';

export interface DamageSearchOptions {
  focalTrainerId: string;
  teamPool: TeamPoolPolicy;
  buildPolicy: BuildPolicy;
  focalMoveLevelOverride?: 1 | 2 | 3 | 4 | 5;
  owner?: string;
  horizon?: DamageHorizon;
  objective?: DamageObjective;
}

export interface ResolvedBuildAssumptions {
  focalMoveLevel: 1 | 2 | 3 | 4 | 5;
  teammateBuildsUseRoster: boolean;
  teamRestrictedToOwnedPairs: boolean;
  teamSkillLevel: typeof TEAM_SKILL_LEVEL;
  summary: string;
}
