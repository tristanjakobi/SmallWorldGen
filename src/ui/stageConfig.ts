import type { WorldParams } from '../sim/params';

export const STEP_NAMES = ['World', 'Tectonics', 'Climate', 'Ecology', 'Civilization'] as const;

export interface SliderSpec {
  key: string;
  label: string;
  /** Slider UI units. Actual stored value = ui * scale. */
  min: number;
  max: number;
  step: number;
  scale: number;
  format: (actual: number, ui: number) => string;
  title?: string;
}

export interface StageMeta {
  eyebrow: string;
  titleHtml: string;
  lead: string;
  nextLabel: string;
}

export const STAGE_META: StageMeta[] = [
  {
    eyebrow: 'Stage 01 — Origin',
    titleHtml: 'Every world starts with a <em>name.</em>',
    lead: 'Name your planet and set its broad strokes. Tectonics come first — weather, life and civilization will grow out of the ground you make.',
    nextLabel: 'Forge the tectonics',
  },
  {
    eyebrow: 'Stage 02 — Tectonics',
    titleHtml: 'Break the crust. <em>Let it drift.</em>',
    lead: 'Rigid plates ride a molten mantle. Where continents collide mountains rise; where plates part, new ocean is born.',
    nextLabel: 'Add an atmosphere',
  },
  {
    eyebrow: 'Stage 03 — Climate',
    titleHtml: 'Give it weather <em>and rivers.</em>',
    lead: 'Sun, wind and rain turn rock into biomes. Wet air climbs windward slopes, deserts form in their shadow, and rivers carry the surplus seaward.',
    nextLabel: 'Seed the living world',
  },
  {
    eyebrow: 'Stage 04 — Ecology',
    titleHtml: 'Cover the ground <em>with life.</em>',
    lead: 'Forests, grasses and beasts settle where climate allows — and decide what people can eat, plow, build with, or fear.',
    nextLabel: 'Found the first villages',
  },
  {
    eyebrow: 'Stage 05 — Civilization',
    titleHtml: 'Geography writes the <em>first stories.</em>',
    lead: 'Villages gather around grain and fresh water. Castles guard one ox-day’s walk. Trade follows rivers and coasts — and wherever borders pinch that trade, friction becomes history.',
    nextLabel: 'Export atlas',
  },
];

export const RADIUS_SPEC: SliderSpec = {
  key: 'radiusKm', label: 'World radius', min: 900, max: 3600, step: 50, scale: 1,
  format: (v) => `${Math.round(v).toLocaleString('en-US')} km`,
  title: 'Circumference scales with radius; bigger worlds put more ox-days between settlements.',
};

export const SLIDERS: Record<number, SliderSpec[]> = {
  0: [RADIUS_SPEC],
  1: [
    { key: 'plates', label: 'Plates', min: 4, max: 16, step: 1, scale: 1, format: (v) => `${Math.round(v)}` },
    { key: 'continentalRatio', label: 'Continental crust', min: 20, max: 65, step: 1, scale: 0.01, format: (_v, ui) => `${Math.round(ui)}%` },
    { key: 'driftSpeed', label: 'Drift speed', min: 0.4, max: 1.8, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'eraMyr', label: 'Drift era', min: 6, max: 36, step: 1, scale: 1, format: (v) => `${Math.round(v)} Myr` },
    { key: 'uplift', label: 'Collision uplift', min: 0.5, max: 2.0, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'volcanism', label: 'Volcanism', min: 0.5, max: 2.0, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
  ],
  2: [
    { key: 'greenhouseC', label: 'Greenhouse warmth', min: -6, max: 8, step: 0.5, scale: 1, format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°C` },
    { key: 'axialTiltDeg', label: 'Axial tilt', min: 10, max: 40, step: 0.5, scale: 1, format: (v) => `${v.toFixed(1)}°` },
    { key: 'oceanMoisture', label: 'Ocean moisture', min: 0.6, max: 1.5, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'orographic', label: 'Orographic rain', min: 0.5, max: 2.0, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'seaLevelKm', label: 'Sea level', min: -1.0, max: 2.0, step: 0.1, scale: 1, format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} km` },
  ],
  3: [
    { key: 'floraVigor', label: 'Flora abundance', min: 0.5, max: 1.6, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'domestication', label: 'Domesticable species', min: 0.4, max: 1.6, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'megafauna', label: 'Megafauna', min: 0, max: 1.5, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'hazards', label: 'Wild hazards', min: 0, max: 1.5, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
  ],
  4: [
    { key: 'oxDayKm', label: 'Ox-day distance', min: 14, max: 44, step: 1, scale: 1, format: (v) => `${Math.round(v)} km`, title: 'Ground an ox-cart can cover in one day. It sets the scale for village gaps, castles and trade.' },
    { key: 'castleReachDays', label: 'Castle reach', min: 0.5, max: 3.0, step: 0.1, scale: 1, format: (v) => `${v.toFixed(1)} ox-days`, title: 'Every settlement should lie within this many ox-days of a castle.' },
    { key: 'settlementDensity', label: 'Settlement density', min: 0.5, max: 1.8, step: 0.05, scale: 1, format: (v) => `${v.toFixed(2)}×` },
    { key: 'realms', label: 'Realms', min: 1, max: 7, step: 1, scale: 1, format: (v) => `${Math.round(v)} ${Math.round(v) === 1 ? 'realm' : 'realms'}` },
  ],
};

export function sectionForStep(step: number): keyof WorldParams {
  return (['identity', 'tectonics', 'climate', 'ecology', 'civilization'] as const)[step] as keyof WorldParams;
}

export function sliderSpec(section: string, key: string): SliderSpec | undefined {
  const step = { identity: 0, tectonics: 1, climate: 2, ecology: 3, civilization: 4 }[section] ?? -1;
  return SLIDERS[step]?.find((s) => s.key === key);
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'world';
}
