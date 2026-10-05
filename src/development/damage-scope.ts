import type { MechanicFamily, PassiveRecord } from './mechanics-queue.js';

export interface DamageScopeExclusion { passiveId: number; name: string; reason: string }

/** User-authorized omission; never changes the real catalog's supported status. */
export function damageScopeExclusion(record: PassiveRecord): DamageScopeExclusion | undefined {
  if (record.id !== 17070801 || record.childIds.length
    || record.description.trim() !== 'Applies the Gradual Healing effect to all allied sync pairs when the user uses a move that has the heals effect tag.') return undefined;
  return { passiveId: record.id, name: record.name,
    reason: 'User intentionally excludes this healing-only effect from damage calculations. Healing is not simulated or claimed supported.' };
}

export function applyDamageScope(family: MechanicFamily): MechanicFamily {
  const exclusions = family.passives.flatMap((record) => {
    const exclusion = damageScopeExclusion(record);
    return exclusion ? [exclusion] : [];
  });
  const members = family.memberFamilies?.map(applyDamageScope).filter((member) => member.passives.length);
  return { ...family,
    passives: family.passives.filter((record) => !damageScopeExclusion(record)),
    ...(members ? { memberFamilies: members } : {}),
    ...(exclusions.length || family.excludedPassives?.length ? {
      excludedPassives: [...new Map([...(family.excludedPassives ?? []), ...exclusions]
        .map((exclusion) => [exclusion.passiveId, exclusion])).values()],
    } : {}),
  };
}

export const damageScopeInstructions = `The user explicitly authorizes excluding healing-only
passive 17070801, "Heals" Move: Team Gradual Healing, from damage calculations.
Record it as intentionally excluded, not implemented or supported. Do not create a
no-op mechanic, empty supported decode, or fake healing implementation. Its exclusion
does not block the other families. Preserve damage/stat/resource clauses in mixed
skills; this authorization does not omit HP-dependent damage or other non-healing
effects. The controller filters only this verified healing-only record. Existing
prohibitions on fake support still apply to every in-scope effect.`;
