/**
 * Graph helpers for the civilization stage: terrain-aware edge costs and a tiny
 * binary-heap Dijkstra that runs wholly on typed arrays.
 */
import { BIOME, isWaterBiome } from '../../data/biomes';
import type { Topology } from '../../core/topology';
import type { ClimateResult } from '../climate';

export const INF = 1e20;

/** Travel multiplier by destination/source biome for an ox-cart on open ground. */
const TERRAIN_FACTOR: Record<number, number> = {
  [BIOME.ICE_CAP]: 2.1,
  [BIOME.TUNDRA]: 1.05,
  [BIOME.TAIGA]: 1.22,
  [BIOME.TEMPERATE_FOREST]: 1.12,
  [BIOME.GRASSLAND]: 0.85,
  [BIOME.STEPPE]: 0.95,
  [BIOME.MEDITERRANEAN]: 0.95,
  [BIOME.DESERT]: 1.0,
  [BIOME.SAVANNA]: 0.92,
  [BIOME.RAINFOREST]: 1.4,
  [BIOME.ALPINE]: 1.9,
  [BIOME.WETLAND]: 1.15,
};

export interface GeoGraph {
  n: number;
  neighbors: Int32Array;
  degree: Uint8Array;
  /** Edge length in km, 6 slots per cell. */
  edgeKm: Float32Array;
  /** Ox-days on foot/cart between two land cells (INF if either is not land). */
  landCost: Float32Array;
  /** Ox-days in the trade network: land roads plus coastal shipping (INF for lakes). */
  netCost: Float32Array;
  land: Uint8Array;
  marine: Uint8Array;
  lake: Uint8Array;
  water: Uint8Array;
  radiusKm: number;
  oxDayKm: number;
}

export function buildGeoGraph(
  topology: Topology,
  climate: ClimateResult,
  radiusKm: number,
  oxDayKm: number,
): GeoGraph {
  const n = topology.count;
  const { neighbors, degree, centers } = topology;
  const { biome, elevRel, rugged, lake } = climate;
  const edgeKm = new Float32Array(n * 6);
  const landCost = new Float32Array(n * 6).fill(INF);
  const netCost = new Float32Array(n * 6).fill(INF);
  const land = new Uint8Array(n);
  const marine = new Uint8Array(n);
  const lakeArr = new Uint8Array(n);
  const water = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const b = biome[i];
    const isLake = lake[i] === 1 || b === BIOME.LAKE;
    const isMarine = b === BIOME.OCEAN || b === BIOME.SHELF || b === BIOME.SEA_ICE;
    lakeArr[i] = isLake ? 1 : 0;
    marine[i] = isMarine ? 1 : 0;
    water[i] = isLake || isMarine || isWaterBiome(b) ? 1 : 0;
    land[i] = water[i] ? 0 : 1;
  }

  const seaSpeed = oxDayKm * 3.0;
  const portSpeed = oxDayKm * 1.6;

  for (let i = 0; i < n; i++) {
    for (let k = 0; k < degree[i]; k++) {
      const j = neighbors[i * 6 + k];
      const slot = i * 6 + k;
      const dot = centers[i * 3] * centers[j * 3] + centers[i * 3 + 1] * centers[j * 3 + 1] + centers[i * 3 + 2] * centers[j * 3 + 2];
      const km = Math.acos(Math.max(-1, Math.min(1, dot))) * radiusKm;
      edgeKm[slot] = km;
      if (lakeArr[i] || lakeArr[j]) {
        // Ox-carts cannot cross lakes, but lake boats can (so lake islands are not cut off
        // from the trade network). Sea lanes and lake ferries both render as boat routes.
        if (lakeArr[i] && lakeArr[j]) netCost[slot] = km / (oxDayKm * 2.0);
        else if ((lakeArr[i] && marine[j]) || (marine[i] && lakeArr[j])) netCost[slot] = km / (oxDayKm * 1.8) + 0.12;
        else if ((lakeArr[i] && land[j]) || (land[i] && lakeArr[j])) netCost[slot] = km / (oxDayKm * 1.4) + 0.15;
        continue;
      }
      if (land[i] && land[j]) {
        const base = km / oxDayKm;
        const fi = TERRAIN_FACTOR[biome[i]] ?? 1.1;
        const fj = TERRAIN_FACTOR[biome[j]] ?? 1.1;
        const rg = 0.5 * (rugged[i] + rugged[j]);
        const climb = Math.abs(elevRel[i] - elevRel[j]);
        const high = Math.max(0, 0.5 * (elevRel[i] + elevRel[j]) - 0.6);
        const cost = base * 0.5 * (fi + fj) * (1 + 0.95 * rg) * (1 + 1.5 * climb) * (1 + 0.25 * high);
        landCost[slot] = cost;
        netCost[slot] = cost;
      } else if (marine[i] && marine[j]) {
        netCost[slot] = km / seaSpeed;
      } else if ((land[i] && marine[j]) || (marine[i] && land[j])) {
        netCost[slot] = km / portSpeed + 0.22;
      }
    }
  }

  return { n, neighbors, degree, edgeKm, landCost, netCost, land, marine, lake: lakeArr, water, radiusKm, oxDayKm };
}

