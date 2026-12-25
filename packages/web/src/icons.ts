/** Набір іконок: контур 24×24, колір успадковується від тексту. Поруч завжди є слово. */

const PATHS = {
  capital: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  liquidity: 'M12 3c4 5 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 2-6 6-11zM9.5 15a2.5 2.5 0 0 0 2.5 2.5',
  board: 'M3 20h18M5 20v-5h14v5M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM5.5 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18.5 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  mood: 'M12 20s-8-4.8-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.2 12 20 12 20z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  cloud: 'M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5a4.8 4.8 0 0 1 .5 9.5z',
  storm: 'M7 14.5a3.8 3.8 0 0 1-.5-7.5A5.5 5.5 0 0 1 17 5.5a4.5 4.5 0 0 1 .5 9M12.5 11l-3 5h4l-2.5 5',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c2.3.7 3.5 2.7 3.5 5.5',
  business: 'M3 20.5V9l6 3.5V9l6 3.5V4h6v16.5zM7 16.5h2M12 16.5h2M17 16.5h2',
  bank: 'M3 9l9-5 9 5zM5 9v8M9.7 9v8M14.3 9v8M19 9v8M3 20h18M4 17h16',
  bond: 'M5 3h14v18l-3-2-4 2-4-2-3 2zM8.5 8h7M8.5 12h7',
  dollar: 'M12 3v18M16.5 7.5C16 6 14.5 5.2 12 5.2c-2.7 0-4.5 1.3-4.5 3.3 0 4.7 9.3 2.3 9.3 7 0 2-1.9 3.3-4.8 3.3-2.7 0-4.4-1-4.9-2.7',
  cash: 'M3 6.5h18v11H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 9.5v5M18 9.5v5',
  office: 'M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3M8 12h3M8 16h3M16.5 13v.01M16.5 17v.01',
  alert: 'M12 3.5L2.5 20h19zM12 10v4.5M12 17.5v.01',
  idea: 'M9 17h6M10 20.5h4M8 14.5a6 6 0 1 1 8 0c-.7.6-1 1.5-1 2.5H9c0-1-.3-1.9-1-2.5z',
  phone: 'M7 2.5h10v19H7zM10.5 18.5h3',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  truck: 'M2.5 6h11v11h-11zM13.5 10h4l4 4v3h-8M7 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17.5 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  bolt: 'M13 2.5L5 13.5h6l-1 8 8-11h-6z',
  id: 'M3 5h18v14H3zM8.5 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5.5 16c.3-1.7 1.4-2.5 3-2.5s2.7.8 3 2.5M14.5 9.5h4M14.5 13.5h4',
  chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L21 21',
  megaphone: 'M3 10v4h3l9 5V5L6 10zM18 9a4 4 0 0 1 0 6M7 14l1.5 6h2.5l-1-4.5',
  star: 'M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3.1 1.2-6.2L3 9.6l6.3-.8z',
  flag: 'M5 21V4M5 4.5h12l-2.5 4 2.5 4H5',
  handshake: 'M2.5 7l4-2 5.5 2.5L17.5 5l4 2v8l-3 1-5 4-6-4.5-5-1zM12 7.5L9 11c1.5 1.5 3.5 1 4.5-.5l5 5',
  pie: 'M12 3a9 9 0 1 0 9 9h-9zM15.5 2.7A9 9 0 0 1 21.3 8.5h-5.8z',
  next: 'M6 5l9 7-9 7zM18 5v14',
  forward: 'M3 5l8 7-8 7zM12 5l8 7-8 7z',
  stop: 'M6 6h12v12H6z',
  close: 'M5 5l14 14M19 5L5 19',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5.5l3.5 2',
  home: 'M3 11l9-7 9 7M5.5 9.5V20h13V9.5M10 20v-6h4v6',
  car: 'M3 16v-3.5c0-1.5 1-2 2.5-2.3L8 6.5C8.4 5.6 9 5 10 5h4c1 0 1.7.5 2.2 1.3l2 3.7c1.8.3 2.8 1 2.8 2.7V16zM7 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM17 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM8 10h8.5',
  terminal: 'M6.5 8h11v13h-11zM9 8V3h6v5M9.5 11.5h5M9.5 15h.01M12 15h.01M14.5 15h.01M9.5 18h.01M12 18h.01M14.5 18h.01',
  arrow: 'M4 12h16M14 6l6 6-6 6',
} as const;

export type IconName = keyof typeof PATHS;

export const icon = (name: IconName, className = ''): string =>
  `<svg class="icon ${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;

const CASES: Readonly<Record<string, IconName>> = {
  smear: 'megaphone', cyber: 'bolt', fraud: 'alert', sponsorship: 'star', poaching: 'people', 'rival-collapse': 'bank', 'rival-promo': 'megaphone', takeover: 'handshake', merger: 'chip', 'housing-program': 'home', refinance: 'home', invasion: 'shield',
  'chain-tender': 'terminal', 'chain-renewal': 'handshake', miscoding: 'alert', chargeback: 'terminal',
  inspection: 'eye', promotion: 'star', restructuring: 'business', 'credit-committee': 'business', 'directed-loan': 'handshake', payroll: 'people', dividends: 'pie',
};
const SOURCES: Readonly<Record<string, IconName>> = {
  deposits: 'people', lending: 'cash', secured: 'home', corporate: 'business', acquiring: 'terminal', treasury: 'dollar', network: 'office', projects: 'chip', regulator: 'eye', board: 'board', career: 'star', accounting: 'pie', demand: 'megaphone', rivals: 'flag', takeover: 'handshake',
};
/** Хто приніс новину. */
export const sourceIcon = (source: string): IconName => SOURCES[source] ?? 'alert';

export const caseIcon = (kind: string): IconName => CASES[kind] ?? 'alert';

const PROJECT_ICONS: Readonly<Record<string, IconName>> = {
  bureau: 'search', app: 'phone', 'app-banking': 'cash', 'app-diia': 'id', 'app-bonds': 'flag', processing: 'chip', 'cash-service': 'truck', generators: 'bolt',
};
export const projectIcon = (id: string): IconName => PROJECT_ICONS[id] ?? 'chip';
