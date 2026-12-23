import type { StructuredPair } from '../domain/structured-pair.js';

type StatBlock = StructuredPair['stats']['maxLevel'];
type Progression = StructuredPair['stats']['rawProgression'];
/** One in-battle form of a pair: its passives and, when they differ from the pair's, its stats. */
export interface PairForm {
  name: string;
  /** alternate: same-species in-battle forms (Aegislash Blade Forme, Eiscue Noice Face); other: an evolution stage. */
  kind: 'mega' | 'primal' | 'tera' | 'sync-variant' | 'alternate' | 'other';
  passiveSkillIds: number[];
  /** Max-level (5★, level 200) stats; `rawProgression` when the game data has the form's own level curve. */
  stats?: { maxLevel: StatBlock; rawProgression?: Progression };
}
export interface PairFormsFile {
  schemaVersion: 1;
  pairs: Record<string, { baseForm: string; forms: PairForm[]; baseStats?: PairForm['stats'] }>;
}

/** Put forms on the structured pairs; an evolution pair's stats become its final evolution's. */
export function withPairForms(pairs: StructuredPair[], file: PairFormsFile): StructuredPair[] {
  return pairs.map((input) => {
    // Forms are rebuilt from scratch on every import.
    const { forms: _forms, baseForm: _base, ...pair } = input;
    const entry = file.pairs[pair.id];
    if (!entry) return pair;
    const stats = entry.baseStats ? { ...pair.stats, maxLevel: entry.baseStats.maxLevel, rawProgression: entry.baseStats.rawProgression! } : pair.stats;
    return { ...pair, stats, forms: entry.forms, baseForm: entry.baseForm };
  });
}