class MinHeap {
  private nodes = new Int32Array(2048);
  private costs = new Float32Array(2048);
  size = 0;

  push(node: number, cost: number): void {
    if (this.size === this.nodes.length) {
      const nn = new Int32Array(this.size * 2);
      const nc = new Float32Array(this.size * 2);
      nn.set(this.nodes); nc.set(this.costs);
      this.nodes = nn; this.costs = nc;
    }
    let i = this.size++;
    this.nodes[i] = node; this.costs[i] = cost;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.costs[p] <= cost) break;
      this.nodes[i] = this.nodes[p]; this.costs[i] = this.costs[p];
      i = p;
    }
    this.nodes[i] = node; this.costs[i] = cost;
  }

  pop(): number {
    const top = this.nodes[0];
    const size = --this.size;
    if (size > 0) {
      const node = this.nodes[size], cost = this.costs[size];
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        if (l >= size) break;
        const r = l + 1;
        const c = r < size && this.costs[r] < this.costs[l] ? r : l;
        if (this.costs[c] >= cost) break;
        this.nodes[i] = this.nodes[c]; this.costs[i] = this.costs[c];
        i = c;
      }
      this.nodes[i] = node; this.costs[i] = cost;
    }
    return top;
  }
}

export interface DijkstraResult {
  dist: Float32Array;
  owner: Int32Array;
  parent: Int32Array;
}

/**
 * Multi-source Dijkstra. `sources` are node ids; each source gets owner = its index.
 * `mode` picks the traveller: land-only ox-cart ('land') or road+sea network ('net').
 */
export function dijkstra(
  graph: GeoGraph,
  mode: 'land' | 'net',
  sources: ArrayLike<number>,
  maxCost = Infinity,
): DijkstraResult {
  const n = graph.n;
  const dist = new Float32Array(n).fill(INF);
  const owner = new Int32Array(n).fill(-1);
  const parent = new Int32Array(n).fill(-1);
  const costs = mode === 'land' ? graph.landCost : graph.netCost;
  const neighbors = graph.neighbors, degree = graph.degree;
  const heap = new MinHeap();
  const limit = Number.isFinite(maxCost) ? maxCost + 1e-5 : Infinity;

  for (let s = 0; s < sources.length; s++) {
    const node = sources[s];
    if (dist[node] === 0) continue; // duplicate source
    dist[node] = 0;
    owner[node] = s;
    parent[node] = -1;
    heap.push(node, 0);
  }

  while (heap.size > 0) {
    const u = heap.pop();
    const du = dist[u];
    const baseU = u * 6;
    const ownerU = owner[u];
    for (let k = 0; k < degree[u]; k++) {
      const c = costs[baseU + k];
      if (c >= INF) continue;
      const v = neighbors[baseU + k];
      const nd = du + c;
      if (nd > limit) continue;
      if (nd + 1e-7 < dist[v]) {
        dist[v] = nd;
        owner[v] = ownerU;
        parent[v] = u;
        heap.push(v, nd);
      }
    }
  }

  // Heap entries can be stale; `dist` is authoritative. Parent pointers always form
  // a shortest-path tree because they are only overwritten on strict improvement.
  return { dist, owner, parent };
}
