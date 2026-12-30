/** Setting a weather, terrain or zone that is already up only extends it (user-confirmed), by this much. */
export const SET_AGAIN_SECONDS = 30;

// Terrain identities currently supported by replay damage evaluation.
export const TERRAIN_TYPE_IDS: Readonly<Record<string, number>> = {
  'Electric Terrain': 4,
  'Grassy Terrain': 5,
  'Psychic Terrain': 11,
};

/** Type id of a terrain a condition names: decoded passives say "Grassy Terrain", mechanic specs say its type, "Grass". */
export const namedTerrainTypeId = (name: string): number | undefined => TERRAIN_TYPE_IDS[name]
  ?? { Electric: 4, Grass: 5, Psychic: 11 }[name];
