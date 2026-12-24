import type { StructuredMove, StructuredPair } from '../domain/structured-pair.js';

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
/** A move, sync move or Tera move that only some in-battle forms have, and the one whose place it takes. */
export interface InBattleMoveRef { moveId: number; replaces: number | null; forms: string[] }
export interface PairFormsFile {
  schemaVersion: 1;
  pairs: Record<string, { baseForm: string; forms: PairForm[]; baseStats?: PairForm['stats'] }>;
  moves?: Record<string, InBattleMoveRef[]>;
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

/** Put the moves pairs get during battle on them. "Replaces this move with …" depends on using that move, not on the form. */
export function withInBattleMoves(pairs: StructuredPair[], file: PairFormsFile, moveById: (id: number) => StructuredMove | null): StructuredPair[] {
  return pairs.map((input) => {
    const { inBattleMoves: _old, ...pair } = input;
    const moves = (file.moves?.[pair.id] ?? []).map(({ moveId, replaces, forms }) => {
      const move = moveById(moveId);
      if (!move) throw new Error(`${pair.displayName}: no move ${moveId}.`);
      const original = pair.moves.find((candidate) => candidate.id === replaces);
      return { move, replaces, forms: /Replaces this move with/i.test(original?.description ?? '') ? null : forms };
    });
    return moves.length ? { ...pair, inBattleMoves: moves } : pair;
  });
}
