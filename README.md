# Meridian — World Forge

A browser-based procedural fantasy world generator that builds a planet in stages:

**Name → Tectonics → Climate → Ecology → Civilization**

Each stage has its own sliders, its own map layers and its own statistics. The point is to let geography write stories: where the grain is, where trade routes pinch, where a castle's one-day ox reach shelters a cluster of villages — and which frontiers turn that pressure into conflict.

## Run it

Requires Node.js 22 or newer (Vite 8).

```bash
npm install
npm run dev        # open the printed URL (default http://localhost:5173)
npm run build      # type-check and produce dist/
npm run preview    # serve the production build
npm run typecheck  # tsc --noEmit only
```

If port 5173 is taken, pass another one: `npm run dev -- --port 4317`.

Everything runs locally in the browser. There is no backend, no account and no network request after the page loads.

## The five stages

| Stage | Controls | What gets computed |
| --- | --- | --- |
| **01 World** | Planet name, seed + reroll, world radius, mesh detail (Low 2,562 / Medium 10,242 / High 40,962 cells) | The simulation grid and the seed everything else derives from. Defaults: radius 1,400 km, High detail. |
| **02 Tectonics** | Plates, continental crust, drift speed, drift era, collision uplift, volcanism | A port of the Unity prototype's kinematic plate simulation: persistent crust columns in rotating plate frames, continental collision impulses, orogenic uplift, volcanic arcs, trenches, subduction, spherical rasterization and gap-filling new ocean. |
| **03 Climate** | Greenhouse warmth, axial tilt, ocean moisture, orographic rain, sea level | Latitude/tilt temperature with a lapse rate, three-cell prevailing winds, iterated upwind moisture advection, rain shadows, biome classification, steepest-descent flow routing, rivers and lakes. |
| **04 Ecology** | Flora abundance, domesticable species, megafauna, wild hazards | Per-cell potentials for forest, pasture, grain, timber, game, herbs, draught animals and wilderness danger; plus an eight-entry field guide of keystone flora and fauna named after the roles they play. |
| **05 Civilization** | Ox-day distance, castle reach, settlement density, realms | Villages sited around grain and fresh water, market towns by centrality, capitals and realms by road-and-sea travel time, castles covering every settlement within reach, roads and sea lanes, grain and travel-time maps, and six kinds of story hook derived from measured geography. |

### What the Civilization stage actually does

1. **Land and food.** Food potential combines grain (boosted on river floodplains), pasture, game and fishing. Site score adds water access, flatness, draught animals and subtracts wilderness danger.
2. **Villages need neighbours.** Candidate sites are accepted in score order. Ordinary villages must be at least `0.62 / √density` and at most `1.6 / √density` ox-days from an existing village, so they form cooperating clusters instead of lonely dots. A small number of extra "seed" villages (at most 12% of the target) can start new clusters farther out. On coarse meshes where one hex is already wider than the ideal gap, the gap thresholds stretch to the grid spacing.
3. **Market towns.** Villages are scored for centrality (weighted village count within four ox-days), local grain, water access, flatness and safety. Towns are chosen highest-first with a minimum spacing, with relaxed passes if the target count is not reached.
4. **Capitals and realms.** Capitals are spread across the best towns. Every cell is assigned to the capital quickest to reach through the road-and-sea network (multi-source Dijkstra). Cultures give each realm its own phoneme set for realm, town, village and castle names.
5. **Castles and the ox-day reach.** For every settlement we compute its land-only reachable set within `castleReachDays`. A greedy set-cover then places castles where they shelter the most uncovered settlements, preferring towns, capitals, borders, river crossings and high ground. At the default 26 km ox-day and 1.0-day reach, a castle shelters roughly two settlements; raise the reach and the castle count falls.
6. **Trade network.** A multi-source Dijkstra from market towns builds a forest rooted at each town. Boundary edges between town regions feed a Kruskal minimum spanning tree, giving trunk roads and sea lanes; each village's parent chain gives its road to market. Lakes are passable by boat so lake islands are not cut off.
7. **Travel time.** A separate land-only multi-source Dijkstra computes overland ox-days to the nearest market town for the Travel time layer.
8. **Stories from the map.** Conflicts are not hand-written strings bolted on top; each one is selected from measured quantities and cites them:
   - **Grain frontier** — richest grain land on a shared realm border.
   - **Chokepoint** — market town with the highest road + sea lane convergence.
   - **Raid pressure** — largest grain-per-soul gap between neighbours (plus a bread-price story for a single realm).
   - **Wild frontier** — high danger country near hamlets and still within reach of a garrison.
   - **River dispute** — highest-catchment border river whose headwaters lie upstream in another realm.
   - **Port league** — harbour town where the most sea lanes meet, caught between its crown and outside markets.

