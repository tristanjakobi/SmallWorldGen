import '@fontsource-variable/fraunces/index.css';
import '@fontsource-variable/fraunces/wght-italic.css';
import '@fontsource-variable/manrope/index.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';

import { PlanetRenderer } from './render/PlanetRenderer';
import { legendFor, layersFor, type LegendDef, type StageNumber } from './render/layers';
import { buildAtlasMarkdown } from './export';
import { DEFAULT_PARAMS, cloneParams, type WorldParams } from './sim/params';
import {
  DETAIL_LEVELS, buildTopology, subdivisionsForDetail, type DetailLevel, type Topology,
} from './sim/core/topology';
import {
  STAGE_LABELS, type ClimateView, type CivilizationView, type DoneMessage, type EcologyView, type ErrorMessage,
  type ProgressMessage, type RunRequestMessage, type StageId, type StageView, type TectonicsView, type ViewMap,
  type WorkerRequest, type WorkerResponse,
} from './sim/protocol';
import { BIOMES, isLandBiome } from './sim/data/biomes';
import { clamp01 } from './sim/stages/shared/math';
import {
  RADIUS_SPEC, SLIDERS, STAGE_META, STEP_NAMES, fmtInt, sectionForStep, sliderSpec, slugify, type SliderSpec,
} from './ui/stageConfig';
import { conflictIconName, icon } from './ui/icons';

// ---------------------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------------------

const $id = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const els = {
  stepper: $id<HTMLElement>('stepper'),
  brandBtn: $id<HTMLButtonElement>('brandBtn'),
  resetViewBtn: $id<HTMLButtonElement>('resetViewBtn'),
  backendPill: $id<HTMLElement>('backendPill'),
  backendLabel: $id<HTMLElement>('backendLabel'),
  globeHost: $id<HTMLElement>('globeHost'),
  labelHost: $id<HTMLElement>('labelHost'),
  layerSwitch: $id<HTMLElement>('layerSwitch'),
  planetTagName: $id<HTMLElement>('planetTagName'),
  legend: $id<HTMLElement>('legend'),
  reliefSlider: $id<HTMLInputElement>('reliefSlider'),
  reliefValue: $id<HTMLOutputElement>('reliefValue'),
  loadingOverlay: $id<HTMLElement>('loadingOverlay'),
  loadingStage: $id<HTMLElement>('loadingStage'),
  loadingLabel: $id<HTMLElement>('loadingLabel'),
  errorBanner: $id<HTMLElement>('errorBanner'),
  errorText: $id<HTMLElement>('errorText'),
  errorClose: $id<HTMLButtonElement>('errorClose'),
  stageEyebrow: $id<HTMLElement>('stageEyebrow'),
  stageTitle: $id<HTMLElement>('stageTitle'),
  stageLead: $id<HTMLElement>('stageLead'),
  stageControls: $id<HTMLElement>('stageControls'),
  resultArea: $id<HTMLElement>('resultArea'),
  panelFooter: $id<HTMLElement>('panelFooter'),
  panelScroll: $id<HTMLElement>('panelScroll'),
};

// ---------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------

let params: WorldParams = cloneParams(DEFAULT_PARAMS);
let step = 0; // 0 = identity, 1..4 = computed stages
let views: ViewMap = {};
const activeLayer: Record<StageNumber, string> = { 1: 'elevation', 2: 'biomes', 3: 'living', 4: 'settlements' };
let selectedConflict: number | null = null;
let resultTab: 'flashpoints' | 'realms' = 'flashpoints';
let relief = 1.0;

let worker: Worker | null = null;
let renderer: PlanetRenderer | null = null;
let rendererReady = false;
let busy = false;
let queuedTarget: StageId | null = null;
let activeRequestId = 0;
let dataEpoch = 0;
let activeEpoch = 0;
let runTimer: number | undefined;
let errorTimer: number | undefined;

const topologyCache = new Map<number, Topology>();

const LOADING_IDLE_LABEL: Record<StageId, string> = {
  1: 'Reading the deep crust…',
  2: 'Listening for the winds…',
  3: 'Counting what can grow…',
  4: 'Drawing the first borders…',
};

// ---------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function hasName(): boolean {
  return params.identity.name.trim().length > 0;
}

function stageNumber(): StageNumber {
  return Math.max(1, Math.min(4, step)) as StageNumber;
}

function currentLayer(): string {
  const layers = layersFor(stageNumber());
  const active = activeLayer[stageNumber()];
  if (!active || !layers.some((l) => l.id === active)) {
    activeLayer[stageNumber()] = layers[0].id;
  }
  return activeLayer[stageNumber()];
}

function topologyFor(detail: DetailLevel): Topology {
  const sub = subdivisionsForDetail(detail);
  let topo = topologyCache.get(sub);
  if (!topo) {
    topo = buildTopology(sub);
    topologyCache.set(sub, topo);
  }
  return topo;
}

function cancelScheduledRun(): void {
  if (runTimer !== undefined) {
    window.clearTimeout(runTimer);
    runTimer = undefined;
  }
}

