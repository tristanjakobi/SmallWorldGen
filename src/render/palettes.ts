/** Colour palettes and ramps used by the globe renderer. All inputs/outputs here are sRGB 0..1. */
import { BIOME, BIOMES, BIOME_COUNT } from '../sim/data/biomes';

export type RGB = [number, number, number];

export function hex(value: string): RGB {
  const s = value.replace('#', '');
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  const num = parseInt(full, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function toLinear(c: RGB): RGB {
  return [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

export function scale(c: RGB, k: number): RGB {
  return [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)];
}

export function ramp(stops: Array<[number, RGB]>, t: number): RGB {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [a, ca] = stops[i - 1];
      const [b, cb] = stops[i];
      return mix(ca, cb, (t - a) / Math.max(1e-6, b - a));
    }
  }
  return stops[stops.length - 1][1];
}

export function rampLinear(stops: Array<[number, RGB]>, t: number): RGB {
  return toLinear(ramp(stops, t));
}

export const BIOME_LINEAR: RGB[] = Array.from({ length: BIOME_COUNT }, (_, i) => {
  const b = BIOMES[i] ?? BIOMES[0];
  return toLinear([b.color[0] / 255, b.color[1] / 255, b.color[2] / 255]);
});

/** Muted basemap biomes for civilisations, so amber markers and roads stand out. */
export const BIOME_CIV_LINEAR: RGB[] = BIOME_LINEAR.map((c, i) => {
  const muted = mix(c, [c[0] * 0.85 + 0.03, c[1] * 0.85 + 0.03, c[2] * 0.85 + 0.03], 0.28);
  if (i === BIOME.OCEAN) return toLinear([0.07, 0.2, 0.25]);
  if (i === BIOME.SHELF) return toLinear([0.1, 0.26, 0.31]);
  return muted;
});

export const PLATE_SRGB: RGB[] = [
  '#d9a85c', '#4ea8a0', '#d97962', '#9a84d0', '#cf7594', '#8fae5e',
  '#6aa3d8', '#cf9550', '#65b98a', '#a86d9a', '#c7b26a', '#5b86b8',
  '#e08b6e', '#73b2b8',
].map(hex);

export const TECT_RELIEF = {
  ocean: [[-9, hex('#071c2c')], [-5, hex('#0b2d3e')], [-1.5, hex('#134556')], [0, hex('#1d5f6b')]] as Array<[number, RGB]>,
  land: [
    [0.001, hex('#c2ae78')], [0.22, hex('#97a165')], [0.7, hex('#5f855e')], [1.25, hex('#7d8061')],
    [1.9, hex('#a08d79')], [2.8, hex('#d2c9bd')], [4.0, hex('#f2f3ee')],
  ] as Array<[number, RGB]>,
};

export const TEMP_STOPS: Array<[number, RGB]> = [
  [-35, hex('#2a3f86')], [-15, hex('#3c79a8')], [0, hex('#58b1b3')], [10, hex('#9bc48c')],
  [18, hex('#e3cb74')], [26, hex('#e5904f')], [36, hex('#c84f3d')],
];

export const RAIN_STOPS: Array<[number, RGB]> = [
  [0, hex('#b99a62')], [150, hex('#cbb37b')], [350, hex('#b9b978')], [650, hex('#8cba79')],
  [1100, hex('#4f9f8a')], [1800, hex('#2f7f9a')], [3200, hex('#245a8e')], [6000, hex('#1d3f73')],
];

export const WEALTH_STOPS: Array<[number, RGB]> = [
  [0, hex('#222d2c')], [0.16, hex('#39433a')], [0.36, hex('#62603f')], [0.58, hex('#9b8646')],
  [0.8, hex('#d5ad5b')], [1, hex('#f6e2a2')],
];

export const FLORA_STOPS: Array<[number, RGB]> = [
  [0, hex('#122522')], [0.2, hex('#1d3d2d')], [0.45, hex('#2f6141')], [0.7, hex('#57934f')], [0.9, hex('#9bc863')], [1, hex('#d2de86')],
];

export const FAUNA_STOPS: Array<[number, RGB]> = [
  [0, hex('#1f1c2b')], [0.22, hex('#3d2f3e')], [0.46, hex('#704144')], [0.68, hex('#b25e43')], [0.86, hex('#e59a4f')], [1, hex('#f6d48b')],
];

export const PERIL_STOPS: Array<[number, RGB]> = [
  [0, hex('#1c2b2c')], [0.25, hex('#353d35')], [0.5, hex('#6e4a3a')], [0.72, hex('#b64e3a')], [0.9, hex('#f07a46')], [1, hex('#ffc07a')],
];

export const GRAIN_STOPS: Array<[number, RGB]> = [
  [0, hex('#1c2828')], [0.18, hex('#303a30')], [0.38, hex('#61563a')], [0.58, hex('#9c7f42')], [0.78, hex('#d6a64d')], [1, hex('#f9df92')],
];

export const ACCESS_STOPS: Array<[number, RGB]> = [
  [0, hex('#f5d27a')], [0.6, hex('#d9c877')], [1.2, hex('#9fc27a')], [2.0, hex('#5caf9c')], [3.0, hex('#337f95')],
  [4.2, hex('#245773')], [5.6, hex('#1b3550')], [6.5, hex('#111e35')],
];

export const DEEP_OCEAN_SRGB: RGB = hex('#123a4a');
export const DEEP_OCEAN_LIN: RGB = toLinear(DEEP_OCEAN_SRGB);
export const INK_SRGB: RGB = hex('#070f12');
export const CREAM_SRGB: RGB = hex('#f3e7cf');
export const CORAL_SRGB: RGB = hex('#ff7658');
export const CYAN_SRGB: RGB = hex('#63d4e2');
export const GOLD_SRGB: RGB = hex('#e8b86c');
