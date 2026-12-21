/**
 * Stage 3 — Ecology: flora, fauna and the resources they make possible.
 *
 * Every cell receives a set of potentials (0..1-ish) derived from its biome, climate
 * and terrain. Civilization never reads biomes directly for food or timber: it reads
 * these potentials, so ecology sliders genuinely change where people can live.
 */
import { BIOME, BIOME_COUNT, biomeName, isWaterBiome } from '../../data/biomes';
import { FAUNA_NOTES, FAUNA_ROLES, FLORA_NOTES, FLORA_ROLES, NameGenerator } from '../../core/naming';
import { clamp, clamp01 } from '../shared/math';
import type { Topology } from '../../core/topology';
import type { ClimateResult } from '../climate';

export interface EcologyParams {
  floraVigor: number;
  domestication: number;
  megafauna: number;
  hazards: number;
}

export interface SpeciesInfo {
  id: string;
  kind: 'flora' | 'fauna';
  name: string;
  biome: number;
  biomeName: string;
  role: string;
  note: string;
}

export interface EcologyStats {
  forestCover: number;
  arableShare: number;
  wildShare: number;
  pastureShare: number;
  speciesCount: number;
  meanHazard: number;
}

export interface EcologyResult {
  forest: Float32Array;
  pasture: Float32Array;
  crop: Float32Array;
  timber: Float32Array;
  game: Float32Array;
  herbs: Float32Array;
  draught: Float32Array;
  hazard: Float32Array;
  /** Render-friendly aggregates. */
  flora: Float32Array;
  fauna: Float32Array;
  wealth: Float32Array;
  peril: Float32Array;
  species: SpeciesInfo[];
  stats: EcologyStats;
}

// [forest, pasture, crop, timber, game, herbs, base hazard] before multipliers.
const BASE_POTENTIAL: Record<number, [number, number, number, number, number, number, number]> = {
  [BIOME.ICE_CAP]:       [0.00, 0.03, 0.01, 0.00, 0.07, 0.04, 0.30],
  [BIOME.TUNDRA]:        [0.04, 0.28, 0.03, 0.03, 0.40, 0.28, 0.42],
  [BIOME.TAIGA]:         [0.78, 0.18, 0.13, 0.82, 0.58, 0.40, 0.50],
  [BIOME.TEMPERATE_FOREST]: [0.80, 0.42, 0.54, 0.86, 0.64, 0.72, 0.48],
  [BIOME.GRASSLAND]:     [0.06, 0.86, 0.78, 0.08, 0.54, 0.46, 0.30],
  [BIOME.STEPPE]:        [0.02, 0.56, 0.36, 0.03, 0.42, 0.34, 0.32],
  [BIOME.MEDITERRANEAN]: [0.36, 0.55, 0.64, 0.45, 0.50, 0.94, 0.32],
  [BIOME.DESERT]:        [0.00, 0.10, 0.05, 0.00, 0.13, 0.16, 0.34],
  [BIOME.SAVANNA]:       [0.20, 0.80, 0.46, 0.26, 0.92, 0.52, 0.62],
  [BIOME.RAINFOREST]:    [0.95, 0.33, 0.50, 0.96, 0.82, 0.95, 0.72],
  [BIOME.ALPINE]:        [0.04, 0.25, 0.02, 0.03, 0.28, 0.46, 0.55],
  [BIOME.WETLAND]:       [0.16, 0.68, 0.58, 0.14, 0.78, 0.82, 0.50],
};

const LAND_BIOME_ORDER = [
  BIOME.TEMPERATE_FOREST, BIOME.GRASSLAND, BIOME.STEPPE, BIOME.SAVANNA, BIOME.RAINFOREST,
  BIOME.MEDITERRANEAN, BIOME.TAIGA, BIOME.WETLAND, BIOME.DESERT, BIOME.TUNDRA, BIOME.ALPINE, BIOME.ICE_CAP,
];