function invalidateFrom(stage: StageId): void {
  dataEpoch++;
  for (let s = stage; s <= 4; s++) delete views[s as StageId];
  if (stage <= 4 && step === 4) selectedConflict = null;
}

// ---------------------------------------------------------------------------------------
// Worker orchestration
// ---------------------------------------------------------------------------------------

function initWorker(): void {
  worker = new Worker(new URL('./workers/sim.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => handleWorkerMessage(event.data);
  worker.onerror = (event) => {
    busy = false;
    queuedTarget = null;
    hideLoading();
    updateBusyUI();
    showError(event.message || 'The simulation worker stopped unexpectedly.');
  };
}

function handleWorkerMessage(msg: WorkerResponse): void {
  if (msg.type === 'progress') { onProgress(msg); return; }
  if (msg.type === 'done') { onDone(msg); return; }
  onWorkerError(msg);
}

function onProgress(msg: ProgressMessage): void {
  if (msg.requestId !== activeRequestId || !busy) return;
  els.loadingOverlay.hidden = false;
  els.loadingStage.textContent = STAGE_LABELS[msg.stage];
  els.loadingLabel.textContent = msg.label;
}

function startRequest(target: StageId): void {
  if (!worker) return;
  if (busy) { queuedTarget = target; return; }
  if (!hasName()) return;
  cancelScheduledRun();
  busy = true;
  queuedTarget = null;
  activeRequestId++;
  activeEpoch = dataEpoch;
  showLoading(target);
  updateBusyUI();
  const req: RunRequestMessage = { type: 'run', requestId: activeRequestId, target, params: cloneParams(params) };
  worker.postMessage(req);
}

function scheduleRun(target: StageId, delay: number): void {
  if (!hasName()) return;
  if (runTimer !== undefined) window.clearTimeout(runTimer);
  runTimer = window.setTimeout(() => {
    runTimer = undefined;
    if (step !== target) return;
    if (!hasName()) return;
    startRequest(target);
  }, delay);
}

function onDone(msg: DoneMessage): void {
  if (msg.requestId !== activeRequestId) return;
  busy = false;

  // The user changed a slider (or pressed Next) while this run was in flight, so
  // these results no longer describe `params`. Drop them and run what is needed.
  if (activeEpoch !== dataEpoch) {
    hideLoading();
    updateBusyUI();
    const queued = queuedTarget;
    queuedTarget = null;
    if (queued !== null && step > 0) {
      startRequest(queued);
    } else if (runTimer === undefined && step > 0 && !views[step as StageId]) {
      scheduleRun(step as StageId, 20);
    }
    return;
  }

  queuedTarget = null;
  hideLoading();

  const dirtyFrom = msg.dirtyFrom;
  if (dirtyFrom !== null) {
    for (let s = dirtyFrom; s <= 4; s++) delete views[s as StageId];
    selectedConflict = null;
  }
  for (const key of Object.keys(msg.views)) {
    const s = Number(key) as StageId;
    const view = msg.views[s];
    if (view) views[s] = view;
  }
  if (step === 4) {
    const civ = views[4] as CivilizationView | undefined;
    if (civ && (selectedConflict === null || !civ.conflicts.some((c) => c.id === selectedConflict))) {
      selectedConflict = civ.conflicts[0]?.id ?? null;
    }
  }

  renderResults();
  renderStepper();
  syncRenderer();
  updateBusyUI();
}

function onWorkerError(msg: ErrorMessage): void {
  if (msg.requestId !== activeRequestId) return;
  busy = false;
  queuedTarget = null;
  hideLoading();
  updateBusyUI();
  showError(msg.message);
}

// ---------------------------------------------------------------------------------------
// Loading overlay, errors, busy UI
// ---------------------------------------------------------------------------------------

function showLoading(target: StageId): void {
  els.loadingStage.textContent = STAGE_LABELS[target];
  els.loadingLabel.textContent = LOADING_IDLE_LABEL[target];
  els.loadingOverlay.hidden = false;
}

function hideLoading(): void {
  els.loadingOverlay.hidden = true;
}

function showError(message: string): void {
  els.errorText.textContent = message;
  els.errorBanner.hidden = false;
  if (errorTimer !== undefined) window.clearTimeout(errorTimer);
  errorTimer = window.setTimeout(() => { els.errorBanner.hidden = true; }, 10000);
}

function hideError(): void {
  els.errorBanner.hidden = true;
  if (errorTimer !== undefined) { window.clearTimeout(errorTimer); errorTimer = undefined; }
}

function updateBusyUI(): void {
  const nextBtn = document.getElementById('nextBtn') as HTMLButtonElement | null;
  const exportBtn = document.getElementById('exportBtn') as HTMLButtonElement | null;
  const backBtn = document.getElementById('backBtn') as HTMLButtonElement | null;
  const startOverBtn = document.getElementById('startOverBtn') as HTMLButtonElement | null;
  if (nextBtn) {
    nextBtn.disabled = busy || (step === 0 && !hasName());
    const lbl = nextBtn.querySelector('[data-btn-label]');
    if (lbl) lbl.textContent = busy ? 'Shaping…' : (nextBtn.dataset.label ?? '');
    nextBtn.classList.toggle('is-busy', busy);
  }
  if (exportBtn) {
    exportBtn.disabled = busy;
    const lbl = exportBtn.querySelector('[data-btn-label]');
    if (lbl && !exportBtn.dataset.flash) lbl.textContent = exportBtn.dataset.label ?? '';
  }
  if (backBtn) backBtn.disabled = busy;
  if (startOverBtn) startOverBtn.disabled = busy;
}

// ---------------------------------------------------------------------------------------
// Panel: header, controls, footer
// ---------------------------------------------------------------------------------------

function renderStepper(): void {
  const nameOk = hasName();
  els.stepper.innerHTML = STEP_NAMES.map((name, i) => {
    const cls = `step${i === step ? ' is-active' : ''}${i < step ? ' is-past' : ''}`;
    const disabled = i > 0 && !nameOk;
    return `<button type="button" class="${cls}" data-step="${i}" ${disabled ? 'aria-disabled="true"' : ''} title="${escapeHtml(name)}"><span class="step-num">${String(i + 1).padStart(2, '0')}</span><span class="step-label">${escapeHtml(name)}</span></button>`;
  }).join('');
}

function renderStageHeader(): void {
  const meta = STAGE_META[step];
  els.stageEyebrow.textContent = meta.eyebrow;
  els.stageTitle.innerHTML = meta.titleHtml;
  els.stageLead.textContent = meta.lead;
}

function renderPlanetTag(): void {
  const name = params.identity.name.trim();
  els.planetTagName.textContent = name || 'Unnamed world';
  els.planetTagName.classList.toggle('is-empty', !name);
}

function sliderRowHtml(section: string, spec: SliderSpec, actual: number): string {
  const ui = Math.round((actual / spec.scale) * 1e6) / 1e6;
  const pct = clamp01((ui - spec.min) / (spec.max - spec.min)) * 100;
  const id = `slider-${section}-${spec.key}`;
  const titleAttr = spec.title ? ` title="${escapeHtml(spec.title)}"` : '';
  return `<div class="slider-row">
    <div class="slider-head"><label for="${id}"${titleAttr}>${escapeHtml(spec.label)}</label><output id="${id}-out">${escapeHtml(spec.format(actual, ui))}</output></div>
    <input class="slider-input" id="${id}" type="range" data-section="${section}" data-key="${spec.key}" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${ui}" style="--pct:${pct.toFixed(2)}%" aria-label="${escapeHtml(spec.label)}"${titleAttr}>
  </div>`;
}

function renderControls(): void {
  if (step === 0) {
    const id = params.identity;
    const detailButtons = (Object.keys(DETAIL_LEVELS) as DetailLevel[]).map((key) => {
      const d = DETAIL_LEVELS[key];
      return `<button type="button" class="detail-btn${id.detail === key ? ' is-active' : ''}" data-detail="${key}" aria-pressed="${id.detail === key}"><b>${d.label}</b><small>${d.hint}</small></button>`;
    }).join('');
    els.stageControls.innerHTML = `<div class="identity-form">
      <label class="name-field" for="planetNameInput">
        <span class="field-label">Planet name</span>
        <input id="planetNameInput" class="name-input" type="text" data-role="name" maxlength="28" placeholder="e.g. Aurelia" value="${escapeHtml(id.name)}" autocomplete="off" autocapitalize="words" spellcheck="false" />
      </label>
      <div class="seed-field">
        <label class="field-label" for="seedInput">World seed</label>
        <div class="seed-wrap">
          <input id="seedInput" class="seed-input" type="number" data-role="seed" inputmode="numeric" min="0" max="999999999" value="${id.seed}" aria-label="World seed" />
          <button class="reroll-btn" type="button" data-action="reroll" title="Roll a new seed" aria-label="Roll a new seed">${icon('dice', 16)}</button>
        </div>
      </div>
      <div class="slider-row">
        ${sliderRowHtml('identity', RADIUS_SPEC, id.radiusKm)}
      </div>
      <div class="detail-field">
        <span class="field-label">Mesh detail</span>
        <div class="detail-segment" role="group" aria-label="Mesh detail">${detailButtons}</div>
      </div>
      <p class="origin-note">${icon('spark', 14)}<span><b>A world from first principles.</b> Tectonics, climate, ecology and civilization are simulated in your browser — nothing is uploaded.</span></p>
    </div>`;
    return;
  }
  const section = String(sectionForStep(step));
  const specs = SLIDERS[step] ?? [];
  const values = params[section as keyof WorldParams] as unknown as Record<string, number>;
  els.stageControls.innerHTML = `<div class="slider-list">${specs.map((spec) => sliderRowHtml(section, spec, values[spec.key])).join('')}</div>`;
}

function renderFooter(): void {
  const meta = STAGE_META[step];
  if (step === 0) {
    els.panelFooter.innerHTML = `<div class="footer-row"><button class="btn btn-primary" id="nextBtn" type="button" data-label="${escapeHtml(meta.nextLabel)}"><span data-btn-label>${escapeHtml(meta.nextLabel)}</span>${icon('arrow-right', 16)}</button></div>
      <p class="footer-note">No account, no upload — your world stays in this browser tab.</p>`;
  } else if (step < 4) {
    els.panelFooter.innerHTML = `<div class="footer-row">
      <button class="btn btn-ghost" id="backBtn" type="button">${icon('arrow-left', 15)}<span>Back</span></button>
      <button class="btn btn-primary" id="nextBtn" type="button" data-label="${escapeHtml(meta.nextLabel)}"><span data-btn-label>${escapeHtml(meta.nextLabel)}</span>${icon('arrow-right', 16)}</button>
    </div>`;
  } else {
    els.panelFooter.innerHTML = `<div class="footer-row">
      <button class="btn btn-ghost" id="backBtn" type="button">${icon('arrow-left', 15)}<span>Back</span></button>
      <button class="btn btn-primary" id="exportBtn" type="button" data-label="Export atlas">${icon('download', 15)}<span data-btn-label>Export atlas</span></button>
    </div>
    <button class="link-btn" id="startOverBtn" type="button">Start a new world</button>`;
  }
  updateBusyUI();
}

// ---------------------------------------------------------------------------------------
// Viewport overlays: layer switch, legend
// ---------------------------------------------------------------------------------------

function renderLayers(): void {
  if (step === 0) {
    els.layerSwitch.innerHTML = '';
    els.layerSwitch.hidden = true;
    return;
  }
  els.layerSwitch.hidden = false;
  const layers = layersFor(stageNumber());
  const active = currentLayer();
  els.layerSwitch.innerHTML = layers.map((l) =>
    `<button type="button" class="layer-chip${l.id === active ? ' is-active' : ''}" role="tab" aria-selected="${l.id === active}" data-layer="${l.id}">${escapeHtml(l.label)}</button>`,
  ).join('');
}

function renderLegend(): void {
  if (step === 0) {
    els.legend.hidden = true;
    els.legend.innerHTML = '';
    return;
  }
  const legend: LegendDef | null = legendFor(stageNumber(), currentLayer());
  if (!legend) { els.legend.hidden = true; return; }
  els.legend.hidden = false;
  let body = '';
  if (legend.kind === 'ramp' && legend.colors) {
    body = `<div class="legend-bar" style="background:linear-gradient(90deg, ${legend.colors.join(', ')})"></div>
      <div class="legend-labels">${(legend.labels ?? []).map((l) => `<span>${escapeHtml(l)}</span>`).join('')}</div>`;
  } else if (legend.kind === 'swatches' && legend.items) {
    body = `<div class="legend-items">${legend.items.map((it) => `<span class="legend-item"><i class="legend-swatch" style="background:${it.color}"></i>${escapeHtml(it.label)}</span>`).join('')}</div>`;
  } else if (legend.kind === 'markers' && legend.items) {
    body = `<div class="legend-items">${legend.items.map((it) => `<span class="legend-item"><i class="legend-shape legend-shape--${it.shape ?? 'dot'}" style="--sw:${it.color}"></i>${escapeHtml(it.label)}</span>`).join('')}</div>`;
  } else {
    body = `<p class="legend-text">${escapeHtml(legend.text ?? '')}</p>`;
  }
  els.legend.innerHTML = `<div class="legend-title">${escapeHtml(legend.title)}</div>${body}`;
}

// ---------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------

function skeletonHtml(note = 'Recalculating from the new recipe…'): string {
  return `<div class="result-skeleton">
    <div class="skeleton-grid"><div class="skeleton-block"></div><div class="skeleton-block"></div><div class="skeleton-block"></div></div>
    <div class="skeleton-line"></div><div class="skeleton-line short"></div>
    <div class="skeleton-note">${escapeHtml(note)}</div>
  </div>`;
}

function statHtml(label: string, value: string, unit = ''): string {
  return `<div class="stat"><span class="stat-label">${escapeHtml(label)}</span><span class="stat-value">${escapeHtml(value)}${unit ? `<small>${escapeHtml(unit)}</small>` : ''}</span></div>`;
}

function biomeRgb(id: number): string {
  const b = BIOMES[id] ?? BIOMES[0];
  return `rgb(${b.color[0]}, ${b.color[1]}, ${b.color[2]})`;
}

function tectonicsResults(view: TectonicsView): string {
  const s = view.stats;
  return `<div class="stat-grid cols-3">
      ${statHtml('Land', String(Math.round(s.landFraction * 100)), '%')}
      ${statHtml('Highest summit', Math.max(0, s.peakKm).toFixed(1), 'km')}
      ${statHtml('Plates', String(s.plates))}
    </div>
    <div class="result-meta">
      <span>${view.elapsedMyr.toFixed(1)} Myr elapsed</span>
      <span>${fmtInt(s.boundaryCells)} boundary cells</span>
      <span>mean ocean crust ${s.meanCrustAgeMyr.toFixed(0)} Myr</span>
    </div>`;
}

function climateResults(view: ClimateView): string {
  const s = view.stats;
  const land = s.biomeShares.filter((b) => b.share > 0 && isLandBiome(b.biome));
  const landTotal = land.reduce((a, b) => a + b.share, 0) || 1;
  const top = land.slice(0, 5).map((b) => ({ biome: b.biome as number, share: b.share }));
  const rest = land.slice(5).reduce((a, b) => a + b.share, 0);
  if (rest > 0.002) top.push({ biome: -1, share: rest });
  const strip = top.map((b) => `<i style="width:${((b.share / landTotal) * 100).toFixed(2)}%;background:${b.biome >= 0 ? biomeRgb(b.biome) : '#6e7c78'}" title="${b.biome >= 0 ? escapeHtml(BIOMES[b.biome].name) : 'Other'}"></i>`).join('');
  const legend = top.slice(0, 5).map((b) => `<span><i style="background:${b.biome >= 0 ? biomeRgb(b.biome) : '#6e7c78'}"></i>${b.biome >= 0 ? escapeHtml(BIOMES[b.biome].short) : 'Other'} <b style="font-weight:600;color:var(--text-dim)">${Math.round((b.share / landTotal) * 100)}%</b></span>`).join('');
  return `<div class="stat-grid cols-3">
      ${statHtml('Land', String(Math.round(s.landFraction * 100)), '%')}
      ${statHtml('Mean temp', s.meanTempC.toFixed(1), '°C')}
      ${statHtml('Peak rain', fmtInt(s.maxPrecipMm), 'mm')}
    </div>
    <div class="biome-strip" aria-hidden="true">${strip}</div>
    <div class="biome-legend">${legend}</div>
    <div class="result-meta">
      <span>${fmtInt(s.riverMouths)} river mouths</span>
      <span>${fmtInt(s.lakeCells)} lakes</span>
      <span>mean rain ${fmtInt(s.meanPrecipMm)} mm</span>
    </div>`;
}

function ecologyResults(view: EcologyView): string {
  const s = view.stats;
  const flora = view.species.filter((x) => x.kind === 'flora');
  const fauna = view.species.filter((x) => x.kind === 'fauna');
  const row = (sp: typeof view.species[number]): string =>
    `<div class="species" title="${escapeHtml(sp.note)}"><span class="species-name">${escapeHtml(sp.name)}</span><span class="species-meta">${escapeHtml(sp.biomeName)} · <span class="species-role">${escapeHtml(sp.role)}</span></span></div>`;
  return `<div class="stat-grid cols-3">
      ${statHtml('Forest cover', String(Math.round(s.forestCover * 100)), '%')}
      ${statHtml('Good arable', String(Math.round(s.arableShare * 100)), '%')}
      ${statHtml('Wild country', String(Math.round(s.wildShare * 100)), '%')}
    </div>
    <div class="codex">
      <div class="codex-head"><span class="codex-title">Keystone species</span><span class="codex-count">${view.species.length} recorded</span></div>
      <div class="codex-cols">
        <div class="codex-col codex-col--flora"><div class="codex-col-title">Flora</div>${flora.map(row).join('')}</div>
        <div class="codex-col codex-col--fauna"><div class="codex-col-title">Fauna</div>${fauna.map(row).join('')}</div>
      </div>
    </div>`;
}

function conflictRealmLine(view: CivilizationView, c: CivilizationView['conflicts'][number]): string {
  const a = c.realmA >= 0 ? view.realms[c.realmA] : undefined;
  const b = c.realmB >= 0 ? view.realms[c.realmB] : undefined;
  let intro = '';
  if (a && b && a.id !== b.id) intro = `${a.shortName} × ${b.shortName}`;
  else if (a) intro = a.shortName;
  return intro ? `${intro} · ${c.fact}` : c.fact;
}

function conflictCardHtml(view: CivilizationView, c: CivilizationView['conflicts'][number]): string {
  const dots = [1, 2, 3, 4, 5].map((i) => `<i class="${i <= c.severity ? 'on' : ''}"></i>`).join('');
  return `<button type="button" class="conflict-card${selectedConflict === c.id ? ' is-selected' : ''}" data-conflict="${c.id}" aria-pressed="${selectedConflict === c.id}" title="Click to fly to this place on the globe">
    <div class="conflict-head">
      <span class="conflict-icon">${icon(conflictIconName(c.kind), 15)}</span>
      <span class="conflict-title">${escapeHtml(c.title)}</span>
      <span class="severity" aria-label="Severity ${c.severity} of 5">${dots}</span>
    </div>
    <div class="conflict-meta">${escapeHtml(conflictRealmLine(view, c))}</div>
    <p class="conflict-text">${escapeHtml(c.narrative)}</p>
  </button>`;
}

function realmCardHtml(r: CivilizationView['realms'][number]): string {
  const rgb = `rgb(${r.color[0]}, ${r.color[1]}, ${r.color[2]})`;
  const glow = `rgba(${r.color[0]}, ${r.color[1]}, ${r.color[2]}, 0.35)`;
  return `<button type="button" class="realm-card" data-realm="${r.id}" title="Click to show this realm on the globe" style="--rc:${rgb};--rc-glow:${glow}">
    <span class="realm-swatch" aria-hidden="true"></span>
    <span class="realm-body">
      <span class="realm-head"><span class="realm-name">${escapeHtml(r.fullName)}</span><span class="realm-capital">Capital · ${escapeHtml(r.capitalName)}</span></span>
      <span class="realm-character" style="display:block">${escapeHtml(r.character)}</span>
      <span class="realm-stats"><span>${r.villages} villages</span><span>${r.towns} towns</span><span>${r.castles} castles</span><span>${fmtInt(r.souls)} souls</span></span>
    </span>
  </button>`;
}

function civilizationResults(view: CivilizationView): string {
  const s = view.stats;
  let tabBody = '';
  if (resultTab === 'flashpoints') {
    tabBody = view.conflicts.length > 0
      ? view.conflicts.map((c) => conflictCardHtml(view, c)).join('')
      : `<div class="result-meta"><span>No flashpoints — this world is at peace, for now.</span></div>`;
  } else {
    tabBody = view.realms.map(realmCardHtml).join('');
  }
  return `<div class="stat-grid cols-4">
      ${statHtml('Villages', String(s.villages))}
      ${statHtml('Towns', String(s.towns))}
      ${statHtml('Castles', String(s.castles))}
      ${statHtml('Realms', String(s.realms))}
    </div>
    <div class="result-meta">
      <span>${fmtInt(s.roadKm)} km roads</span>
      <span>${s.avgVillageGapDays.toFixed(1)} d between villages</span>
      <span>${s.avgVillageToTownDays.toFixed(1)} d to market</span>
    </div>
    <div class="tabs" role="tablist" aria-label="Civilization details">
      <button type="button" class="tab${resultTab === 'flashpoints' ? ' is-active' : ''}" role="tab" aria-selected="${resultTab === 'flashpoints'}" data-tab="flashpoints">Flashpoints <span>${view.conflicts.length}</span></button>
      <button type="button" class="tab${resultTab === 'realms' ? ' is-active' : ''}" role="tab" aria-selected="${resultTab === 'realms'}" data-tab="realms">Realms <span>${view.realms.length}</span></button>
    </div>
    <div class="tab-body" id="civTabBody">${tabBody}</div>`;
}

function renderResults(): void {
  if (step === 0) {
    els.resultArea.hidden = true;
    els.resultArea.innerHTML = '';
    return;
  }
  els.resultArea.hidden = false;
  const view: StageView | undefined = views[step as StageId];
  if (!view || view.stage !== step) {
    els.resultArea.innerHTML = skeletonHtml(busy ? 'Working on it — the background worker is on the case…' : 'Recalculating from the new recipe…');
    return;
  }
  if (view.stage === 1) els.resultArea.innerHTML = tectonicsResults(view);
  else if (view.stage === 2) els.resultArea.innerHTML = climateResults(view);
  else if (view.stage === 3) els.resultArea.innerHTML = ecologyResults(view);
  else els.resultArea.innerHTML = civilizationResults(view);
}

// ---------------------------------------------------------------------------------------
// Renderer sync and step rendering
// ---------------------------------------------------------------------------------------

function syncRenderer(): void {
  if (!rendererReady || !renderer) return;
  if (step === 0) {
    renderer.setStage(0, '');
    renderer.setData(views, params.identity.name.trim());
    return;
  }
  const target = step as StageId;
  if (!views[target]) return; // keep the previous globe under the loading overlay
  const topo = topologyFor(params.identity.detail);
  renderer.setTopology(topo);
  renderer.setData(views, params.identity.name.trim());
  renderer.setSelectedConflict(step === 4 ? selectedConflict : null);
  renderer.setStage(step, currentLayer());
}

function renderStep(): void {
  renderStepper();
  renderStageHeader();
  renderPlanetTag();
  renderControls();
  renderLayers();
  renderLegend();
  renderResults();
  renderFooter();
  updateBusyUI();
  syncRenderer();
  els.panelScroll.scrollTop = 0;
}

function goToStep(next: number): void {
  if (next === step) return;
  if (next > 0 && !hasName()) {
    focusName();
    return;
  }
  cancelScheduledRun();
  step = next;
  selectedConflict = null;
  renderStep();
  if (step === 0) return;
  const target = step as StageId;
  if (views[target]) {
    if (step === 4) {
      const civ = views[4] as CivilizationView;
      selectedConflict = civ.conflicts[0]?.id ?? null;
      syncRenderer();
    }
    updateBusyUI();
  } else {
    startRequest(target);
  }
}

function focusName(): void {
  const input = document.getElementById('planetNameInput') as HTMLInputElement | null;
  if (input) {
    input.focus({ preventScroll: true });
    input.select();
  }
}

function resetRelief(value: number): void {
  relief = value;
  els.reliefSlider.value = String(value);
  els.reliefSlider.style.setProperty('--pct', `${(((value - 0.5) / (2.2 - 0.5)) * 100).toFixed(2)}%`);
  els.reliefValue.textContent = `${value.toFixed(2)}×`;
  renderer?.setRelief(value);
}

// ---------------------------------------------------------------------------------------
// Event handlers: controls
// ---------------------------------------------------------------------------------------

function handleControlsInput(event: Event): void {
  const target = event.target as HTMLInputElement;
  if (!(target instanceof HTMLInputElement)) return;
  const role = target.dataset.role;

  if (role === 'name') {
    const oldName = params.identity.name;
    const nextName = target.value.slice(0, 28);
    if (nextName === oldName) return;
    const wasNamed = oldName.trim().length > 0;
    params.identity.name = nextName;
    invalidateFrom(3);
    if (wasNamed !== (nextName.trim().length > 0)) renderStepper();
    renderPlanetTag();
    updateBusyUI();
    return;
  }

  if (role === 'seed') {
    const parsed = parseInt(target.value, 10);
    if (!Number.isFinite(parsed)) return;
    const seed = Math.max(0, Math.min(999999999, Math.trunc(parsed)));
    if (seed === params.identity.seed) return;
    params.identity.seed = seed;
    invalidateFrom(1);
    return;
  }

  if (target.type === 'range' && target.dataset.key) {
    const section = target.dataset.section ?? '';
    const spec = sliderSpec(section, target.dataset.key);
    if (!spec) return;
    const ui = parseFloat(target.value);
    if (!Number.isFinite(ui)) return;
    const actual = ui * spec.scale;
    target.style.setProperty('--pct', `${(((ui - spec.min) / (spec.max - spec.min)) * 100).toFixed(2)}%`);
    const out = document.getElementById(`${target.id}-out`);
    if (out) out.textContent = spec.format(actual, ui);

    if (section === 'identity') {
      params.identity.radiusKm = actual;
      invalidateFrom(4); // radius affects travel distances, not tectonics/climate/ecology
      return;
    }
    const stage = section === 'tectonics' ? 1 : section === 'climate' ? 2 : section === 'ecology' ? 3 : 4;
    (params[section as 'tectonics' | 'climate' | 'ecology' | 'civilization'] as unknown as Record<string, number>)[spec.key] = actual;
    invalidateFrom(stage as StageId);
    if (step > 0) {
      renderResults();
      updateBusyUI();
      scheduleRun(step as StageId, 360);
    }
  }
}

function handleControlsClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const reroll = target.closest<HTMLButtonElement>('[data-action="reroll"]');
  if (reroll) {
    if (step !== 0) return;
    const seed = Math.floor(10000 + Math.random() * 90000);
    params.identity.seed = seed;
    const input = document.getElementById('seedInput') as HTMLInputElement | null;
    if (input) input.value = String(seed);
    invalidateFrom(1);
    return;
  }
  const detailBtn = target.closest<HTMLButtonElement>('[data-detail]');
  if (detailBtn) {
    if (step !== 0 || busy) return;
    const detail = detailBtn.dataset.detail as DetailLevel;
    if (!detail || !(detail in DETAIL_LEVELS)) return;
    if (params.identity.detail === detail) return;
    params.identity.detail = detail;
    els.stageControls.querySelectorAll<HTMLButtonElement>('[data-detail]').forEach((btn) => {
      const active = btn.dataset.detail === detail;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    invalidateFrom(1);
    // Warm the topology cache for the newly picked mesh while the user types / adjusts other fields.
    window.setTimeout(() => topologyFor(detail), 60);
  }
}

// ---------------------------------------------------------------------------------------
// Event handlers: navigation, layer switch, results, footer
// ---------------------------------------------------------------------------------------

function handleStepperClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const btn = target.closest<HTMLButtonElement>('[data-step]');
  if (!btn || busy) return;
  const idx = Number(btn.dataset.step);
  if (!Number.isFinite(idx) || idx === step) return;
  if (idx > 0 && !hasName()) {
    focusName();
    return;
  }
  goToStep(idx);
}

function handleLayerClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const btn = target.closest<HTMLButtonElement>('[data-layer]');
  if (!btn || step === 0) return;
  const layer = btn.dataset.layer;
  if (!layer) return;
  activeLayer[stageNumber()] = layer;
  renderLayers();
  renderLegend();
  if (rendererReady && renderer && views[step as StageId]) {
    renderer.setStage(step, layer);
  }
}

function handleResultClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const tabBtn = target.closest<HTMLButtonElement>('[data-tab]');
  if (tabBtn) {
    const tab = tabBtn.dataset.tab;
    if (tab === 'flashpoints' || tab === 'realms') {
      resultTab = tab;
      renderResults();
    }
    return;
  }
  const conflictEl = target.closest<HTMLElement>('[data-conflict]');
  if (conflictEl) {
    const civ = views[4] as CivilizationView | undefined;
    if (!civ) return;
    const id = Number(conflictEl.dataset.conflict);
    const conflict = civ.conflicts.find((c) => c.id === id);
    if (!conflict) return;
    selectedConflict = id;
    els.resultArea.querySelectorAll<HTMLElement>('.conflict-card').forEach((el) => {
      const on = Number(el.dataset.conflict) === id;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-pressed', String(on));
    });
    if (rendererReady && renderer) {
      renderer.setSelectedConflict(id);
      renderer.focusCell(conflict.cell);
    }
    return;
  }
  const realmEl = target.closest<HTMLElement>('[data-realm]');
  if (realmEl) {
    const civ = views[4] as CivilizationView | undefined;
    if (!civ) return;
    const id = Number(realmEl.dataset.realm);
    const realm = civ.realms.find((r) => r.id === id);
    if (!realm) return;
    activeLayer[4] = 'realms';
    renderLayers();
    renderLegend();
    if (rendererReady && renderer) {
      renderer.setStage(4, 'realms');
      renderer.focusCell(realm.capitalCell);
    }
  }
}

function handleFooterClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest('#nextBtn')) {
    if (busy) return;
    if (step === 0) {
      if (!hasName()) { focusName(); return; }
      goToStep(1);
    } else if (step < 4) {
      goToStep(step + 1);
    }
    return;
  }
  if (target.closest('#backBtn')) {
    if (busy) return;
    goToStep(step - 1);
    return;
  }
  if (target.closest('#exportBtn')) {
    if (busy) return;
    exportAtlas();
    return;
  }
  if (target.closest('#startOverBtn')) {
    if (busy) return;
    startOver();
  }
}

function exportAtlas(): void {
  if (!views[4]) return;
  const markdown = buildAtlasMarkdown(params, views);
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slugify(params.identity.name)}-atlas.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  const exportBtn = document.getElementById('exportBtn') as HTMLButtonElement | null;
  const lbl = exportBtn?.querySelector<HTMLElement>('[data-btn-label]');
  if (exportBtn && lbl) {
    exportBtn.dataset.flash = '1';
    lbl.textContent = 'Atlas saved';
    window.setTimeout(() => {
      if (!exportBtn) return;
      delete exportBtn.dataset.flash;
      if (!busy) lbl.textContent = exportBtn.dataset.label ?? 'Export atlas';
    }, 2200);
  }
}

