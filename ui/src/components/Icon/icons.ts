// The Reqzen icon set (step S49). Original drawings on a 16 x 16 grid; every icon is a stroked outline
// (`stroke`) with optional solid parts (`fill`). Colour is always `currentColor`. They are not copies of
// SF Symbols or Fluent icons, which are licensed for their own platforms only.
export interface IconShape { stroke?: string; fill?: string }

/** A solid dot, drawn as a circle path so it renders the same with round and square line caps. */
const dot = (x: number, y: number, r = 1): string => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const star = 'M8 2l1.8 4 4.2.4-3.2 2.8 1 4.3L8 11.2 4.2 13.5l1-4.3L2 6.4 6.2 6Z';
const circle = 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z';
const document = 'M4 2h5.5L13 5.5V14H4Z M9.5 2v3.5H13';

export const ICONS = {
  // Navigation and chrome
  home: { stroke: 'M2 7.5 8 2l6 5.5 M3.8 6.5v7h8.4v-7 M6.5 13.5v-4h3v4' },
  catalog: { stroke: 'M2.5 2.5h4.5V7H2.5Z M9 2.5h4.5V7H9Z M2.5 9H7v4.5H2.5Z M9 9h4.5v4.5H9Z' },
  library: { stroke: 'M8 2 2 5l6 3 6-3-6-3Z M2 8l6 3 6-3 M2 11l6 3 6-3' },
  search: { stroke: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z M10.4 10.4 14 14' },
  settings: { stroke: 'M6.7 3.2 L6.9 1.3 9.1 1.3 9.3 3.2 10.5 3.7 12.0 2.5 13.5 4.0 12.3 5.5 12.8 6.7 14.7 6.9 14.7 9.1 12.8 9.3 12.3 10.5 13.5 12.0 12.0 13.5 10.5 12.3 9.3 12.8 9.1 14.7 6.9 14.7 6.7 12.8 5.5 12.3 4.0 13.5 2.5 12.0 3.7 10.5 3.2 9.3 1.3 9.1 1.3 6.9 3.2 6.7 3.7 5.5 2.5 4.0 4.0 2.5 5.5 3.7Z M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z' },
  chat: { stroke: 'M3 3h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8.5L5.5 13.5V11H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z' },
  bot: { stroke: 'M4.5 5h7A2.5 2.5 0 0 1 14 7.5v3a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 10.5v-3A2.5 2.5 0 0 1 4.5 5Z M8 5V2.5', fill: `${dot(5.8, 9)} ${dot(10.2, 9)}` },
  chart: { stroke: 'M3 13.5V8 M8 13.5V2.5 M13 13.5V5.5' },
  stream: { stroke: 'M2 8h2.5l1.5-4 2.5 8 2-6 1.2 2H14' },
  sparkle: { stroke: 'M8 2c.5 3.5 2.5 5.5 6 6-3.5.5-5.5 2.5-6 6-.5-3.5-2.5-5.5-6-6 3.5-.5 5.5-2.5 6-6Z' },
  command: { stroke: 'M5.5 5.5h5v5h-5Z M5.5 5.5V4A1.5 1.5 0 1 0 4 5.5Z M10.5 5.5V4A1.5 1.5 0 1 1 12 5.5Z M5.5 10.5V12A1.5 1.5 0 1 1 4 10.5Z M10.5 10.5V12a1.5 1.5 0 1 0 1.5-1.5Z' },
  // Actions
  plus: { stroke: 'M8 3v10 M3 8h10' },
  minus: { stroke: 'M3 8h10' },
  close: { stroke: 'M4 4l8 8 M12 4l-8 8' },
  edit: { stroke: 'M10.5 3.2l2.3 2.3-7 7-3 .7.7-3Z M9.2 4.5l2.3 2.3' },
  check: { stroke: 'M3 8.5 6.5 12 13 4.5' },
  merge: { stroke: 'M4 2.5v3a3 3 0 0 0 3 3h2a3 3 0 0 1 3 3v2 M12 2.5v3a3 3 0 0 1-3 3' },
  return: { stroke: 'M13 3v5a2 2 0 0 1-2 2H3 M5.5 7.5 3 10l2.5 2.5' },
  'arrow-up': { stroke: 'M8 13V3 M4 7l4-4 4 4' },
  'arrow-down': { stroke: 'M8 3v10 M4 9l4 4 4-4' },
  'arrow-right': { stroke: 'M3 8h10 M9 4l4 4-4 4' },
  swap: { stroke: 'M2.5 5.5h10 M10 3l2.5 2.5L10 8 M13.5 10.5h-10 M6 8l-2.5 2.5L6 13' },
  'arrow-up-right': { stroke: 'M4.5 11.5l7-7 M5.5 4.5h6v6' },
  'arrows-vertical': { stroke: 'M8 2.5v11 M5.5 5 8 2.5 10.5 5 M5.5 11 8 13.5 10.5 11' },
  'chevron-right': { stroke: 'M6 3.5 10.5 8 6 12.5' },
  'chevron-left': { stroke: 'M10 3.5 5.5 8l4.5 4.5' },
  'chevron-down': { stroke: 'M3.5 6 8 10.5 12.5 6' },
  'chevron-up': { stroke: 'M3.5 10 8 5.5l4.5 4.5' },
  grip: { fill: [4, 8, 12].map((y) => `${dot(6, y)} ${dot(10, y)}`).join(' ') },
  star: { stroke: star },
  'star-filled': { stroke: star, fill: star },
  pin: { stroke: 'M6 2.5h4l-.5 4 2 2.5h-7l2-2.5Z M8 9v5' },
  // Things
  service: { stroke: 'M8 2l6 6-6 6-6-6Z M8 5.5 10.5 8 8 10.5 5.5 8Z' },
  folder: { stroke: 'M2 4.5a1 1 0 0 1 1-1h3.2l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z' },
  document: { stroke: document },
  'document-check': { stroke: `${document} M6 9l1.6 1.6L10.5 7.8` },
  scan: { stroke: 'M2.5 5V3.5a1 1 0 0 1 1-1H5 M11 2.5h1.5a1 1 0 0 1 1 1V5 M13.5 11v1.5a1 1 0 0 1-1 1H11 M5 13.5H3.5a1 1 0 0 1-1-1V11 M5.5 8h5' },
  lock: { stroke: 'M4 7.5h8v6H4Z M5.5 7.5v-2a2.5 2.5 0 0 1 5 0v2' },
  key: { stroke: 'M5.5 8a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z M7.3 9.2 13 3.5 M11 5.5l1.5 1.5' },
  'key-filled': { stroke: 'M5.5 8a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z M7.3 9.2 13 3.5 M11 5.5l1.5 1.5', fill: 'M5.5 8a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z' },
  shield: { stroke: 'M8 2 13 4v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4Z' },
  database: { stroke: 'M3 4c0-1 2.2-2 5-2s5 1 5 2-2.2 2-5 2-5-1-5-2Z M3 4v4c0 1 2.2 2 5 2s5-1 5-2V4 M3 8v4c0 1 2.2 2 5 2s5-1 5-2V8' },
  package: { stroke: 'M8 1.5l5.5 3v7L8 14.5l-5.5-3v-7Z M2.5 4.5 8 7.5l5.5-3 M8 7.5v7' },
  globe: { stroke: `${circle} M2.5 8h11 M8 2.5c-2 2-2 9 0 11 M8 2.5c2 2 2 9 0 11` },
  variables: { stroke: 'M5.5 2.5C4 2.5 4 3.5 4 5s0 2-1.5 3C4 9 4 9.5 4 11s0 2.5 1.5 2.5 M10.5 2.5C12 2.5 12 3.5 12 5s0 2 1.5 3C12 9 12 9.5 12 11s0 2.5-1.5 2.5' },
  sliders: { stroke: 'M3 4.5h6 M12 4.5h1 M3 11.5h1 M7 11.5h6 M10.5 3v3 M5.5 10v3' },
  contrast: { stroke: circle, fill: 'M8 2.5a5.5 5.5 0 0 0 0 11Z' },
  'eye-off': { stroke: 'M2 2l12 12 M6.2 4.2A6.5 6.5 0 0 1 8 4c3 0 5.5 2 6.5 4-.4.8-1 1.5-1.7 2.1 M9.9 9.9A2 2 0 0 1 6.1 6.1 M3.2 5.9C2.5 6.5 2 7.2 1.5 8c1 2 3.5 4 6.5 4 .8 0 1.5-.1 2.1-.4' },
  // Status
  circle: { stroke: circle },
  'check-circle': { stroke: `${circle} M5.5 8.2 7.3 10l3.4-3.8` },
  alert: { stroke: 'M8 2.5 14 13H2Z M8 6.5v3', fill: dot(8, 11.4, 0.8) },
  'alert-circle': { stroke: `${circle} M8 5v3.5`, fill: dot(8, 10.9, 0.8) },
  info: { stroke: `${circle} M8 7.5V11`, fill: dot(8, 5.2, 0.8) },
} as const satisfies Record<string, IconShape>;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];
