import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { MechanicsLookup } from './scenario.js';
import { resolvePassiveMechanics } from './resolve-passives.js';

interface MechanicsCatalog {
  passives: Array<{ id: number; childIds: number[]; mechanics: TypedMechanic[] }>;
  gridAbilities: Array<{ abilityId: string; mechanic: TypedMechanic }>;
}

export async function loadMechanicsCatalog(filename: string): Promise<MechanicsLookup> {
  const catalog = JSON.parse(await readFile(filename, 'utf8')) as MechanicsCatalog;
  return {
    passives: resolvePassiveMechanics(catalog.passives),
    gridAbilities: new Map(catalog.gridAbilities.map((ability) => [ability.abilityId, ability.mechanic])),
  };
}