function startOver(): void {
  cancelScheduledRun();
  hideError();
  hideLoading();
  worker?.postMessage({ type: 'reset' } as WorkerRequest);
  params = cloneParams(DEFAULT_PARAMS);
  views = {};
  step = 0;
  selectedConflict = null;
  resultTab = 'flashpoints';
  activeLayer[1] = 'elevation'; activeLayer[2] = 'biomes'; activeLayer[3] = 'living'; activeLayer[4] = 'settlements';
  busy = false;
  queuedTarget = null;
  dataEpoch++;
  resetRelief(1.0);
  renderStep();
  window.requestAnimationFrame(() => focusName());
}

// ---------------------------------------------------------------------------------------
// Global listeners & boot
// ---------------------------------------------------------------------------------------

function attachListeners(): void {
  els.stageControls.addEventListener('input', handleControlsInput);
  els.stageControls.addEventListener('click', handleControlsClick);
  els.stepper.addEventListener('click', handleStepperClick);
  els.layerSwitch.addEventListener('click', handleLayerClick);
  els.resultArea.addEventListener('click', handleResultClick);
  els.panelFooter.addEventListener('click', handleFooterClick);
  els.errorClose.addEventListener('click', hideError);

  els.reliefSlider.addEventListener('input', () => {
    resetRelief(parseFloat(els.reliefSlider.value));
  });
  els.resetViewBtn.addEventListener('click', () => renderer?.resetView());
  els.brandBtn.addEventListener('click', () => {
    if (busy || step === 0) return;
    goToStep(0);
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.errorBanner.hidden) hideError();
  });
}

async function boot(): Promise<void> {
  initWorker();
  attachListeners();
  resetRelief(1.0);
  renderStep();

  const planet = new PlanetRenderer(els.globeHost, els.labelHost);
  renderer = planet;
  try {
    const backend = await planet.init();
    rendererReady = true;
    els.backendLabel.textContent = `${backend} · worker`;
    els.backendPill.classList.add('is-ready');
    els.backendPill.title = `Rendering: Three.js ${backend}. Simulation: background Web Worker.`;
    planet.setStage(0, '');
    planet.setData(views, params.identity.name.trim());
    planet.setRelief(relief);
    // Warm the default high-detail topology cache after first paint so the first click is snappy.
    window.setTimeout(() => {
      if (params.identity.detail === 'high') topologyFor('high');
    }, 450);
  } catch (error) {
    els.backendLabel.textContent = 'Renderer unavailable';
    els.backendPill.classList.add('is-error');
    showError(error instanceof Error ? error.message : 'The 3D renderer could not start.');
  }

  if (hasName() === false && window.matchMedia('(min-width: 940px)').matches) {
    window.setTimeout(() => focusName(), 120);
  }
}

void boot();
