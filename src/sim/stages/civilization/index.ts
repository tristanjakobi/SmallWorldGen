/**
 * Stage 4 — Civilisation.
 *
 * The whole stage is a chain of small, inspectable sub-steps:
 *   1. land, water access and food potential per cell
 *   2. villages sited by score, with a minimum gap and a maximum "neighbour gap"
 *   3. market towns chosen from villages by centrality and grain
 *   4. capitals + realms by travel-time Voronoi (roads and sea lanes)
 *   5. castles greedily covering every settlement within the ox-day reach
 *   6. trade routes: town-to-town tree + every village's road to its market
 *   7. realm statistics and story-producing conflict analysis
 */
import { BIOME, BIOMES, biomeName } from '../../data/biomes';
import { NameGenerator } from '../../core/naming';
import { hashString, makeRng } from '../../core/rng';
import type { Topology } from '../../core/topology';
import type { ClimateResult } from '../climate';
import type { EcologyResult } from '../ecology';
import { clamp } from '../shared/math';
import { buildGeoGraph, dijkstra, INF, type GeoGraph } from './graph';
import { deriveConflicts } from './conflicts';
import type {
  CivilizationParams, CivilizationResult, CivilizationStats, Conflict, RealmInfo, Settlement, SettlementKind,
} from './types';

export type {
  CivilizationParams, CivilizationResult, CivilizationStats, Conflict, RealmInfo, Settlement, SettlementKind,
} from './types';

const REALM_COLORS: Array<[number, number, number]> = [
  [232, 184, 108],
  [88, 183, 173],
  [225, 117, 96],
  [164, 142, 214],
  [222, 122, 154],
  [152, 184, 104],
  [108, 164, 220],
];

const MAX_REALMS = 7;

function emptyResult(n: number, grain: Float32Array, food: Float32Array): CivilizationResult {
  return {
    access: new Float32Array(n).fill(9.99),
    realmOf: new Int16Array(n).fill(-1),
    grain, food, settlements: [], realms: [], conflicts: [],
    roads: new Int32Array(0), seaRoutes: new Int32Array(0),
    stats: {
      villages: 0, towns: 0, capitals: 0, castles: 0, realms: 0, roadKm: 0, seaLaneKm: 0,
      avgVillageGapDays: 0, maxVillageGapDays: 0, avgVillageToTownDays: 0, totalSouls: 0,
    },
  };
}

