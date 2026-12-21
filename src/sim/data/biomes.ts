/** Shared biome vocabulary. IDs are stored in typed arrays; colours are linear-ish sRGB values. */

export const BIOME = {
  OCEAN: 0,
  SHELF: 1,
  SEA_ICE: 2,
  ICE_CAP: 3,
  TUNDRA: 4,
  TAIGA: 5,
  TEMPERATE_FOREST: 6,
  GRASSLAND: 7,
  STEPPE: 8,
  MEDITERRANEAN: 9,
  DESERT: 10,
  SAVANNA: 11,
  RAINFOREST: 12,
  ALPINE: 13,
  WETLAND: 14,
  LAKE: 15,
} as const;

export type BiomeId = (typeof BIOME)[keyof typeof BIOME];
export const BIOME_COUNT = 16;

export interface BiomeDef {
  id: BiomeId;
  name: string;
  short: string;
  /** sRGB 0..255 for the tile map. */
  color: [number, number, number];
  water: boolean;
  marine: boolean;
}

export const BIOMES: BiomeDef[] = [
  { id: 0, name: 'Open ocean', short: 'Ocean', color: [17, 55, 69], water: true, marine: true },
  { id: 1, name: 'Coastal shelf', short: 'Shelf', color: [28, 84, 98], water: true, marine: true },
  { id: 2, name: 'Pack ice', short: 'Sea ice', color: [174, 203, 208], water: true, marine: true },
  { id: 3, name: 'Ice cap', short: 'Ice cap', color: [233, 240, 238], water: false, marine: false },
  { id: 4, name: 'Tundra', short: 'Tundra', color: [148, 160, 136], water: false, marine: false },
  { id: 5, name: 'Boreal taiga', short: 'Taiga', color: [52, 94, 81], water: false, marine: false },
  { id: 6, name: 'Temperate forest', short: 'Forest', color: [82, 126, 77], water: false, marine: false },
  { id: 7, name: 'Grassland', short: 'Grassland', color: [160, 167, 91], water: false, marine: false },
  { id: 8, name: 'Dry steppe', short: 'Steppe', color: [184, 160, 101], water: false, marine: false },
  { id: 9, name: 'Mediterranean woodland', short: 'Woodland', color: [166, 151, 84], water: false, marine: false },
  { id: 10, name: 'Desert', short: 'Desert', color: [214, 181, 126], water: false, marine: false },
  { id: 11, name: 'Savanna', short: 'Savanna', color: [192, 162, 88], water: false, marine: false },
  { id: 12, name: 'Tropical rainforest', short: 'Rainforest', color: [34, 111, 76], water: false, marine: false },
  { id: 13, name: 'Alpine highlands', short: 'Alpine', color: [143, 143, 137], water: false, marine: false },
  { id: 14, name: 'Wetland', short: 'Wetland', color: [79, 140, 126], water: false, marine: false },
  { id: 15, name: 'Lake', short: 'Lake', color: [46, 122, 142], water: true, marine: false },
];

export function biomeName(id: number, short = false): string {
  const b = BIOMES[id] ?? BIOMES[0];
  return short ? b.short : b.name;
}

export function isWaterBiome(id: number): boolean {
  return BIOMES[id]?.water ?? true;
}

/** Biomes that count as land for settlement and ecology. Lakes stay water. */
export function isLandBiome(id: number): boolean {
  return !isWaterBiome(id);
}

export const LAND_BIOMES: BiomeId[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

/** Handy weights for realm/conflict flavour text. */
export const BIOME_FLAVOUR: Record<number, string> = {
  3: 'ice', 4: 'tundra', 5: 'taiga', 6: 'woodland', 7: 'grass country', 8: 'steppe',
  9: 'olive hills', 10: 'desert', 11: 'savanna', 12: 'rainforest', 13: 'highlands', 14: 'marshes',
};