Click any flashpoint to fly the camera to its location. Clicking a realm switches to the Realms layer and flies to its capital. **Export atlas** downloads a Markdown chronicle of the world, its species, realms and flashpoints.

## Map controls

- Drag to orbit, scroll / pinch to zoom. The camera resumes its slow drift after a few seconds of inactivity.
- The **Relief** control exaggerates vertical relief (visual only).
- Use layer tabs to switch maps; each layer updates the legend in the lower-left corner.
- The reset-view button (top right) returns the globe home.
- Back/Next are cached: going back does not recompute anything. Changing name only invalidates ecology and civilization; changing radius only invalidates civilization; changing a slider invalidates that stage and everything downstream.

## Architecture — where to debug what

```
src/
  main.ts                    UI state machine, worker orchestration, DOM rendering
  export.ts                  Markdown atlas export
  styles.css                 theme + responsive layout
  workers/
    sim.worker.ts            runs stages off the main thread; cumulative cache keys
  sim/
    params.ts                WorldParams + defaults
    protocol.ts              request/response and view types shared with the worker
    core/
      topology.ts            dual icosphere hex graph (framework-free)
      rng.ts                 deterministic PRNG helpers
      naming.ts              cultures, place/realm/species names, role notes
    data/
      biomes.ts              biome IDs, colours, display names
    stages/
      shared/math.ts         clamp/lerp helpers
      tectonics/index.ts     Stage 1: TectonicSimulation + runTectonics
      climate/index.ts       Stage 2: runClimate
      ecology/index.ts       Stage 3: runEcology
      civilization/
        graph.ts             terrain/sea edge costs + typed-array Dijkstra
        index.ts             settlements → towns → realms → castles → routes
        conflicts.ts         story selection from computed geography
        types.ts             civilization result types
  render/
    PlanetRenderer.ts        Three.js WebGPURenderer scene, tile mesh, ribbons, markers, labels, camera
    palettes.ts              colour ramps and conversions
    layers.ts                layer tabs and legends metadata
  ui/
    stageConfig.ts           stage copy and slider specs
    icons.ts                 inline SVG icon set
```

**Rules that keep stages separable:**

- A stage module imports only core/data/earlier stage result types — never the DOM, Three.js, or the renderer.
- Each stage is a pure function from typed inputs to a plain result object made of typed arrays and small serializable records.
- The worker owns all simulation state and caches results by cumulative parameter keys. It invalidates from the first changed stage downward and sends back plain view objects.
- `PlanetRenderer` only consumes view objects. It never imports a simulation stage.
- To debug a stage in isolation, call it directly in Node (the project includes `tsx` for development):

```ts
import { buildTopology } from './src/sim/core/topology';
import { runTectonics } from './src/sim/stages/tectonics';
import { runClimate } from './src/sim/stages/climate';
import { runEcology } from './src/sim/stages/ecology';
import { runCivilization } from './src/sim/stages/civilization';

const topo = buildTopology(6);
const tect = runTectonics(topo, { plates: 9, continentalRatio: 0.38, driftSpeed: 1, eraMyr: 22, uplift: 1, volcanism: 1 }, 48217);
const clim = runClimate(topo, 1400, tect.elevation, { greenhouseC: 0, axialTiltDeg: 23.5, oceanMoisture: 1, orographic: 1, seaLevelKm: 0 });
// ...runEcology, runCivilization
```

