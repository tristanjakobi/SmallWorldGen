/** Hand-drawn line icons (24px grid) used across the UI. No emoji, no icon font. */

const ICONS: Record<string, string> = {
  'arrow-right': '<path d="M4 12h15"/><path d="m13 6 6 6-6 6"/>',
  'arrow-left': '<path d="M20 12H5"/><path d="m11 6-6 6 6 6"/>',
  download: '<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.1" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1.1" fill="currentColor" stroke="none"/>',
  reset: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v5h5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  grain: '<path d="M12 22V8"/><path d="M12 9c0-4 2.7-6.5 7-6.5 0 4.2-2.8 7-7 6.5Z"/><path d="M12 9c0-4-2.7-6.5-7-6.5 0 4.2 2.8 7 7 6.5Z"/><path d="M12 15c0-3.8 2.5-6 6.5-6 0 4-2.6 6.5-6.5 6Z"/><path d="M12 15c0-3.8-2.5-6-6.5-6 0 4 2.6 6.5 6.5 6Z"/>',
  chokepoint: '<path d="M4 21V8.5L12 3l8 5.5V21"/><path d="M8 21v-6.5a4 4 0 0 1 8 0V21"/><path d="M3 21h18"/><path d="M12 9v2.5"/>',
  raid: '<path d="M12.5 2.8c.9 3.9 4.8 5.2 4.8 10.2a5.3 5.3 0 0 1-10.6 0c0-2 .9-3.3 2.1-4.2 0 2 .8 3.1 1.9 3.3-.2-3.8-.8-6.5 1.8-9.3Z"/><path d="M12 21.5c-2.3 0-4-1.7-4-3.8"/>',
  river: '<path d="M12 2.5c2.6 3.4 4.5 5.9 4.5 8.6a4.5 4.5 0 0 1-9 0c0-2.7 1.9-5.2 4.5-8.6Z"/><path d="M3 18.5c2.5-1.6 4.3-1.6 6.8 0s4.3 1.6 6.8 0 3.3-1.2 4.4-.5"/>',
  wild: '<path d="m2.5 20 6.2-10.5 3.8 5.8 2.8-4.2 6.2 8.9H2.5Z"/><path d="m7.5 8.2 1.8-3.7 1.9 3.7"/><path d="M17 7.5c1.5-1 3-1 4.5 0"/>',
  port: '<circle cx="12" cy="4.5" r="2"/><path d="M12 6.5V21"/><path d="M5 12H2a10 10 0 0 0 20 0h-3"/><path d="M8.5 10h7"/>',
  leaf: '<path d="M4 20c0-9 5.5-15 16-16 0 10.5-5.5 16-13 16"/><path d="M4 20c3-5.5 7-9 12-11"/>',
  crown: '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8Z"/><path d="M5.5 16h13"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none"/>',
  spark: '<path d="M12 2.5 14 9l6.5 2-6.5 2-2 6.5L10 13l-6.5-2L10 9l2-6.5Z"/><path d="M19 3v4M21 5h-4"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M8 7.5h8M8 11h5"/>',
  orbit: '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-24 12 12)"/>',
  castle: '<path d="M4 21V8h3v2h2V8h3v2h2V8h3v13H4Z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/><path d="M3 21h18"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  warning: '<path d="M12 3 2.8 19.5h18.4L12 3Z"/><path d="M12 9v4.5"/><circle cx="12" cy="16.5" r="1" fill="currentColor" stroke="none"/>',
};

export function icon(name: string, size = 16, className = ''): string {
  const body = ICONS[name] ?? ICONS.info;
  return `<svg class="icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

export function conflictIconName(kind: string): string {
  switch (kind) {
    case 'grain': return 'grain';
    case 'chokepoint': return 'chokepoint';
    case 'raid': return 'raid';
    case 'river': return 'river';
    case 'wild': return 'wild';
    case 'port': return 'port';
    default: return 'info';
  }
}
