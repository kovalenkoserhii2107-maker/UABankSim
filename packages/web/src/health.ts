/** Шість показників, за якими видно, чи здоровий банк. */

import type { Simulation } from '@uabanksim/core';
import { boardState, depositsState } from '@uabanksim/modules';
import { icon, type IconName } from './icons.ts';
import type { Sample, Session } from './session.ts';
import { decimal, esc, percent, ratioText, type Tone } from './text.ts';

export type VitalId = 'h2' | 'lcr' | 'confidence' | 'mood' | 'attention' | 'weather';

export interface Vital {
  readonly id: VitalId;
  readonly title: string;
  readonly icon: IconName;
  readonly text: string;
  /** Стан одним словом: колір ніколи не говорить сам. */
  readonly word: string;
  readonly tone: Tone;
  /** Положення на шкалі 0..1. */
  readonly level: number;
  /** Де на шкалі межа. */
  readonly limit?: number;
  readonly series: (sample: Sample) => number;
}

const toneBy = (value: number, bad: number, warn: number): Tone => (value < bad ? 'bad' : value < warn ? 'warn' : 'good');
const pick = (tone: Tone, good: string, warn: string, bad: string): string => (tone === 'good' ? good : tone === 'warn' ? warn : bad);

export const lcrText = (value: number): string => (value > 9.99 ? 'понад 1000%' : percent(value, 0));

export function vitals(sim: Simulation): readonly Vital[] {
  const { h2, lcr } = sim.ratios();
  const { panic } = depositsState(sim);
  const { confidence } = boardState(sim);
  const { reputation, regulatorAttention } = sim.state;
  const { stress, fx } = sim.macro;
  const capital = toneBy(h2, 0.1, 0.13);
  const cash = toneBy(lcr, 1, 1.4);
  const board = toneBy(confidence, 25, 45);
  const mood: Tone = panic > 0.3 || reputation < 0.3 ? 'bad' : panic > 0.1 || reputation < 0.45 ? 'warn' : 'good';
  const eye: Tone = regulatorAttention > 60 ? 'bad' : regulatorAttention > 30 ? 'warn' : 'good';
  const sky: Tone = stress > 0.45 ? 'bad' : stress > 0.2 ? 'warn' : 'good';
  return [
    { id: 'h2', title: 'Капітал, Н2', icon: 'capital', text: ratioText(h2), word: pick(capital, 'міцний', 'впритул', 'бракує'), tone: capital, level: Math.min(1, h2 / 0.4), limit: 0.25, series: (s) => Math.min(1, s.h2) },
    { id: 'lcr', title: 'Готові гроші', icon: 'liquidity', text: lcrText(lcr), word: pick(cash, 'вистачає', 'впритул', 'бракує'), tone: cash, level: Math.min(1, lcr / 4), limit: 0.25, series: (s) => Math.min(8, s.lcr) },
    { id: 'confidence', title: 'Довіра ради', icon: 'board', text: `${Math.round(confidence)} зі 100`, word: pick(board, 'з вами', 'сумнівається', 'проти вас'), tone: board, level: confidence / 100, series: (s) => s.confidence },
    { id: 'mood', title: 'Вкладники', icon: 'mood', text: panic < 0.02 ? `${Math.round(reputation * 100)} зі 100` : `паніка ${percent(panic, 0)}`, word: pick(mood, 'спокійні', 'нервують', 'біжать'), tone: mood, level: panic < 0.02 ? reputation : panic, series: (s) => s.reputation * (1 - s.panic) },
    { id: 'attention', title: 'Увага НБУ', icon: 'eye', text: `${Math.round(regulatorAttention)} зі 100`, word: pick(eye, 'спокійно', 'придивляється', 'чекайте перевірки'), tone: eye, level: regulatorAttention / 100, series: (s) => s.attention },
    { id: 'weather', title: 'Економіка', icon: sky === 'good' ? 'sun' : sky === 'warn' ? 'cloud' : 'storm', text: `$ ${decimal(fx.USD, 2)} ₴`, word: pick(sky, 'ясно', 'хмарно', 'гроза'), tone: sky, level: stress, series: (s) => s.usd },
  ];
}

const SPARK = 26;

/** Лінія за останні пів року; без осей, бо точні числа — у подробицях. */
function spark(history: readonly Sample[], series: Vital['series']): string {
  const values = history.slice(-SPARK).map(series);
  if (values.length < 3) return '<svg class="spark" viewBox="0 0 100 20" aria-hidden="true"></svg>';
  const [low, high] = [Math.min(...values), Math.max(...values)];
  // Дрібне тремтіння не розтягуємо на всю висоту.
  const span = Math.max(high - low, Math.abs(high) * 0.08, 1e-9);
  const middle = (low + high) / 2;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${(10 - ((v - middle) / span) * 16).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}"/></svg>`;
}

export const meter = (v: Vital): string =>
  `<span class="meter meter--${v.tone}"><i style="width:${(Math.max(0, Math.min(1, v.level)) * 100).toFixed(1)}%"></i>${v.limit === undefined ? '' : `<s style="left:${v.limit * 100}%"></s>`}</span>`;

export const vitalsHtml = ({ sim, history }: Session): string =>
  `<section class="vitals" aria-label="Здоров’я банку">${vitals(sim)
    .map(
      (v) => `<button type="button" class="vital vital--${v.tone}" id="vital-${v.id}" data-do="sheet" data-value="vital-${v.id}">
        <span class="vital__title">${icon(v.icon)}${esc(v.title)}</span><b>${esc(v.text)}</b><em>${esc(v.word)}</em>${spark(history, v.series)}</button>`,
    )
    .join('')}</section>`;