export function runCivilization(
  topology: Topology,
  radiusKm: number,
  planetName: string,
  seed: number,
  climate: ClimateResult,
  ecology: EcologyResult,
  params: CivilizationParams,
): CivilizationResult {
  const n = topology.count;
  const { centers, neighbors, degree } = topology;
  const { biome, river, lake, rugged, elevRel } = climate;

  const oxDayKm = Math.max(8, params.oxDayKm);
  const reachDays = Math.max(0.25, params.castleReachDays);
  const density = clamp(params.settlementDensity, 0.2, 3);
  const realmTarget = clamp(Math.round(params.realms), 1, MAX_REALMS);

  const graph: GeoGraph = buildGeoGraph(topology, climate, radiusKm, oxDayKm);
  const angularDays = (a: number, b: number): number => {
    const dot = centers[a * 3] * centers[b * 3] + centers[a * 3 + 1] * centers[b * 3 + 1] + centers[a * 3 + 2] * centers[b * 3 + 2];
    return Math.acos(Math.max(-1, Math.min(1, dot))) * radiusKm / oxDayKm;
  };

  // --- 1. Water access, food and site scores ------------------------------------------
  const coastal = new Uint8Array(n);
  const lakeNear = new Uint8Array(n);
  const hasShelf = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!graph.land[i]) continue;
    for (let k = 0; k < degree[i]; k++) {
      const j = neighbors[i * 6 + k];
      if (graph.marine[j]) coastal[i] = 1;
      if (graph.lake[j]) lakeNear[i] = 1;
      if (biome[j] === BIOME.SHELF) hasShelf[i] = 1;
    }
  }

  const waterDist = new Uint8Array(n).fill(9);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    if (graph.land[i] && (river[i] === 1 || lakeNear[i] || coastal[i])) {
      waterDist[i] = 0;
      queue[qt++] = i;
    }
  }
  while (qh < qt) {
    const u = queue[qh++];
    const nd = waterDist[u] + 1;
    if (nd > 2) continue;
    for (let k = 0; k < degree[u]; k++) {
      const v = neighbors[u * 6 + k];
      if (!graph.land[v] || waterDist[v] <= nd) continue;
      waterDist[v] = nd;
      queue[qt++] = v;
    }
  }

  const grain = new Float32Array(n);
  const food = new Float32Array(n);
  const fish = new Float32Array(n);
  const siteScore = new Float32Array(n);
  const jitterRng = makeRng(hashString('civ', hashString(planetName.toLowerCase(), seed)));
  const jitter = new Float32Array(n);
  for (let i = 0; i < n; i++) jitter[i] = jitterRng() - 0.5;

  let landAreaKm2 = 0;
  const meanCellArea = (4 * Math.PI * radiusKm * radiusKm) / n;
  for (let i = 0; i < n; i++) {
    if (!graph.land[i]) continue;
    const aKm2 = topology.areasSr[i] * radiusKm * radiusKm;
    landAreaKm2 += aKm2;
    const g = ecology.crop[i] * (river[i] === 1 ? 1.18 : lakeNear[i] ? 1.10 : 1.0);
    grain[i] = g;
    fish[i] = coastal[i] ? 0.22 + (hasShelf[i] ? 0.08 : 0) : lakeNear[i] ? 0.12 : 0;
    const f = g + 0.28 * ecology.pasture[i] + 0.22 * ecology.game[i] + fish[i];
    food[i] = f;
    const wd = waterDist[i];
    const waterBonus = wd === 0 ? 0.55 : wd === 1 ? 0.4 : wd === 2 ? 0.16 : 0;
    siteScore[i] = f + waterBonus + 0.14 * (1 - rugged[i]) + (coastal[i] ? 0.06 : 0)
      + 0.06 * Math.min(1, ecology.draught[i]) - 0.22 * ecology.hazard[i];
  }

  // --- 2. Villages --------------------------------------------------------------------
  const targetVillages = Math.round(clamp(
    (landAreaKm2 / 42000) * density * (0.5 + 0.8 * ecology.stats.arableShare),
    28, 380,
  ));
  // Villages must sit close enough to help one another: neighbours are normally
  // 0.6–1.6 ox-days apart, so a castle's one-day reach can shelter several hamlets.
  const minGapDays = 0.62 / Math.sqrt(density);
  // On a coarse mesh (or a huge planet) a single hex can already be wider than the ideal
  // cluster gap. Let the gap rules stretch to the grid spacing so villages can still
  // chain into clusters instead of every settlement being an isolated seed.
  const cellDays = (topology.meanEdgeDeg * Math.PI / 180 * radiusKm) / oxDayKm;
  const maxGapDays = Math.max(1.6 / Math.sqrt(density), cellDays * 1.15);
  const seedGapDays = Math.max(2.6 / Math.sqrt(density), cellDays * 2.05);
  const maxSeeds = Math.max(3, Math.ceil(targetVillages * 0.12));

  const candidates: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!graph.land[i]) continue;
    if (waterDist[i] > 2) continue;
    if (grain[i] <= 0.10 || food[i] < 0.27) continue;
    if (elevRel[i] > 2.9) continue;
    candidates.push(i);
  }
  candidates.sort((a, b) => (siteScore[b] + 0.12 * jitter[b]) - (siteScore[a] + 0.12 * jitter[a]) || a - b);

  const villageCells: number[] = [];
  const villageIsSeed: boolean[] = [];
  const villageScore: number[] = [];
  let seedCount = 0;
  for (const cell of candidates) {
    if (villageCells.length >= targetVillages) break;
    let nearest = Infinity;
    for (const accepted of villageCells) {
      const d = angularDays(cell, accepted);
      if (d < nearest) nearest = d;
    }
    if (villageCells.length === 0) {
      villageCells.push(cell); villageIsSeed.push(true); villageScore.push(siteScore[cell]); seedCount++;
      continue;
    }
    if (nearest < minGapDays) continue;
    if (nearest <= maxGapDays) {
      villageCells.push(cell); villageIsSeed.push(false); villageScore.push(siteScore[cell]);
    } else if (nearest >= seedGapDays && seedCount < maxSeeds) {
      villageCells.push(cell); villageIsSeed.push(true); villageScore.push(siteScore[cell]); seedCount++;
    }
  }

  if (villageCells.length === 0) return emptyResult(n, grain, food);

  // Gaps between villages (used for stats and UI).
  let gapSum = 0, gapMax = 0;
  for (let i = 0; i < villageCells.length; i++) {
    let nearest = Infinity;
    for (let j = 0; j < villageCells.length; j++) {
      if (i === j) continue;
      const d = angularDays(villageCells[i], villageCells[j]);
      if (d < nearest) nearest = d;
    }
    if (Number.isFinite(nearest)) { gapSum += nearest; if (nearest > gapMax) gapMax = nearest; }
  }

  const settlementNote = (cell: number, kind: SettlementKind, border: boolean): string => {
    if (kind === 'capital') return coastal[cell] ? 'Capital · harbour city' : river[cell] || lakeNear[cell] ? 'Capital · river seat' : 'Capital · inland seat';
    if (kind === 'town') return coastal[cell] ? 'Market town · port' : river[cell] || lakeNear[cell] ? 'Market town · river crossing' : 'Market town · road hub';
    if (kind === 'castle') return coastal[cell] ? 'Castle · harbour keep' : river[cell] || lakeNear[cell] ? 'Castle · river watch' : border ? 'Castle · border keep' : 'Castle · hill keep';
    return coastal[cell] ? 'Fishing village' : river[cell] || lakeNear[cell] ? 'Farming village · fresh water' : 'Farming hamlet';
  };

  const villagePeople = (cell: number): number =>
    Math.round((80 + 240 * food[cell] * (0.85 + 0.3 * density)) / 10) * 10;

  const settlements: Settlement[] = villageCells.map((cell, i) => ({
    id: i, name: '', kind: 'village' as SettlementKind, cell, realm: -1,
    people: villagePeople(cell), note: '',
  }));
  const villageCount = settlements.length;

  // --- 3. Market towns ----------------------------------------------------------------
  const targetTowns = Math.min(villageCount, 64, Math.max(1, realmTarget, Math.round(villageCount / 5.6)));
  const townScore = new Float32Array(villageCount);
  for (let v = 0; v < villageCount; v++) {
    const cell = villageCells[v];
    let centrality = 0;
    for (let o = 0; o < villageCount; o++) {
      if (o === v) continue;
      const d = angularDays(cell, villageCells[o]);
      if (d < 4) centrality += 1 - d / 4;
    }
    centrality = Math.min(1, centrality / 4.5);
    let lg = grain[cell];
    let w = 1;
    for (let k = 0; k < degree[cell]; k++) {
      const j = neighbors[cell * 6 + k];
      if (graph.land[j]) { lg += grain[j] * 0.22; w += 0.22; }
    }
    lg /= w;
    const waterside = river[cell] === 1 ? 0.25 : lakeNear[cell] ? 0.2 : coastal[cell] ? 0.18 : 0;
    townScore[v] = 0.5 * centrality + 0.5 * Math.min(1.2, lg) + 0.22 * waterside
      + 0.08 * (1 - rugged[cell]) - 0.12 * ecology.hazard[cell] + (jitter[cell] * 0.08);
  }
  const townByScore = Array.from({ length: villageCount }, (_, i) => i).sort((a, b) => townScore[b] - townScore[a] || a - b);
  const isTownVillage = new Uint8Array(villageCount);
  const townVillages: number[] = [];
  for (const spacingBase of [2.9, 2.1, 1.35]) {
    const spacing = spacingBase / Math.sqrt(density);
    for (const v of townByScore) {
      if (townVillages.length >= targetTowns) break;
      if (isTownVillage[v]) continue;
      let tooClose = false;
      for (const t of townVillages) {
        if (angularDays(villageCells[v], villageCells[t]) < spacing) { tooClose = true; break; }
      }
      if (tooClose) continue;
      isTownVillage[v] = 1;
      townVillages.push(v);
      settlements[v].kind = 'town';
    }
    if (townVillages.length >= targetTowns) break;
  }
  // If spacing blocked everything (tiny, cramped world), upgrade the best remaining villages.
  if (townVillages.length === 0) {
    isTownVillage[townByScore[0]] = 1;
    townVillages.push(townByScore[0]);
    settlements[townByScore[0]].kind = 'town';
  }

  // --- 4. Capitals, realms and travel-time Voronoi ------------------------------------
  const realmCount = Math.min(realmTarget, townVillages.length);
  const capitalVillages: number[] = [];
  {
    const first = townByScore.find((v) => isTownVillage[v]) ?? townVillages[0];
    capitalVillages.push(first);
    const minCapSpacing = 1.8 / Math.sqrt(density);
    while (capitalVillages.length < realmCount) {
      let best = -1;
      let bestVal = -Infinity;
      let bestDist = -Infinity;
      for (const v of townVillages) {
        if (capitalVillages.includes(v)) continue;
        let minD = Infinity;
        for (const c of capitalVillages) minD = Math.min(minD, angularDays(villageCells[v], villageCells[c]));
        if (minD < minCapSpacing) continue;
        const val = 0.62 * minD + 1.5 * townScore[v];
        if (val > bestVal) { bestVal = val; best = v; bestDist = minD; }
      }
      if (best < 0) {
        // Relax spacing: take the town farthest from every existing capital.
        for (const v of townVillages) {
          if (capitalVillages.includes(v)) continue;
          let minD = Infinity;
          for (const c of capitalVillages) minD = Math.min(minD, angularDays(villageCells[v], villageCells[c]));
          if (minD > bestDist) { bestDist = minD; best = v; }
        }
      }
      if (best < 0) break;
      capitalVillages.push(best);
    }
  }
  for (const v of capitalVillages) settlements[v].kind = 'capital';
  const capitalCells = capitalVillages.map((v) => villageCells[v]);

  const names = new NameGenerator(hashString('names', hashString(planetName.toLowerCase() || 'unnamed', seed)));
  const realmIdentities = capitalVillages.map((_, i) => names.realm(i, capitalVillages.length));

  // Assign every cell to its nearest capital through the road + sea network.
  const capDijkstra = dijkstra(graph, 'net', capitalCells);
  const realmAssign = capDijkstra.owner;
  for (let i = 0; i < n; i++) {
    if (realmAssign[i] >= 0) continue;
    let nearest = 0, nd = Infinity;
    for (let r = 0; r < capitalCells.length; r++) {
      const d = angularDays(i, capitalCells[r]);
      if (d < nd) { nd = d; nearest = r; }
    }
    realmAssign[i] = nearest;
  }
  const realmOf = Int16Array.from(realmAssign);

  // Border flags and realm adjacency.
  const borderFlag = new Uint8Array(n);
  interface BorderBuild { a: number; b: number; cells: number[]; cellSet: Set<number>; riverCells: number[]; lengthKm: number; }
  const borderMap = new Map<number, BorderBuild>();
  for (let i = 0; i < n; i++) {
    if (!graph.land[i]) continue;
    for (let k = 0; k < degree[i]; k++) {
      const j = neighbors[i * 6 + k];
      if (j <= i || !graph.land[j]) continue;
      const ri = realmOf[i], rj = realmOf[j];
      if (ri === rj) continue;
      borderFlag[i] = 1; borderFlag[j] = 1;
      const a = Math.min(ri, rj), b = Math.max(ri, rj);
      const key = a * 16 + b;
      let info = borderMap.get(key);
      if (!info) {
        info = { a, b, cells: [], cellSet: new Set(), riverCells: [], lengthKm: 0 };
        borderMap.set(key, info);
      }
      if (!info.cellSet.has(i)) { info.cellSet.add(i); info.cells.push(i); }
      if (!info.cellSet.has(j)) { info.cellSet.add(j); info.cells.push(j); }
      info.lengthKm += graph.edgeKm[i * 6 + k];
    }
  }
  const borders = Array.from(borderMap.values()).map((b) => ({
    a: b.a, b: b.b, cells: b.cells, lengthKm: b.lengthKm,
    riverCells: b.cells.filter((c) => river[c] === 1),
  }));

  // Name every settlement with the culture of the realm it belongs to.
  for (const s of settlements) {
    s.realm = realmOf[s.cell];
    const realm = realmIdentities[s.realm];
    const kind: 'village' | 'town' | 'capital' = s.kind === 'capital' ? 'capital' : s.kind === 'town' ? 'town' : 'village';
    s.name = names.settlement(realm.culture, kind);
    s.note = settlementNote(s.cell, s.kind, borderFlag[s.cell] === 1);
  }

  const settlementCell = new Map<number, Settlement[]>();
  const indexSettlement = (s: Settlement): void => {
    const arr = settlementCell.get(s.cell);
    if (arr) arr.push(s); else settlementCell.set(s.cell, [s]);
  };
  for (const s of settlements) indexSettlement(s);

  // --- 5. Castles: greedy cover of every settlement within `castleReachDays` --------
  const strategic = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!graph.land[i]) continue;
    let bonus = 0;
    const occupants = settlementCell.get(i);
    if (occupants) {
      if (occupants.some((s) => s.kind === 'capital')) bonus += 5.2;
      else if (occupants.some((s) => s.kind === 'town')) bonus += 3.0;
      else bonus += 0.35;
    }
    if (borderFlag[i]) bonus += 1.5;
    if (river[i] === 1 || lakeNear[i]) bonus += 0.8;
    if (coastal[i]) bonus += 0.4;
    if (elevRel[i] > 0.8 && rugged[i] > 0.35) bonus += 0.7;
    if (biome[i] === BIOME.DESERT || biome[i] === BIOME.ICE_CAP || biome[i] === BIOME.ALPINE) bonus -= 0.3;
    strategic[i] = bonus;
  }

  const allReach: Array<Array<[number, number]>> = new Array(villageCount);
  const uncoveredCover = new Float32Array(n);
  for (let v = 0; v < villageCount; v++) {
    const res = dijkstra(graph, 'land', [villageCells[v]], reachDays);
    const list: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      if (res.dist[i] <= reachDays + 1e-4) {
        list.push([i, res.dist[i]]);
        uncoveredCover[i] += 1;
      }
    }
    allReach[v] = list;
  }

  const covered = new Uint8Array(villageCount);
  let remaining = villageCount;
  const castleByCell = new Int32Array(n).fill(-1);
  interface CastleMeta { cell: number; cover: number; }
  const castleMeta: CastleMeta[] = [];
  for (let iter = 0; iter < villageCount + 2 && remaining > 0; iter++) {
    // Most valuable uncovered settlement is the seed of this cover step.
    let seed = -1, seedPriority = -Infinity;
    for (let v = 0; v < villageCount; v++) {
      if (covered[v]) continue;
      const p = villageScore[v] + (isTownVillage[v] ? 0.3 : 0);
      if (p > seedPriority) { seedPriority = p; seed = v; }
    }
    if (seed < 0) break;
    const seedRealm = realmOf[villageCells[seed]];
    const list = allReach[seed];
    let bestCell = -1, bestValue = -Infinity;
    for (const pass of [0, 1]) {
      for (const [cell, d] of list) {
        if (castleByCell[cell] >= 0) continue;
        if (!graph.land[cell]) continue;
        if (pass === 0 && realmOf[cell] !== seedRealm) continue;
        const value = 100 * uncoveredCover[cell] + strategic[cell] - 0.55 * d;
        if (value > bestValue || (value === bestValue && cell < bestCell)) { bestValue = value; bestCell = cell; }
      }
      if (bestCell >= 0) break;
    }
    if (bestCell < 0) { covered[seed] = 1; remaining--; continue; }

    const castleRealm = realmOf[bestCell];
    const culture = realmIdentities[castleRealm].culture;
    const castle: Settlement = {
      id: settlements.length, name: names.settlement(culture, 'castle'), kind: 'castle', cell: bestCell,
      realm: castleRealm, people: 0, note: settlementNote(bestCell, 'castle', borderFlag[bestCell] === 1),
    };
    castleByCell[bestCell] = castle.id;
    settlements.push(castle);
    indexSettlement(castle);

    const coverRes = dijkstra(graph, 'land', [bestCell], reachDays);
    let cover = 0;
    for (let w = 0; w < villageCount; w++) {
      if (covered[w]) continue;
      if (coverRes.dist[villageCells[w]] <= reachDays + 1e-4) {
        covered[w] = 1; remaining--; cover++;
        for (const [cell] of allReach[w]) uncoveredCover[cell] -= 1;
      }
    }
    castle.people = Math.round((55 + 24 * cover) / 5) * 5;
    castleMeta.push({ cell: bestCell, cover });
  }

  // --- 6. Trade network: forests rooted at market towns + a town-to-town tree --------
  const townSettlements = settlements.filter((s) => s.kind === 'town' || s.kind === 'capital');
  const townCells = townSettlements.map((s) => s.cell);
  const forest = dijkstra(graph, 'net', townCells);
  const roadEdges: number[] = [];
  const seaEdges: number[] = [];
  const edgeSeen = new Set<number>();
  const routeDegree = new Int16Array(n);
  const seaDegree = new Int16Array(n);

  const addRouteEdge = (a: number, b: number): void => {
    if (a === b || a < 0 || b < 0) return;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const key = lo * n + hi;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    const sea = graph.marine[a] === 1 || graph.marine[b] === 1 || graph.lake[a] === 1 || graph.lake[b] === 1;
    const target = sea ? seaEdges : roadEdges;
    target.push(a, b);
    routeDegree[a]++; routeDegree[b]++;
    if (sea) { seaDegree[a]++; seaDegree[b]++; }
  };
  const walkParentChain = (start: number, ownerIndex: number): void => {
    let x = start;
    let guard = 0;
    while (x >= 0 && guard++ < n) {
      if (forest.owner[x] !== ownerIndex) break;
      const p = forest.parent[x];
      if (p < 0) break;
      addRouteEdge(x, p);
      x = p;
    }
  };

  interface BoundaryEdge { cost: number; u: number; v: number; oa: number; ob: number; }
  const boundaryEdgeMap = new Map<number, BoundaryEdge>();
  for (let u = 0; u < n; u++) {
    const ou = forest.owner[u];
    if (ou < 0) continue;
    for (let k = 0; k < degree[u]; k++) {
      const v = neighbors[u * 6 + k];
      if (v <= u) continue;
      const ov = forest.owner[v];
      if (ov < 0 || ov === ou) continue;
      const c = graph.netCost[u * 6 + k];
      if (c >= INF) continue;
      const a = Math.min(ou, ov), b = Math.max(ou, ov);
      const key = a * 64 + b;
      const cost = forest.dist[u] + c + forest.dist[v];
      const prev = boundaryEdgeMap.get(key);
      if (!prev || cost < prev.cost) boundaryEdgeMap.set(key, { cost, u, v, oa: ou, ob: ov });
    }
  }
  const boundaryEdges = Array.from(boundaryEdgeMap.values()).sort((a, b) => a.cost - b.cost || a.u - b.u || a.v - b.v);
  const dsu = new Int32Array(townCells.length).fill(-1); // negative size at roots
  const find = (x: number): number => {
    let r = x;
    while (dsu[r] >= 0) r = dsu[r];
    while (x !== r) { const p = dsu[x] >= 0 ? dsu[x] : r; dsu[x] = r; x = p; }
    return r;
  };
  const union = (a: number, b: number): boolean => {
    let ra = find(a), rb = find(b);
    if (ra === rb) return false;
    if (dsu[ra] > dsu[rb]) { const t = ra; ra = rb; rb = t; }
    dsu[ra] += dsu[rb]; dsu[rb] = ra;
    return true;
  };
  for (const e of boundaryEdges) {
    if (!union(e.oa, e.ob)) continue;
    addRouteEdge(e.u, e.v);
    walkParentChain(e.u, e.oa);
    walkParentChain(e.v, e.ob);
  }
  // Every village is joined to the market town whose forest region contains it.
  for (const s of settlements) {
    if (s.kind === 'castle' || s.kind === 'town' || s.kind === 'capital') continue;
    const ownerIndex = forest.owner[s.cell];
    if (ownerIndex >= 0) walkParentChain(s.cell, ownerIndex);
  }

  // Road and sea-lane lengths from the deduplicated network.
  let roadKm = 0, seaLaneKm = 0;
  const edgeLengthKm = (a: number, b: number): number => {
    for (let k = 0; k < degree[a]; k++) if (neighbors[a * 6 + k] === b) return graph.edgeKm[a * 6 + k];
    return 0;
  };
  for (let i = 0; i < roadEdges.length; i += 2) roadKm += edgeLengthKm(roadEdges[i], roadEdges[i + 1]);
  for (let i = 0; i < seaEdges.length; i += 2) seaLaneKm += edgeLengthKm(seaEdges[i], seaEdges[i + 1]);

  // --- 7. Overland access to the nearest market town ---------------------------------
  const townLandDist = dijkstra(graph, 'land', townCells);
  const access = new Float32Array(n).fill(9.99);
  for (let i = 0; i < n; i++) {
    if (graph.land[i] && townLandDist.dist[i] < INF) access[i] = Math.min(9.99, townLandDist.dist[i]);
  }
  let accessSum = 0, accessCount = 0;
  for (const s of settlements) {
    if (s.kind !== 'village') continue;
    const d = townLandDist.dist[s.cell];
    if (d < INF) { accessSum += d; accessCount++; }
  }

  // --- 8. Realm statistics ------------------------------------------------------------
  const realmArea = new Float64Array(realmCount);
  const realmGrainTons = new Float64Array(realmCount);
  const realmHazard = new Float64Array(realmCount);
  const realmCoast = new Uint8Array(realmCount);
  const realmResource = Array.from({ length: realmCount }, () => new Float64Array(5)); // grain, timber, game, pasture, coast
  // Inhabited-biome weighting: ice caps and bare rock should not define a realm's character.
  const realmBiomeWeight = Array.from({ length: realmCount }, () => new Float64Array(BIOMES.length));
  const realmSouls = new Float64Array(realmCount);
  const realmVillages = new Int32Array(realmCount), realmTowns = new Int32Array(realmCount), realmCastles = new Int32Array(realmCount);

  for (let i = 0; i < n; i++) {
    if (!graph.land[i]) continue;
    const r = realmOf[i];
    if (r < 0 || r >= realmCount) continue;
    const areaKm2 = topology.areasSr[i] * radiusKm * radiusKm;
    realmArea[r] += areaKm2;
    realmGrainTons[r] += grain[i] * areaKm2 * 3;
    realmHazard[r] += ecology.hazard[i] * areaKm2;
    realmResource[r][0] += grain[i] * areaKm2;
    realmResource[r][1] += ecology.timber[i] * areaKm2 * 0.9;
    realmResource[r][2] += ecology.game[i] * areaKm2 * 0.55;
    realmResource[r][3] += ecology.pasture[i] * areaKm2 * 0.75;
    realmBiomeWeight[r][biome[i]] += areaKm2 * (grain[i] + 0.45 * ecology.pasture[i] + 0.2 * ecology.timber[i] + 0.1);
    if (coastal[i]) realmCoast[r] = 1;
  }

  for (const s of settlements) {
    const r = s.realm;
    if (r < 0 || r >= realmCount) continue;
    if (s.kind === 'village') { realmVillages[r]++; realmSouls[r] += s.people; }
    else if (s.kind === 'town' || s.kind === 'capital') { realmTowns[r]++; realmSouls[r] += s.people; }
    else if (s.kind === 'castle') realmCastles[r]++;
  }

  const realms: RealmInfo[] = realmIdentities.map((ident, r) => {
    const capital = settlements.find((s) => s.kind === 'capital' && s.cell === capitalCells[r]);
    let topBiome: number = BIOME.GRASSLAND, topBiomeWeight = -1;
    for (let b = 0; b < BIOMES.length; b++) {
      if (realmBiomeWeight[r][b] > topBiomeWeight) { topBiomeWeight = realmBiomeWeight[r][b]; topBiome = b; }
    }
    if (topBiomeWeight <= 0) topBiome = BIOME.GRASSLAND;
    const res = realmResource[r];
    const resNames = ['grain', 'timber', 'game & herding', 'pastoralism', 'fishing'];
    let topRes = 0;
    for (let k = 1; k < 4; k++) if (res[k] > res[topRes]) topRes = k;
    const resLabel = res[topRes] > 0 ? resNames[topRes] : 'fishing';
    const coastalWord = realmCoast[r] ? 'maritime' : 'landlocked';
    const character = `A ${coastalWord} ${biomeName(topBiome, true).toLowerCase()} realm. ${realmVillages[r]} villages and ${realmTowns[r]} market${realmTowns[r] === 1 ? '' : 's'} look to ${capital?.name ?? 'the capital'}; its wealth leans on ${resLabel}.`;
    return {
      id: r, fullName: ident.full, shortName: ident.short, kind: ident.kind, culture: ident.culture,
      color: REALM_COLORS[r % REALM_COLORS.length], capitalCell: capitalCells[r], capitalName: capital?.name ?? 'Unnamed',
      villages: realmVillages[r], towns: realmTowns[r], castles: realmCastles[r], souls: Math.round(realmSouls[r]),
      grainPerSoul: realmGrainTons[r] / Math.max(1, realmSouls[r]),
      hazard: realmHazard[r] / Math.max(1, realmArea[r]),
      character,
    };
  });

  // --- 9. Stories: conflicts read from the geography above ----------------------------
  const castleCells = settlements.filter((s) => s.kind === 'castle').map((s) => s.cell);
  const castleDistRes = castleCells.length > 0 ? dijkstra(graph, 'land', castleCells) : null;
  const distToCastle = castleDistRes ? castleDistRes.dist : new Float32Array(n).fill(INF);
  const conflicts = deriveConflicts({
    topology, planetName, graph, climate, ecology, names, settlements, realms, realmOf, grain, borders,
    borderFlag, routeDegree, seaDegree, distToCastle, settlementCell, oxDayKm, radiusKm, castleReachDays: reachDays,
  });

  const roadEdgesOut = Int32Array.from(roadEdges);
  const seaEdgesOut = Int32Array.from(seaEdges);
  const stats: CivilizationStats = {
    villages: settlements.filter((s) => s.kind === 'village').length,
    towns: settlements.filter((s) => s.kind === 'town' || s.kind === 'capital').length,
    capitals: settlements.filter((s) => s.kind === 'capital').length,
    castles: settlements.filter((s) => s.kind === 'castle').length,
    realms: realmCount,
    roadKm, seaLaneKm,
    avgVillageGapDays: gapSum / Math.max(1, villageCount),
    maxVillageGapDays: gapMax,
    avgVillageToTownDays: accessCount > 0 ? accessSum / accessCount : 0,
    totalSouls: Math.round(realmSouls.reduce((a, b) => a + b, 0)),
  };

  return {
    access, realmOf, grain, food, settlements, realms, conflicts,
    roads: roadEdgesOut, seaRoutes: seaEdgesOut, stats,
  };
}
