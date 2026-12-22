/** Перетворення чисел і рядків на розмітку. */

import { describeMoney, describeNumber, describePercent, fromMinor, money, type Money } from '@uabanksim/core';

const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value: string): string => value.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);

/** Скорочена сума: `1,24 млрд ₴`. */
export const uah = describeMoney;
export const decimal = describeNumber;

export const count = (value: number): string => Math.round(value).toLocaleString('uk-UA');

export const mlnUah = (value: number): string => uah(money(value * 1e6));

export const percent = (value: number, digits = 1): string => (Number.isFinite(value) ? describePercent(value, digits) : '—');

/** Нормативи на старті бувають у сотні відсотків: точність там ні до чого. */
export const ratioText = (value: number): string => (value > 2 ? 'понад 200%' : percent(value));

export const signed = (value: Money): string => (value.minor > 0 && uah(value)[0] !== '0' ? `+${uah(value)}` : uah(value));

export const negate = (value: Money): Money => fromMinor(-value.minor, value.currency);

/** «1 тиждень», «3 тижні», «12 тижнів». */
export function plural(n: number, one: string, few: string, many: string): string {
  const tens = Math.abs(n) % 100;
  const units = tens % 10;
  const word = tens > 10 && tens < 20 ? many : units === 1 ? one : units >= 2 && units <= 4 ? few : many;
  return `${count(n)} ${word}`;
}

export const weeksText = (n: number): string => plural(n, 'тиждень', 'тижні', 'тижнів');

export const facts = (rows: readonly (readonly [label: string, value: string])[]): string =>
  `<dl class="facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;

export type Tone = 'good' | 'warn' | 'bad' | 'plain';
const TONE_WORD: Readonly<Record<Tone, string>> = { good: 'норма', warn: 'увага', bad: 'біда', plain: '' };

/** Стан ніколи не передається самим кольором: поруч завжди слово. */
export const badge = (tone: Tone, text = TONE_WORD[tone]): string => `<span class="badge badge--${tone}">${esc(text)}</span>`;