## WebGPU, workers and performance

- **Rendering** uses `three/webgpu` (`WebGPURenderer`). It renders on WebGPU when an adapter is available and automatically falls back to its own WebGL 2 backend when it is not. The top-right status pill reports which backend is active (`WEBGPU · WORKER` or `WEBGL 2 · WORKER`). The atmosphere is a small TSL fresnel shader, so the same node material runs on either backend.
- **Simulation** runs in a module Web Worker, not on the GPU. The heavy parts are irregular graph operations on 2.5k–41k cells: neighbour walks, flood fills, priority queues, sorting, connected components, greedy set cover. Those are awkward to express as GPU dispatches, and at this data size the transfer/synchronisation overhead would outweigh the gain. Moving the math off the main thread removes UI jank and is simpler to debug; a WebGPU compute port is an option if the grid grows by another order of magnitude.
- **Render-side GPU work** is already substantial: one indexed tile mesh with vertex-colour layers, ribbon meshes for borders, rivers, roads and sea lanes, instanced markers, additive atmosphere, and DOM labels projected and collision-filtered every frame.

Indicative timings on the development machine (Chrome, High detail, 40,962 cells, defaults): tectonics ≈ 1.3–1.8 s, climate ≈ 0.1–0.2 s, ecology ≈ 0.01 s, civilization ≈ 0.2–0.3 s. The worker returns progress labels so the globe keeps orbiting under the loading card.

## Deliberate simplifications

- **Tectonics** remains a bounded kinematic/relaxation model, not a mantle convection solver. Two tunings differ from the Unity prototype so short eras produce visible ranges: stronger collision uplift (`0.13` vs `0.045`, erosion `0.01`), a share of subduction volcanism on continental arcs, and a larger sub-step (`0.35` of a cell edge vs `0.2`). The original prototype lives at `E:\DevProjects\legions\WorldGen\Assets`.
- **Climate** uses a three-band prevailing wind field, upwind neighbour advection and orographic + latitudinal rainfall. It captures rain shadows, desert belts and continental dryness, but it is not a general circulation model.
- **Hydrology** routes flow to the steepest lower neighbour; inland sinks with enough catchment become lakes. There is no depression filling or sediment transport.
- **Settlements** are a readable heuristic, not an agent-based demographic simulation. Population figures are relative estimates scaled from settlement size and local food potential.
- **Planet scale** is deliberately compact by default (1,400 km radius) so one hex is roughly one ox-day wide on High detail and the castle-reach mechanic is meaningful at the default 26 km ox-day. Raising the radius stretches travel distances; use a higher castle reach or ox-day to compensate.

## Extending it

- **Add a slider:** add a field to a params interface in `sim/stages/<stage>/index.ts`, add to `WorldParams`/`DEFAULT_PARAMS` in `sim/params.ts`, add a `SliderSpec` in `ui/stageConfig.ts`, and use it in the stage. The worker key builder automatically includes the stage params object.
- **Add a map layer:** add a `LayerDef` (label + legend) in `render/layers.ts`, implement its colour function in `PlanetRenderer.colorFunctionFor`, and optionally adjust ribbons/markers for that layer in `updateDecor`/`updateMarkers`.
- **Add a stage:** create `sim/stages/<name>/index.ts`, extend `StageId`/`ViewMap` in `sim/protocol.ts`, add the worker branch, then mirror it in `STAGE_META`, `SLIDERS`, `STEP_NAMES`, and `PlanetRenderer`.
- **Add a story type:** implement a new block in `sim/stages/civilization/conflicts.ts` that selects a place from computed arrays and emits a `Conflict`; add its icon mapping in `ui/icons.ts`.