export function runEcology(
  topology: Topology,
  climate: ClimateResult,
  params: EcologyParams,
  nameSeed: number,
): EcologyResult {
  const n = topology.count;
  const { biome, river, lake, rugged, precipitation } = climate;
  const neighbors = topology.neighbors, degree = topology.degree;

  const forest = new Float32Array(n);
  const pasture = new Float32Array(n);
  const crop = new Float32Array(n);
  const timber = new Float32Array(n);
  const game = new Float32Array(n);
  const herbs = new Float32Array(n);
  const draught = new Float32Array(n);
  const hazard = new Float32Array(n);
  const flora = new Float32Array(n);
  const fauna = new Float32Array(n);
  const wealth = new Float32Array(n);
  const peril = new Float32Array(n);

  const { floraVigor, domestication, megafauna, hazards } = params;

  for (let i = 0; i < n; i++) {
    const b = biome[i];
    const water = isWaterBiome(b);
    if (water) {
      // A touch of marine productivity on shelves for context; land potentials stay zero.
      if (b === BIOME.SHELF) {
        game[i] = 0.35;
        fauna[i] = 0.3;
        wealth[i] = 0.28;
      }
      continue;
    }
    const base = BASE_POTENTIAL[b] ?? BASE_POTENTIAL[BIOME.STEPPE];

    let nearFresh = river[i] === 1 || lake[i] === 1;
    if (!nearFresh) {
      for (let k = 0; k < degree[i]; k++) {
        const j = neighbors[i * 6 + k];
        if (river[j] || lake[j]) { nearFresh = true; break; }
      }
    }
    const moist = clamp01((precipitation[i] - 300) / 900);
    const flood = nearFresh && rugged[i] < 0.42 && climate.elevRel[i] < 1.1 ? 1 - rugged[i] * 0.8 : 0;

    const f = clamp01(base[0] * floraVigor * (0.92 + 0.08 * moist));
    const p = clamp01(base[1] * (0.8 + 0.2 * floraVigor) * (0.7 + 0.3 * domestication));
    const c = clamp01(base[2] * (1 + 0.72 * flood) * domestication * (0.88 + 0.12 * floraVigor));
    const t = clamp01(f * 0.96 + base[3] * 0.04 * floraVigor);
    const g = clamp(0.88 * base[4] * (0.76 + 0.24 * floraVigor) * (0.92 + 0.16 * megafauna), 0, 1.35);
    const h = clamp01(base[5] * (0.7 + 0.3 * floraVigor));
    const d = clamp01((0.2 + 0.62 * p + 0.2 * base[1]) * (0.55 + 0.45 * domestication));
    const wild = clamp((0.45 * base[6] + 0.34 * rugged[i] + 0.25 * f) * (0.72 + 0.28 * floraVigor) * (0.72 + 0.28 * megafauna) * hazards, 0, 1.7);

    forest[i] = f; pasture[i] = p; crop[i] = c; timber[i] = t; game[i] = g; herbs[i] = h; draught[i] = d; hazard[i] = wild;
    flora[i] = clamp01(0.62 * f + 0.23 * p + 0.15 * h);
    fauna[i] = clamp01(0.66 * g + 0.24 * d + 0.1);
    peril[i] = clamp01(wild / 1.2);
    wealth[i] = clamp01(0.35 * c + 0.24 * t + 0.21 * g + 0.14 * p + 0.06 * h);
  }

  // --- Keystone species catalogue: one flora and one fauna per major land biome -------
  const biomeCells = new Int32Array(BIOME_COUNT);
  const biomeArea = new Float64Array(BIOME_COUNT);
  let landArea = 0, forestSum = 0, arableSum = 0, wildSum = 0, pastureSum = 0, hazardSum = 0;
  for (let i = 0; i < n; i++) {
    const b = biome[i];
    biomeCells[b]++;
    biomeArea[b] += topology.areasSr[i];
    if (isWaterBiome(b)) continue;
    const a = topology.areasSr[i];
    landArea += a;
    forestSum += forest[i] * a;
    arableSum += (crop[i] >= 0.46 ? 1 : 0) * a;
    wildSum += (hazard[i] >= 0.42 ? 1 : 0) * a;
    pastureSum += (pasture[i] >= 0.5 ? 1 : 0) * a;
    hazardSum += hazard[i] * a;
  }
  const rankedBiomes = LAND_BIOME_ORDER
    .filter((b) => biomeCells[b] > 0)
    .sort((a, b) => biomeArea[b] - biomeArea[a] || a - b);
  // Four land biomes × two species gives an eight-entry field guide that fits the panel.
  const chosenBiomes = rankedBiomes.slice(0, Math.min(4, rankedBiomes.length));

  const names = new NameGenerator(nameSeed);
  const species: SpeciesInfo[] = [];
  chosenBiomes.forEach((b, index) => {
    const fRoles = FLORA_ROLES[b] ?? ['Herb & dye'];
    const aRoles = FAUNA_ROLES[b] ?? ['Game'];
    const fRole = fRoles[(index + 0) % fRoles.length];
    const aRole = aRoles[(index + 1) % aRoles.length];
    const fName = names.species('flora', fRole);
    const aName = names.species('fauna', aRole);
    species.push({
      id: `flora-${b}`, kind: 'flora', name: fName, biome: b, biomeName: biomeName(b, true), role: fRole,
      note: FLORA_NOTES[fRole] ?? 'A characteristic plant of this country.',
    });
    species.push({
      id: `fauna-${b}`, kind: 'fauna', name: aName, biome: b, biomeName: biomeName(b, true), role: aRole,
      note: FAUNA_NOTES[aRole] ?? 'A characteristic animal of this country.',
    });
  });

  return {
    forest, pasture, crop, timber, game, herbs, draught, hazard, flora, fauna, wealth, peril, species,
    stats: {
      forestCover: forestSum / Math.max(landArea, 1e-9),
      arableShare: arableSum / Math.max(landArea, 1e-9),
      wildShare: wildSum / Math.max(landArea, 1e-9),
      pastureShare: pastureSum / Math.max(landArea, 1e-9),
      speciesCount: species.length,
      meanHazard: hazardSum / Math.max(landArea, 1e-9),
    },
  };
}
