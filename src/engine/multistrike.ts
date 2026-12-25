import type { PlannerAction } from '../domain/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { StructuredMove } from '../domain/structured-pair.js';

const HIT_WORDS: Record<string, number> = { once: 1, twice: 2, two: 2, three: 3, four: 4, five: 5 };

/**
 * Multistrike (effect tag Continues, bit 10 when combined): hits per use from "Attacks … in a row". Each hit is a full
 * damage calculation (user-confirmed). `escalating`: hit n has n× power (Triple Axel: "The second attack is twice as
 * powerful as the first attack, and the third attack is three times as powerful"). Unrecognized text: undefined, so the
 * move counts as one hit (tests check every tagged move in the data decodes).
 */
export function multistrikeOf(move: Pick<StructuredMove, 'tags' | 'description'>): { min: number; max: number; escalating?: true } | undefined {
  const tags = String(move.tags);
  if (tags !== 'Continues' && !(Number(tags) & 1024)) return undefined;
  const text = move.description ?? '';
  const escalating = /second attack is twice as powerful as the first attack, and the third attack is three times as powerful/i.test(text)
    ? { escalating: true as const } : {};
  const range = text.match(/Attacks (?:the target )?(two|three) to (three|four|five) times in a row/i);
  if (range) return { min: HIT_WORDS[range[1]!.toLowerCase()]!, max: HIT_WORDS[range[2]!.toLowerCase()]!, ...escalating };
  const upTo = text.match(/Attacks (?:the target )?up to (two|three|four|five) times in a row/i);
  if (upTo) return { min: 1, max: HIT_WORDS[upTo[1]!.toLowerCase()]!, ...escalating };
  const fixed = text.match(/Attacks (?:the target )?(twice|three times|four times|five times) in a row/i);
  if (fixed) { const n = HIT_WORDS[fixed[1]!.split(' ')[0]!.toLowerCase()]!; return { min: n, max: n, ...escalating }; }
  return undefined;
}

/** The action with its least number of hits raised by the pair's passives (No Quarter: always the most; Guaranteed Triple: three or more). */
export function withMinimumHits(action: PlannerAction, mechanics: readonly TypedMechanic[]): PlannerAction {
  if (!action.multistrike) return action;
  const { min, max } = action.multistrike;
  const raised = mechanics.reduce((least, m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'multistrike-minimum'
    ? Math.max(least, m.rule.modifier.hits === 'maximum' ? max : Math.min(max, m.rule.modifier.hits)) : least, min);
  return raised === min ? action : { ...action, multistrike: { ...action.multistrike, min: raised, raised: true } };
}

/** Hits of one use: the user's pick (`hits:<actionId>:<n>` outcome) or, unpicked, the certain minimum. */
export function pickedHits(action: { id: string; multistrike?: { min: number; max: number }; selectedOutcomeIds?: string[] }): number {
  if (!action.multistrike) return 1;
  const prefix = `hits:${action.id}:`;
  const picked = action.selectedOutcomeIds?.find((id) => id.startsWith(prefix));
  const n = picked ? Number(picked.slice(prefix.length)) : action.multistrike.min;
  if (!Number.isInteger(n) || n < action.multistrike.min || n > action.multistrike.max) throw new Error(`Invalid hit count ${n} for ${action.id}.`);
  return n;
}
