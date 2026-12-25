/**
 * Еквайринг у малюнках: термінал із чеком і вітрини мереж.
 *
 * Комісія з покупки — кілька десятків копійок, і майже всі їх забирають інші.
 * Чек показує це без жодної формули.
 */

import { esc } from './text.ts';

/** Скільки гривень зі ста кому дістається. */
export interface Slice {
  readonly label: string;
  readonly value: number;
  readonly kind: 'issuer' | 'scheme' | 'processing' | 'own' | 'loss';
}

const kopecks = (value: number): string => `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`;

/** Термінал: на екрані — головна цифра варіанта. */
export const terminal = (screen: string): string =>
  `<svg class="pos" viewBox="0 0 76 80" aria-hidden="true"><path class="pos__paper" d="M22 20V3l5 3 5-3 6 3 6-3 5 3 5-3v17z"/><path class="pos__line" d="M28 11h20M28 15h13"/><rect class="pos__body" x="13" y="17" width="50" height="61" rx="8"/><rect class="pos__screen" x="19" y="24" width="38" height="17" rx="2.5"/><text class="pos__word" x="38" y="36.5" text-anchor="middle">${esc(screen)}</text>${[0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => `<rect class="pos__key" x="${20 + col * 13}" y="${46 + row * 9}" width="10" height="6" rx="1.8"/>`)).join('')}</svg>`;

/** Чек однієї покупки на 100 ₴. `top` — спільний масштаб, щоб чеки можна було порівняти. */
export function receipt(title: string, note: string, slices: readonly Slice[], top: number): string {
  const fee = slices.reduce((a, s) => a + s.value, 0);
  const row = (s: Slice): string => `<li class="slip__${s.kind}"><span>${esc(s.label)}</span><b>${esc(kopecks(s.value))}</b><i><s style="width:${((Math.abs(s.value) / top) * 100).toFixed(1)}%"></s></i></li>`;
  return `<div class="slip"><h4>${esc(title)}</h4><p>${esc(note)}</p><dl><div><dt>Покупка</dt><dd>${esc(kopecks(100))}</dd></div><div><dt>Комісія</dt><dd>${esc(kopecks(fee))}</dd></div></dl><ul>${slices.map(row).join('')}</ul></div>`;
}

const AWNINGS = ['#cf4420', '#2f6f9f', '#3e8a6b', '#8d3f80', '#a86400', '#5b4a9a'] as const;

/** Вітрина мережі; колір навісу тримається за договором. */
export const storefront = (id: number): string => {
  const paint = AWNINGS[id % AWNINGS.length] ?? AWNINGS[0];
  return `<svg class="store" viewBox="0 0 56 44" aria-hidden="true"><rect class="store__wall" x="4" y="10" width="48" height="32" rx="2"/><rect class="store__glass" x="8" y="21" width="24" height="15" rx="1"/><rect x="37" y="20" width="11" height="22" rx="1" fill="${paint}"/><path fill="${paint}" d="M6 4h44l4 12H2z"/><path fill="#ffffff99" d="M14 4h7l-1 12h-9zM29 4h6l2 12h-9zM43 4h7l4 12h-8z"/></svg>`;
};
