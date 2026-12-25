/** Конкуренти в обличчях: знак, керівник і те, що він про вас думає. */

import type { Simulation } from '@uabanksim/core';
import { SHAKY, isShaky, rivalInfo, type Rival, type RivalId } from '@uabanksim/modules';
import { portrait, type Person } from './portraits.ts';
import type { Tone } from './text.ts';

const SIGNS: Readonly<Record<RivalId, string>> = {
  kasa: '<path d="M3 9.5L12 4l9 5.5zM5.5 11H8v6H5.5zM10.8 11h2.4v6h-2.4zM16 11h2.5v6H16zM3.5 18.5h17V21h-17z"/>',
  alpen: '<path d="M2 19.5L9 6.5l4 7 2.6-4L22 19.5z"/>',
  forsazh: '<path d="M2.5 5H8l5.5 7L8 19H2.5L8 12zM11.5 5H16l5.5 7-5.5 7h-4.5l5.5-7z"/>',
  pixel: '<path d="M5 5h5v5H5zM14 5h5v5h-5zM10 10h4v4h-4zM5 14h5v5H5zM14 14h5v5h-5z"/>',
  chumak: '<path fill="none" stroke="#fff" stroke-width="2" d="M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 4v16M4 12h16M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6"/><circle cx="12" cy="12" r="2.6"/>',
  promin: '<path d="M6 17a6 6 0 0 1 12 0zM3 18.5h18v2H3z"/><path fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" d="M12 4.5v3M4.5 9l2 2M19.5 9l-2 2"/>',
};
const OWN_SIGN = '<path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M8 7.6C9 5.4 15.5 5 15.5 8.6c0 3.6-7.6 3.2-7.6 7 0 3.4 6.6 3.4 8 .8M5.5 10.4h13M5.5 13.8h13"/>';

export type BankId = RivalId | 'own';
/** Нутрощі знака без рамки: ними користується й вулиця. */
export const signOf = (id: BankId): string => (id === 'own' ? OWN_SIGN : SIGNS[id]);
export const logo = (id: BankId, className = ''): string =>
  `<svg class="logo brand--${id} ${className}" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="5"/><g fill="#fff">${signOf(id)}</g></svg>`;

const BOSSES: Readonly<Record<RivalId, Person>> = { kasa: 'bossKasa', alpen: 'bossAlpen', forsazh: 'bossForsazh', pixel: 'bossPixel', chumak: 'bossChumak', promin: 'bossPromin' };

export interface Condition {
  readonly word: string;
  readonly tone: Tone;
}
export function condition(r: Rival): Condition {
  if (r.yours) return { word: 'ваш', tone: 'good' };
  if (r.closedWeek !== null) return { word: 'закрито', tone: 'plain' };
  if (isShaky(r)) return { word: 'хитається', tone: 'bad' };
  return r.strength < SHAKY + 0.15 ? { word: 'тримається', tone: 'warn' } : { word: 'міцний', tone: 'good' };
}

/** Обличчя видає стан справ: у закритого банку воно найсумніше. */
export function boss(r: Rival, className = ''): string {
  const { tone } = condition(r);
  return portrait(BOSSES[r.id], r.yours ? 'warn' : r.closedWeek !== null ? 'bad' : r.grudge > 0 && tone === 'good' ? 'warn' : tone, className);
}

const CALM: Readonly<Record<RivalId, string>> = {
  kasa: 'Ми тут були до вас і будемо після.',
  alpen: 'Ризик? Ні, дякую. Спершу довідка про доходи.',
  forsazh: 'Хто не платить вкладникам, той не росте!',
  pixel: 'Відділення? Це ті, де черги?',
  chumak: 'У нас кожного клієнта знають на ім’я.',
  promin: 'Вкладайте сміливо. Куди саме — наша турбота.',
};
const PROMO: Readonly<Partial<Record<RivalId, string>>> = {
  forsazh: 'Акція! Такої ставки ви ще не бачили!',
  pixel: 'Новий вклад — два дотики. Старий банк — видалити.',
  promin: 'Ще вища ставка! Лише цього місяця!',
};
const SHAKING: Readonly<Partial<Record<RivalId, string>>> = {
  forsazh: 'Чутки? Які чутки? Приносьте вклади!',
  pixel: 'Застосунок на технічних роботах. Гроші на місці. Мабуть.',
  chumak: 'Важкі часи. Та степ і не таке бачив.',
  promin: 'Власник обіцяв докапіталізацію. Знову.',
};
const ANGRY: Readonly<Partial<Record<RivalId, string>>> = {
  forsazh: 'Забрали моїх клієнтів? Чекайте на відповідь.',
  pixel: 'Ми бачили вашу рекламу. Готуємо свою.',
  alpen: 'Це було неввічливо. Наш юрист уже дивиться.',
  chumak: 'Сусіди так не роблять.',
  promin: 'Ви не знаєте, з ким зв’язались.',
};

const OURS: Readonly<Partial<Record<RivalId, string>>> = {
  forsazh: 'Тепер я у вас начальник відділу. Де моя реклама?',
  pixel: 'Код у репозиторії. Документації немає.',
  alpen: 'Сподіваюсь, у вас є процедури.',
  chumak: 'Бережіть наших людей. Вони вас ще не знають.',
  promin: 'Ключі на столі. У сейф краще не заглядайте.',
};

/** Репліка суперника: з неї видно, чого від нього чекати. */
export function speech(r: Rival): string {
  if (r.yours) return OURS[r.id] ?? 'Табличку на дверях уже поміняли.';
  if (r.closedWeek !== null) return 'Дякуємо, що були з нами. Виплатами займається Фонд гарантування.';
  return (r.grudge > 0 && ANGRY[r.id]) || (r.promo > 0 && PROMO[r.id]) || (isShaky(r) && SHAKING[r.id]) || CALM[r.id];
}

/** Коли закрили: для підписів. */
export const closedText = (sim: Simulation, r: Rival): string => (r.closedWeek === null ? '' : `${r.yours ? 'ваш' : 'закрито'}, ${sim.calendar.formatShort(r.closedWeek)}`);
export const shortOf = (id: BankId): string => (id === 'own' ? 'Ви' : rivalInfo(id).short);
