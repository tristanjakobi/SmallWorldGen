export type StageNumber = 1 | 2 | 3 | 4;

export interface LegendItem { color: string; label: string; shape?: 'dot' | 'gem' | 'tower' | 'ring' }

export interface LegendDef {
  kind: 'ramp' | 'swatches' | 'markers' | 'note';
  title: string;
  colors?: string[];
  labels?: string[];
  items?: LegendItem[];
  text?: string;
}

export interface LayerDef {
  id: string;
  label: string;
  legend: LegendDef;
}

export const STAGE_LAYERS: Record<StageNumber, LayerDef[]> = {
  1: [
    {
      id: 'elevation', label: 'Relief',
      legend: {
        kind: 'ramp', title: 'Crust elevation', colors: ['#124556', '#1d5f6b', '#c2ae78', '#5f855e', '#a08d79', '#f2f3ee'],
        labels: ['−9 km', 'sea level', '4+ km'],
      },
    },
    {
      id: 'plates', label: 'Plates',
      legend: { kind: 'note', title: 'Tectonic plates', text: 'Each colour is one rigid plate. Pale seams trace where plates grind, split or slide.' },
    },
    {
      id: 'crust', label: 'Crust',
      legend: {
        kind: 'swatches', title: 'Crust type & motion',
        items: [
          { color: '#4f7f57', label: 'Continental crust' }, { color: '#1e5777', label: 'Oceanic crust' },
          { color: '#ff7658', label: 'Converging' }, { color: '#63d4e2', label: 'Spreading' },
        ],
      },
    },
    {
      id: 'boundaries', label: 'Boundaries',
      legend: { kind: 'note', title: 'Plate boundaries', text: 'Coral seams are collisions and subduction zones. Cyan seams are rifts where new ocean is born.' },
    },
  ],
  2: [
    {
      id: 'biomes', label: 'Biomes',
      legend: {
        kind: 'swatches', title: 'Biomes',
        items: [
          { color: '#347f62', label: 'Forest & jungle' }, { color: '#a0a75b', label: 'Grassland' },
          { color: '#c6a96d', label: 'Steppe & desert' }, { color: '#a7b6b0', label: 'Ice & tundra' },
          { color: '#1f596c', label: 'Water' },
        ],
      },
    },
    {
      id: 'temperature', label: 'Temperature',
      legend: { kind: 'ramp', title: 'Mean annual temperature', colors: ['#2a3f86', '#3c79a8', '#58b1b3', '#9bc48c', '#e3cb74', '#e5904f', '#c84f3d'], labels: ['−30°C', '0°', '15°', '30°C'] },
    },
    {
      id: 'rainfall', label: 'Rainfall',
      legend: { kind: 'ramp', title: 'Annual precipitation', colors: ['#b99a62', '#cbb37b', '#b9b978', '#8cba79', '#4f9f8a', '#2f7f9a', '#1d3f73'], labels: ['Dry', '600 mm', '1,800', '3,000+ mm'] },
    },
    {
      id: 'rivers', label: 'Rivers',
      legend: { kind: 'note', title: 'Rivers & lakes', text: 'Blue threads follow the steepest downhill path from highlands to the sea. Ice-blue tiles are lakes.' },
    },
  ],
  3: [
    {
      id: 'living', label: 'Living land',
      legend: { kind: 'ramp', title: 'Grain, timber, game & pasture', colors: ['#222d2c', '#62603f', '#9b8646', '#d5ad5b', '#f6e2a2'], labels: ['Barren', 'Useful', 'Bountiful'] },
    },
    {
      id: 'flora', label: 'Flora',
      legend: { kind: 'ramp', title: 'Plant cover & fertility', colors: ['#122522', '#2f6141', '#57934f', '#9bc863', '#d2de86'], labels: ['Sparse', 'Lush'] },
    },
    {
      id: 'fauna', label: 'Fauna',
      legend: { kind: 'ramp', title: 'Game, herds & great beasts', colors: ['#1f1c2b', '#704144', '#b25e43', '#e59a4f', '#f6d48b'], labels: ['Empty', 'Teeming'] },
    },
    {
      id: 'peril', label: 'Peril',
      legend: { kind: 'ramp', title: 'Wilderness danger', colors: ['#1c2b2c', '#353d35', '#6e4a3a', '#b64e3a', '#f07a46', '#ffc07a'], labels: ['Safe', 'Hazardous'] },
    },
  ],
  4: [
    {
      id: 'settlements', label: 'Settlements',
      legend: {
        kind: 'markers', title: 'Peoples & strongholds',
        items: [
          { color: '#f3e4c4', label: 'Village', shape: 'dot' }, { color: '#ffcf7a', label: 'Market town', shape: 'gem' },
          { color: '#ffe7ab', label: 'Capital', shape: 'gem' }, { color: '#ff9a7a', label: 'Castle', shape: 'tower' },
          { color: '#ff6b4a', label: 'Flashpoint', shape: 'ring' },
        ],
      },
    },
    {
      id: 'provisions', label: 'Provisions',
      legend: { kind: 'ramp', title: 'Grain potential per cell', colors: ['#1c2828', '#303a30', '#61563a', '#9c7f42', '#d6a64d', '#f9df92'], labels: ['Scarce', 'Surplus grain'] },
    },
    {
      id: 'travel', label: 'Travel time',
      legend: { kind: 'ramp', title: 'Overland ox-days to a market town', colors: ['#f5d27a', '#d9c877', '#9fc27a', '#5caf9c', '#337f95', '#245773', '#111e35'], labels: ['0', '1', '2', '3', '4', '6+ days'] },
    },
    {
      id: 'realms', label: 'Realms',
      legend: { kind: 'note', title: 'Realm frontiers', text: 'Every cell belongs to the capital quickest to reach by road or sea. Pale seams are realm borders.' },
    },
  ],
};

export function layersFor(stage: StageNumber): LayerDef[] {
  return STAGE_LAYERS[stage];
}

export function legendFor(stage: StageNumber, layerId: string): LegendDef | null {
  return STAGE_LAYERS[stage]?.find((l) => l.id === layerId)?.legend ?? null;
}
