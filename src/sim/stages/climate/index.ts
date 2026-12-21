/**
 * Stage 2 — Climate, biomes and hydrology.
 *
 * Takes only raw tectonic elevation and turns it into weather:
 *   latitude + axial tilt + greenhouse → temperature (with a lapse rate)
 *   three-cell prevailing winds + ocean evaporation + orographic lift → rainfall
 *   rainfall + elevation → biomes, downhill flow routing, rivers and lakes
 *
 * The moisture model is an iterated upwind advection scheme on the hex graph, not a
 * general circulation model. It is deliberately simple and deterministic so every
 * slider has an obvious, debuggable effect.
 */
import { BIOME, BIOME_COUNT, isWaterBiome } from '../../data/biomes';
import { clamp01, smoothstep } from '../shared/math';
import type { Topology } from '../../core/topology';

export interface ClimateParams {
  greenhouseC: number;
  axialTiltDeg: number;
  oceanMoisture: number;
  orographic: number;
  seaLevelKm: number;
}

export interface BiomeShare {
  biome: number;
  share: number;
  cells: number;
}

export interface ClimateStats {
  landFraction: number;
  meanTempC: number;
  maxTempC: number;
  minTempC: number;
  meanPrecipMm: number;
  maxPrecipMm: number;
  riverCells: number;
  riverMouths: number;
  lakeCells: number;
  biomeShares: BiomeShare[];
}

export interface ClimateResult {
  elevRel: Float32Array;
  temperature: Float32Array;
  precipitation: Float32Array;
  biome: Uint8Array;
  lake: Uint8Array;
  river: Uint8Array;
  flowTo: Int32Array;
  flowAreaKm2: Float32Array;
  rugged: Float32Array;
  stats: ClimateStats;
}

const RAIN_SCALE = 11000;
// Sea-level equator temperature and lapse rate. Tuned for the compact world's upland
// continents so the default world keeps a lush mix of forest, grassland and hill country
// while high ranges still reach alpine/snow biomes.
const EQUATOR_TEMP_C = 32;
const LAPSE_C_PER_KM = 5.6;

/** Prevailing surface wind at a latitude (deg). Returns eastward and northward components. */
function windBelt(latDeg: number): [number, number] {
  const a = Math.abs(latDeg);
  const sign = latDeg >= 0 ? 1 : -1;
  if (a < 24) return [-1, -0.2 * sign];
  if (a < 36) {
    const t = smoothstep(24, 36, a);
    return [-1 + 2 * t, (-0.2 + 0.34 * t) * sign];
  }
  if (a < 54) return [1, 0.14 * sign];
  if (a < 66) {
    const t = smoothstep(54, 66, a);
    return [1 - 1.7 * t, (0.14 - 0.3 * t) * sign];
  }
  return [-0.7, -0.16 * sign];
}

function capacity(tempC: number): number {
  return Math.max(0.08, Math.min(3.6, 0.85 * Math.exp(0.065 * (tempC - 12))));
}

export function classifyLandBiome(tempC: number, precipMm: number, elevRelKm: number, absLatDeg: number): number {
  if (tempC < -7.5) return BIOME.ICE_CAP;
  if (elevRelKm > 2.7 || (tempC < -0.5 && elevRelKm > 1.5)) return BIOME.ALPINE;
  if (tempC < 1.2) return BIOME.TUNDRA;
  if (tempC < 7.5) return precipMm >= 235 ? BIOME.TAIGA : BIOME.STEPPE;
  if (tempC < 22) {
    if (precipMm < 140) return BIOME.DESERT;
    if (precipMm < 300) return BIOME.STEPPE;
    if (precipMm < 480) return BIOME.GRASSLAND;
    if (precipMm < 820) {
      return tempC > 12.5 && absLatDeg > 26 && absLatDeg < 45 ? BIOME.MEDITERRANEAN : BIOME.TEMPERATE_FOREST;
    }
    return BIOME.TEMPERATE_FOREST;
  }
  // Hot climates
  if (precipMm < 170) return BIOME.DESERT;
  if (precipMm < 420) return BIOME.STEPPE;
  if (precipMm < 850) return BIOME.GRASSLAND;
  if (precipMm < 1700) return BIOME.SAVANNA;
  return BIOME.RAINFOREST;
}

