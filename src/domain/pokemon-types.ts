export const POKEMON_TYPES = [
  [1, 'Normal'], [2, 'Fire'], [3, 'Water'], [4, 'Electric'], [5, 'Grass'], [6, 'Ice'],
  [7, 'Fighting'], [8, 'Poison'], [9, 'Ground'], [10, 'Flying'], [11, 'Psychic'], [12, 'Bug'],
  [13, 'Rock'], [14, 'Ghost'], [15, 'Dragon'], [16, 'Dark'], [17, 'Steel'], [18, 'Fairy'],
] as const;

/**
 * Stellar is a Tera type only (Terapagos): a Stellar-Terastallized pair's moves are Stellar and Normal at once. It has its
 * own rebuff slot (this id) but is never anyone's weakness, so it is not in POKEMON_TYPES.
 */
export const STELLAR_TYPE_ID = 19;

export const pokemonTypeName = (typeId: number): string => typeId === STELLAR_TYPE_ID ? 'Stellar'
  : POKEMON_TYPES.find(([id]) => id === typeId)?.[1] ?? `Unknown (${typeId})`;
