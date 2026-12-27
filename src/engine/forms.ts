// In-battle forms (Mega, Primal, Tera, Greninja/Cinderace sync-move variants, Aegislash-style alternates): each form has
// its own passives and, sometimes, stats. Data: data/normalized/pair-forms.json, merged onto structured pairs.
import type { PlannerAction, PlannerBattleState } from '../domain/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { Stats } from '../domain/pair.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';

type FormMechanics = Extract<TypedMechanic, { kind: 'form-mechanics' }>;
const entryOf = (list: readonly TypedMechanic[] | undefined) => list?.find((m): m is FormMechanics => m.kind === 'form-mechanics');

/**
 * A form's stats are whole-number percentages of the base form's (e.g. Mega Garchomp's 561 Attack is 110% of 510). The
 * percentage is recovered from the level-200 stats; a stat that is not such a percentage is refused rather than guessed.
 */
function formScaleOf(pair: StructuredPair, form: string, formStats: Stats): Stats {
  const scale = {} as Stats;
  for (const stat of Object.keys(formStats) as Array<keyof Stats>) {
    const base = pair.stats.maxLevel[stat];
    const percent = base > 0 ? Math.ceil((formStats[stat] * 100) / base) : 100;
    if (base > 0 && Math.floor((base * percent) / 100) !== formStats[stat])
      throw new Error(`${pair.displayName}'s ${form} ${stat} (${formStats[stat]}) is not a whole percentage of its base ${base}.`);
    scale[stat] = percent;
  }
  return scale;
}

/** The pair as it is in `form`: that form's passives and stats (the base form is the pair itself). */
export function pairInForm(pair: StructuredPair, form: string | undefined): StructuredPair {
  if (!form || form === pair.baseForm || !pair.forms) return pair;
  const data = pair.forms.find((f) => f.name === form);
  if (!data) throw new Error(`${pair.displayName} has no form "${form}".`);
  const stats = data.stats
    ? { ...pair.stats, maxLevel: data.stats.maxLevel, formScale: formScaleOf(pair, data.name, data.stats.maxLevel) }
    : pair.stats;
  return { ...pair, passiveSkillIds: data.passiveSkillIds, stats, currentForm: data.name };
}

/** Each pair's mechanics for its current form (the union carries every form's mechanics in a form-mechanics entry). */
export function activeMechanics(state: PlannerBattleState, union: ReadonlyMap<string, readonly TypedMechanic[]>): ReadonlyMap<string, readonly TypedMechanic[]> {
  if (![...union.values()].some((list) => entryOf(list))) return union;
  return new Map([...union].map(([pairId, list]) => {
    const entry = entryOf(list);
    const form = state.pairStates[pairId]?.form;
    if (!entry || !form || form === entry.baseForm) return [pairId, list];
    const data = entry.forms.find((f) => f.name === form);
    if (!data) throw new Error(`Pair ${pairId} has no form "${form}".`);
    return [pairId, [...data.mechanics, entry]];
  }));
}

export function formKindOf(union: ReadonlyMap<string, readonly TypedMechanic[]>, pairId: string, form: string): string | undefined {
  const entry = entryOf(union.get(pairId));
  return form === entry?.baseForm ? 'base' : entry?.forms.find((f) => f.name === form)?.kind;
}

/** The form a pair takes when it Sync Terastallizes into a type: the one named after the type, or its only Tera form (Ogerpon Teal Mask). */
export function teraFormOf<T extends { name: string; kind?: string }>(forms: readonly T[], type: string): T | undefined {
  const teras = forms.filter((form) => form.kind === 'tera');
  return teras.find((form) => form.name.includes(`Tera Type: ${type}`) || form.name.endsWith(` ${type} Form`)) ?? (teras.length === 1 ? teras[0] : undefined);
}

/** The pair's Mega form, if it has one (Mega Evolution happens on its first sync move; user-confirmed). */
export function megaFormOf(union: ReadonlyMap<string, readonly TypedMechanic[]>, pairId: string): string | undefined {
  return entryOf(union.get(pairId))?.forms.find((f) => f.kind === 'mega')?.name;
}

/**
 * "Replaces some of the user's passive skills and sync move … just before using its Water-type moves" (spec modifier
 * swap-form-before-move-type): the sync-move variant form "<…> Sync Move: Water" the actor switches to before this action.
 */
export function formBeforeAction(state: PlannerBattleState, action: PlannerAction,
  union: ReadonlyMap<string, readonly TypedMechanic[]>): string | undefined {
  if (action.typeId === undefined || (action.kind !== 'move' && action.kind !== 'sync')) return undefined;
  const typeName = POKEMON_TYPES.find(([id]) => id === action.typeId)?.[1];
  const active = activeMechanics(state, union).get(action.actorPairId) ?? [];
  const swaps = active.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'swap-form-before-move-type'
    && m.rule.modifier.type === typeName);
  if (!swaps) return undefined;
  const entry = entryOf(union.get(action.actorPairId));
  const target = entry?.forms.find((f) => f.kind === 'sync-variant' && f.name.endsWith(`: ${typeName}`))?.name
    ?? (entry?.baseForm.endsWith(`: ${typeName}`) ? entry.baseForm : undefined);
  if (!target) throw new Error(`Pair ${action.actorPairId} swaps form before ${typeName}-type moves but has no "${typeName}" form.`);
  return target === (state.pairStates[action.actorPairId]?.form ?? entry!.baseForm) ? undefined : target;
}