export function runClimate(
  topology: Topology,
  radiusKm: number,
  rawElevation: Float32Array,
  params: ClimateParams,
): ClimateResult {
  const n = topology.count;
  const centers = topology.centers;
  const neighbors = topology.neighbors;
  const degree = topology.degree;

  const elevRel = new Float32Array(n);
  const latitude = new Float32Array(n);
  const temperature = new Float32Array(n);
  const precipitation = new Float32Array(n);
  const biome = new Uint8Array(n);
  const lake = new Uint8Array(n);
  const river = new Uint8Array(n);
  const flowTo = new Int32Array(n).fill(-1);
  const flowAreaKm2 = new Float32Array(n);
  const rugged = new Float32Array(n);
  const isOceanWater = new Uint8Array(n); // e <= 0 (includes sea ice / shelf)
  const cellAreaKm2 = new Float32Array(n);

  const latDrop = 52 - 0.35 * (params.axialTiltDeg - 23.5);
  const seaLevel = params.seaLevelKm;

  // --- 1. Relative elevation, latitude, temperature --------------------------------
  for (let i = 0; i < n; i++) {
    const y = centers[i * 3 + 1];
    const lat = Math.asin(Math.max(-1, Math.min(1, y)));
    const latDeg = lat * 180 / Math.PI;
    latitude[i] = latDeg;
    const e = rawElevation[i] - seaLevel;
    elevRel[i] = e;
    cellAreaKm2[i] = topology.areasSr[i] * radiusKm * radiusKm;
    if (e <= 0) {
      isOceanWater[i] = 1;
      temperature[i] = EQUATOR_TEMP_C - latDrop * Math.pow(Math.abs(latDeg) / 90, 1.32) + params.greenhouseC;
    } else {
      const tLat = EQUATOR_TEMP_C - latDrop * Math.pow(Math.abs(latDeg) / 90, 1.32) + params.greenhouseC;
      temperature[i] = Math.max(-55, Math.min(48, tLat - LAPSE_C_PER_KM * e));
    }
  }

  // --- 2. Ruggedness (used by travel cost, ecology and hydrology) -------------------
  for (let i = 0; i < n; i++) {
    if (elevRel[i] <= 0) { rugged[i] = 0; continue; }
    let riseSum = 0;
    let maxRise = 0;
    let count = 0;
    for (let k = 0; k < degree[i]; k++) {
      const j = neighbors[i * 6 + k];
      const dx = centers[i * 3] - centers[j * 3], dy = centers[i * 3 + 1] - centers[j * 3 + 1], dz = centers[i * 3 + 2] - centers[j * 3 + 2];
      const distKm = Math.hypot(dx, dy, dz) * radiusKm;
      const rise = Math.abs(rawElevation[i] - rawElevation[j]) / Math.max(distKm, 1e-4);
      riseSum += rise;
      if (rise > maxRise) maxRise = rise;
      count++;
    }
    const meanRise = riseSum / Math.max(1, count);
    rugged[i] = clamp01(meanRise * 5.5 + maxRise * 3.2);
  }

  // --- 3. Prevailing wind and upwind neighbours -------------------------------------
  const up1 = new Int32Array(n).fill(-1);
  const up2 = new Int32Array(n).fill(-1);
  const w1 = new Float32Array(n);
  const w2 = new Float32Array(n);
  const windX = new Float32Array(n), windY = new Float32Array(n), windZ = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const px = centers[i * 3], py = centers[i * 3 + 1], pz = centers[i * 3 + 2];
    const latDeg = latitude[i];
    const [u, v] = windBelt(latDeg);
    // East = normalize(cross(up, p)) = (pz, 0, -px). North = cross(p, east).
    const h = Math.hypot(px, pz);
    let ex = 0, ez = 0;
    if (h > 1e-5) { ex = pz / h; ez = -px / h; }
    // north = cross(p, east)
    const nx = py * ez - pz * 0;
    const ny = pz * ex - px * ez;
    const nz = px * 0 - py * ex;
    const wx = ex * u + nx * v, wy = ny * v, wz = ez * u + nz * v;
    const wl = Math.hypot(wx, wy, wz) || 1;
    windX[i] = wx / wl; windY[i] = wy / wl; windZ[i] = wz / wl;

    let best1 = -1, best2 = -1, val1 = 0.02, val2 = 0.02;
    for (let k = 0; k < degree[i]; k++) {
      const j = neighbors[i * 6 + k];
      // Direction from neighbour to this cell, projected on the tangent plane.
      let dx = px - centers[j * 3], dy = py - centers[j * 3 + 1], dz = pz - centers[j * 3 + 2];
      const dotP = dx * px + dy * py + dz * pz;
      dx -= px * dotP; dy -= py * dotP; dz -= pz * dotP;
      const dl = Math.hypot(dx, dy, dz) || 1;
      const along = (dx * windX[i] + dy * windY[i] + dz * windZ[i]) / dl;
      if (along > val1) { val2 = val1; best2 = best1; val1 = along; best1 = j; }
      else if (along > val2) { val2 = along; best2 = j; }
    }
    if (best1 >= 0 && best2 >= 0) {
      const sum = val1 + val2;
      up1[i] = best1; up2[i] = best2; w1[i] = val1 / sum; w2[i] = val2 / sum;
    } else if (best1 >= 0) {
      up1[i] = best1; w1[i] = 1;
    }
  }

  // --- 4. Moisture advection iterations ---------------------------------------------
  const q = new Float32Array(n);
  const qNext = new Float32Array(n);
  const precipNow = new Float32Array(n);
  const sat = new Float32Array(n);
  const oceanQ = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const s = capacity(temperature[i]);
    sat[i] = s;
    if (isOceanWater[i]) {
      const src = s * params.oceanMoisture;
      oceanQ[i] = src;
      q[i] = src;
    } else {
      q[i] = s * 0.65 * Math.min(1.2, params.oceanMoisture);
    }
  }

  const iterations = 44;
  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 0; i < n; i++) {
      if (isOceanWater[i]) { qNext[i] = oceanQ[i]; precipNow[i] = 0; continue; }
      const a = up1[i], b = up2[i];
      let qIn = 0, upElev = 0;
      if (a >= 0) {
        qIn += w1[i] * q[a];
        upElev += w1[i] * Math.max(0, elevRel[a]);
      }
      if (b >= 0) {
        qIn += w2[i] * q[b];
        upElev += w2[i] * Math.max(0, elevRel[b]);
      }
      const lat = latitude[i];
      const absLat = Math.abs(lat);
      const itcz = Math.exp(-(lat / 9) * (lat / 9));
      const storm = Math.exp(-((absLat - 48) / 14) * ((absLat - 48) / 14));
      const horse = Math.exp(-((absLat - 27) / 7) * ((absLat - 27) / 7));
      // Subtropical subsidence (horse latitudes) is strong enough to open real desert belts;
      // the equatorial trough and mid-latitude storm tracks are the wet belts.
      const baseF = Math.max(0.012, 0.052 + 0.11 * itcz + 0.15 * storm - 0.075 * horse);
      const lift = Math.max(0, elevRel[i] - upElev);
      const oro = Math.min(0.68, params.orographic * lift * 0.42);
      const s = sat[i];
      const esc = clamp01(1 - s / Math.max(qIn, 1e-4));
      const f = Math.min(0.93, Math.max(0.012, baseF + oro + 0.4 * esc));
      const rain = f * qIn * RAIN_SCALE;
      precipNow[i] = rain;
      // Soil evapotranspiration recycles some moisture to downwind cells.
      qNext[i] = qIn * (1 - f) + 0.028 * s;
    }
    q.set(qNext);
    if (iter === iterations - 1) precipitation.set(precipNow);
  }
  // Tiny islands / pole cells with no upwind neighbour would otherwise be bone dry.
  for (let i = 0; i < n; i++) {
    if (!isOceanWater[i] && up1[i] < 0) {
      precipitation[i] = Math.max(precipitation[i], sat[i] * 0.08 * RAIN_SCALE);
    }
    if (precipitation[i] > 9000) precipitation[i] = 9000;
  }

  // --- 5. Initial biome classification (lakes are assigned after flow routing) -------
  for (let i = 0; i < n; i++) {
    const e = elevRel[i];
    const t = temperature[i];
    if (e <= 0) {
      biome[i] = t < -3.5 ? BIOME.SEA_ICE : e > -0.25 ? BIOME.SHELF : BIOME.OCEAN;
    } else {
      biome[i] = classifyLandBiome(t, precipitation[i], e, Math.abs(latitude[i]));
    }
  }

  // --- 6. Flow routing, accumulation, lakes and rivers ------------------------------
  for (let i = 0; i < n; i++) {
    if (elevRel[i] <= 0) continue;
    let lowest = -1;
    let lowestElev = elevRel[i] - 1e-4;
    for (let k = 0; k < degree[i]; k++) {
      const j = neighbors[i * 6 + k];
      if (elevRel[j] < lowestElev) { lowestElev = elevRel[j]; lowest = j; }
    }
    flowTo[i] = lowest;
    flowAreaKm2[i] = cellAreaKm2[i];
  }
  const landOrder: number[] = [];
  for (let i = 0; i < n; i++) if (elevRel[i] > 0) landOrder.push(i);
  landOrder.sort((a, b) => elevRel[b] - elevRel[a] || a - b);

  for (const i of landOrder) {
    const d = flowTo[i];
    if (d >= 0 && elevRel[d] > 0) flowAreaKm2[d] += flowAreaKm2[i];
  }

  let meanArea = 0;
  for (let i = 0; i < n; i++) meanArea += cellAreaKm2[i];
  meanArea /= n;
  const riverThreshold = meanArea * 14;
  const lakeThreshold = meanArea * 24;

  // Inland sinks with enough catchment become lakes.
  for (const i of landOrder) {
    if (flowTo[i] === -1) {
      const b = biome[i];
      const couldHoldWater = b !== BIOME.DESERT && b !== BIOME.ICE_CAP && b !== BIOME.ALPINE;
      if (couldHoldWater && flowAreaKm2[i] >= lakeThreshold && precipitation[i] > 120) {
        lake[i] = 1;
        biome[i] = BIOME.LAKE;
        flowTo[i] = -1;
      }
    }
  }

  for (const i of landOrder) {
    if (lake[i] || biome[i] === BIOME.LAKE) continue;
    if (flowAreaKm2[i] >= riverThreshold) {
      river[i] = 1;
      // Rivers terminate at lakes (don't draw a line "through" a lake).
      if (flowTo[i] >= 0 && lake[flowTo[i]]) { /* keep segment to the lake shore */ }
    }
  }

  // Wetlands: flat, wet ground in the bottom lands near a real river.
  for (const i of landOrder) {
    if (lake[i] || biome[i] === BIOME.LAKE || biome[i] === BIOME.DESERT || biome[i] === BIOME.ICE_CAP || biome[i] === BIOME.ALPINE) continue;
    if (precipitation[i] < 620 || temperature[i] < 3 || elevRel[i] > 0.6 || rugged[i] > 0.32) continue;
    let wetNeighbour = false;
    for (let k = 0; k < degree[i]; k++) {
      const j = neighbors[i * 6 + k];
      if (river[j] || lake[j]) { wetNeighbour = true; break; }
    }
    if (wetNeighbour && (river[i] || flowAreaKm2[i] >= riverThreshold * 0.35)) biome[i] = BIOME.WETLAND;
  }

  // --- 7. Statistics ------------------------------------------------------------------
  let landArea = 0, totalArea = 0, landCells = 0, lakeCells = 0, riverCells = 0, riverMouths = 0;
  let tempSum = 0, precipSum = 0, maxTemp = -Infinity, minTemp = Infinity, maxPrecip = 0;
  const biomeArea = new Float64Array(BIOME_COUNT);
  const biomeCells = new Int32Array(BIOME_COUNT);
  for (let i = 0; i < n; i++) {
    const a = topology.areasSr[i];
    totalArea += a;
    const b = biome[i];
    biomeArea[b] += a;
    biomeCells[b]++;
    if (b === BIOME.LAKE) { lakeCells++; continue; }
    if (isWaterBiome(b)) continue;
    landArea += a; landCells++;
    tempSum += temperature[i] * a;
    precipSum += precipitation[i] * a;
    if (temperature[i] > maxTemp) maxTemp = temperature[i];
    if (temperature[i] < minTemp) minTemp = temperature[i];
    if (precipitation[i] > maxPrecip) maxPrecip = precipitation[i];
  }
  for (let i = 0; i < n; i++) {
    if (!river[i]) continue;
    riverCells++;
    const d = flowTo[i];
    if (d >= 0 && (isOceanWater[d] || biome[d] === BIOME.LAKE)) riverMouths++;
  }

  const biomeShares: BiomeShare[] = [];
  for (let b = 0; b < BIOME_COUNT; b++) {
    if (biomeCells[b] === 0) continue;
    biomeShares.push({ biome: b, share: biomeArea[b] / totalArea, cells: biomeCells[b] });
  }
  biomeShares.sort((a, b) => b.share - a.share);

  const stats: ClimateStats = {
    landFraction: landArea / totalArea,
    meanTempC: tempSum / Math.max(landArea, 1e-9),
    maxTempC: maxTemp,
    minTempC: minTemp,
    meanPrecipMm: precipSum / Math.max(landArea, 1e-9),
    maxPrecipMm: maxPrecip,
    riverCells,
    riverMouths,
    lakeCells,
    biomeShares,
  };

  return { elevRel, temperature, precipitation, biome, lake, river, flowTo, flowAreaKm2, rugged, stats };
}
