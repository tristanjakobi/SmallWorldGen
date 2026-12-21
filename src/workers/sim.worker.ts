/// <reference lib="webworker" />
/**
 * Simulation worker. All heavy math happens here, off the main thread, so the
 * globe keeps orbiting while plates drift, rain falls and villages are sited.
 */
import { buildTopology, subdivisionsForDetail, type Topology } from '../sim/core/topology';
import { hashString } from '../sim/core/rng';
import type { WorldParams } from '../sim/params';
import type {
  DoneMessage, ErrorMessage, ProgressMessage, RunRequestMessage, StageId, StageView, ViewMap, WorkerRequest, WorkerResponse,
} from '../sim/protocol';
import { runTectonics, type TectonicsResult } from '../sim/stages/tectonics';
import { runClimate, type ClimateResult } from '../sim/stages/climate';
import { runEcology, type EcologyResult } from '../sim/stages/ecology';
import { runCivilization, type CivilizationResult } from '../sim/stages/civilization';

interface Cache {
  tectonics?: TectonicsResult;
  climate?: ClimateResult;
  ecology?: EcologyResult;
  civilization?: CivilizationResult;
}

let topology: Topology | null = null;
let topologyKey = '';
let cache: Cache = {};
let keys: Record<StageId, string | null> = { 1: null, 2: null, 3: null, 4: null };

/** Cumulative cache keys: each stage depends on every stage before it. */
function buildKeys(params: WorldParams): Record<StageId, string> {
  const id = params.identity;
  const name = id.name.trim().toLowerCase();
  const k1 = JSON.stringify(['tect', id.detail, id.seed, params.tectonics]);
  const k2 = JSON.stringify(['clim', k1, params.climate]);
  // Species names depend on planet name; terrain does not. That is why the name first
  // appears in stage 3's key.
  const k3 = JSON.stringify(['eco', k2, name, params.ecology]);
  const k4 = JSON.stringify(['civ', k3, id.radiusKm, params.civilization]);
  return { 1: k1, 2: k2, 3: k3, 4: k4 };
}

function post(message: WorkerResponse): void {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(message);
}

function progress(requestId: number, stage: StageId, label: string): void {
  const msg: ProgressMessage = { type: 'progress', requestId, stage, label };
  post(msg);
}

function toTectonicsView(t: TectonicsResult): StageView {
  return {
    stage: 1, elapsedMyr: t.elapsedMyr, elevation: t.elevation, plate: t.plate, continental: t.continental,
    boundary: t.boundary, age: t.age, plateInfo: t.plateInfo, stats: t.stats,
  };
}

function toClimateView(c: ClimateResult): StageView {
  return {
    stage: 2, elevRel: c.elevRel, temperature: c.temperature, precipitation: c.precipitation, biome: c.biome,
    lake: c.lake, river: c.river, flowTo: c.flowTo, flowAreaKm2: c.flowAreaKm2, stats: c.stats,
  };
}

function toEcologyView(e: EcologyResult): StageView {
  return {
    stage: 3, flora: e.flora, fauna: e.fauna, wealth: e.wealth, peril: e.peril, forest: e.forest,
    hazard: e.hazard, species: e.species, stats: e.stats,
  };
}

function toCivilizationView(c: CivilizationResult): StageView {
  return {
    stage: 4, access: c.access, realmOf: c.realmOf, grain: c.grain, settlements: c.settlements,
    realms: c.realms, conflicts: c.conflicts, roads: c.roads, seaRoutes: c.seaRoutes, stats: c.stats,
  };
}

