// GVGPlanner's challenge export (`npm.cmd run agent -- challenge-export [--remote]` in GVGPlanner).
// The contract is owned by GVGPlanner's shared/challenge-export.mjs; keep these types in step with it.
export const GVG_CHALLENGE_SCHEMA = 'gvgplanner.challenge.v1';

export interface GvgTicketRow { tickets: number | null; seconds: number | null; syncBuff: number | null }
export interface GvgPairRef { pairId: string; label: string }
export interface GvgUnit {
  /** `center` is one enemy; `sides` describes each of the two side enemies (separate HP bars). */
  position: 'center' | 'sides';
  hp: number | null; attack: number | null; defense: number | null;
  specialAttack: number | null; specialDefense: number | null; speed: number | null;
  weakness: string | null; focus: string | null; passives: string[]; adjustments: string[]; damageReduction: string | null;
}
export interface GvgBattle {
  circuit: number; slot: number; tierLabel: string | null; points: number | null; battleName: string | null;
  /** Short rule text, e.g. "Zero special damage; Normal or supereffective only"; null while drafted. */
  rule: string | null; ruleDescriptions: string[]; units: GvgUnit[];
}
export interface GvgChallengeExport {
  schema: typeof GVG_CHALLENGE_SCHEMA;
  exportedAt: string;
  source: 'hosted' | 'local';
  challenge: { id: string; name: string; draft: boolean };
  tickets: GvgTicketRow[];
  leaders: Array<{
    slot: number; name: string; bossType: string | null; weaknessType: string | null; effects: string[];
    importantPairs: Array<GvgPairRef & { damageCategory: string | null }>; rebuffPairs: GvgPairRef[];
  }>;
  /** Raw setup categories: physical_breaks, special_breaks, debuffs_chip, off_type, cheer. */
  setupPairs: Array<GvgPairRef & { category: string }>;
  battles: GvgBattle[];
}

export function parseGvgChallengeExport(value: unknown): GvgChallengeExport {
  const doc = value as Partial<GvgChallengeExport> | null;
  if (!doc || typeof doc !== 'object') throw new Error('GVG challenge export is not a JSON object.');
  if (doc.schema !== GVG_CHALLENGE_SCHEMA)
    throw new Error(`Unsupported GVG challenge export schema ${JSON.stringify(doc.schema)}; expected ${GVG_CHALLENGE_SCHEMA}. Update BattlePlanner or re-export.`);
  if (!doc.challenge?.id || !Array.isArray(doc.leaders) || !Array.isArray(doc.setupPairs) || !Array.isArray(doc.battles))
    throw new Error('GVG challenge export is missing challenge, leaders, setupPairs or battles.');
  return doc as GvgChallengeExport;
}

export function gvgBattle(doc: GvgChallengeExport, circuit: number, slot: number): GvgBattle | undefined {
  return doc.battles.find((b) => b.circuit === circuit && b.slot === slot);
}