function handleRun(msg: RunRequestMessage): void {
  const { requestId, target, params } = msg;
  let lastStage: StageId = 1;
  try {
    const wanted = buildKeys(params);
    let dirtyFrom: StageId = target as StageId;
    let foundDirty = false;
    for (let s = 1 as StageId; s <= target; s = (s + 1) as StageId) {
      if (!foundDirty && keys[s] !== wanted[s]) { dirtyFrom = s; foundDirty = true; }
    }
    if (!foundDirty) {
      // Everything needed is already cached. Re-send the cached views anyway (cheap,
      // structured-cloned) so the main thread can recover if it dropped one.
      const cachedViews: ViewMap = {};
      if (cache.tectonics) cachedViews[1] = toTectonicsView(cache.tectonics);
      if (target >= 2 && cache.climate) cachedViews[2] = toClimateView(cache.climate);
      if (target >= 3 && cache.ecology) cachedViews[3] = toEcologyView(cache.ecology);
      if (target >= 4 && cache.civilization) cachedViews[4] = toCivilizationView(cache.civilization);
      const done: DoneMessage = { type: 'done', requestId, target, dirtyFrom: null, views: cachedViews, timings: {} };
      post(done);
      return;
    }

    // Invalidate this stage and everything downstream.
    for (let s = dirtyFrom; s <= 4; s = (s + 1) as StageId) {
      keys[s] = null;
      if (s === 1) cache.tectonics = undefined;
      else if (s === 2) cache.climate = undefined;
      else if (s === 3) cache.ecology = undefined;
      else cache.civilization = undefined;
    }

    const id = params.identity;
    const wantTopology = `${subdivisionsForDetail(id.detail)}`;
    if (!topology || topologyKey !== wantTopology) {
      topology = buildTopology(subdivisionsForDetail(id.detail));
      topologyKey = wantTopology;
      // Topology never changes without invalidating stage 1+, which is handled by keys.
    }
    const topo = topology;
    const nameSeed = hashString('names', hashString(id.name.toLowerCase().trim() || 'unnamed', id.seed));
    const views: ViewMap = {};
    const timings: Partial<Record<StageId, number>> = {};

    for (let s = dirtyFrom; s <= target; s = (s + 1) as StageId) {
      lastStage = s;
      const t0 = performance.now();
      if (s === 1) {
        progress(requestId, 1, 'Rifting plates and raising mountains');
        cache.tectonics = runTectonics(topo, params.tectonics, id.seed);
        keys[1] = wanted[1];
        views[1] = toTectonicsView(cache.tectonics);
      } else if (s === 2) {
        if (!cache.tectonics) throw new Error('Tectonics result missing before climate.');
        progress(requestId, 2, 'Carving winds, rain and rivers');
        cache.climate = runClimate(topo, id.radiusKm, cache.tectonics.elevation, params.climate);
        keys[2] = wanted[2];
        views[2] = toClimateView(cache.climate);
      } else if (s === 3) {
        if (!cache.climate) throw new Error('Climate result missing before ecology.');
        progress(requestId, 3, 'Seeding forests, grasses and beasts');
        cache.ecology = runEcology(topo, cache.climate, params.ecology, nameSeed);
        keys[3] = wanted[3];
        views[3] = toEcologyView(cache.ecology);
      } else {
        if (!cache.climate || !cache.ecology) throw new Error('Earlier stages missing before civilisation.');
        progress(requestId, 4, 'Siting villages, castles and trade routes');
        cache.civilization = runCivilization(
          topo, id.radiusKm, id.name.trim() || 'Unnamed', id.seed, cache.climate, cache.ecology, params.civilization,
        );
        keys[4] = wanted[4];
        views[4] = toCivilizationView(cache.civilization);
      }
      timings[s] = performance.now() - t0;
    }

    const done: DoneMessage = { type: 'done', requestId, target, dirtyFrom, views, timings };
    post(done);
  } catch (error) {
    const err: ErrorMessage = {
      type: 'error', requestId, stage: lastStage,
      message: error instanceof Error ? error.message : String(error),
    };
    post(err);
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'run') handleRun(msg);
  else if (msg.type === 'reset') {
    cache = {};
    keys = { 1: null, 2: null, 3: null, 4: null };
  }
};
