/** Лінійний графік: одна вісь, перехрестя з підказкою, легенда для двох рядів. */

import { esc, type Tone } from './text.ts';

export interface Series {
  readonly name: string;
  readonly values: readonly number[];
}

export interface Chart {
  readonly title: string;
  readonly series: readonly Series[];
  readonly label: (index: number) => string;
  readonly format: (value: number) => string;
  /** Чи має шкала містити нуль. */
  readonly fromZero?: boolean;
  /** Позначка на осі часу, наприклад, 24 лютого. */
  readonly mark?: { readonly index: number; readonly text: string };
  /** Події, позначені кружечками на першому ряді. */
  readonly events?: readonly ChartEvent[];
}

export interface ChartEvent {
  readonly index: number;
  readonly tone: Tone;
  readonly text: string;
}

const HEIGHT = 200;
const PAD = { top: 24, right: 10, bottom: 24, left: 62 };
const charts = new Map<string, Chart>();

/** Повертає місце під графік; малює його `mountCharts`, коли розмітка вже на сторінці. */
export function chart(id: string, definition: Chart): string {
  charts.set(id, definition);
  const legend =
    definition.series.length < 2
      ? ''
      : `<div class="legend">${definition.series.map((s, i) => `<span><i class="key key--${i + 1}"></i>${esc(s.name)}</span>`).join('')}</div>`;
  return `<figure class="chart"><figcaption>${esc(definition.title)}</figcaption>${legend}<div class="chart__box" data-chart="${id}"></div></figure>`;
}

const resize = new ResizeObserver((entries) => {
  for (const { target } of entries) draw(target as HTMLElement);
});

export function mountCharts(root: HTMLElement): void {
  resize.disconnect();
  for (const box of root.querySelectorAll<HTMLElement>('[data-chart]')) {
    draw(box);
    resize.observe(box);
  }
}

function niceTicks(low: number, high: number): number[] {
  if (low === high) high += Math.abs(high) * 0.1 || 1;
  const span = high - low;
  const raw = span / 4;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let t = Math.floor(low / step) * step; t < high + step; t += step) ticks.push(Number(t.toPrecision(12)));
  return ticks;
}

function draw(box: HTMLElement): void {
  const definition = charts.get(box.dataset['chart'] ?? '');
  const width = Math.floor(box.clientWidth);
  if (!definition || width < 60 || box.dataset['width'] === String(width)) return;
  box.dataset['width'] = String(width);

  const all = definition.series.flatMap((s) => s.values);
  const length = Math.max(...definition.series.map((s) => s.values.length));
  const ticks = niceTicks(Math.min(...all, ...(definition.fromZero ? [0] : [])), Math.max(...all));
  const [bottom, top] = [ticks[0] ?? 0, ticks[ticks.length - 1] ?? 1];
  const x = (i: number): number => PAD.left + (i / Math.max(1, length - 1)) * (width - PAD.left - PAD.right);
  const y = (v: number): number => PAD.top + (1 - (v - bottom) / (top - bottom || 1)) * (HEIGHT - PAD.top - PAD.bottom);

  const grid = ticks
    .map((t) => `<line class="${t === 0 ? 'axis' : 'grid'}" x1="${PAD.left}" x2="${width - PAD.right}" y1="${y(t)}" y2="${y(t)}"/><text x="${PAD.left - 8}" y="${y(t) + 4}" text-anchor="end">${esc(definition.format(t))}</text>`)
    .join('');
  const dates = [0, Math.floor((length - 1) / 2), length - 1]
    .filter((v, i, list) => list.indexOf(v) === i)
    .map((i, n, list) => `<text x="${x(i)}" y="${HEIGHT - 6}" text-anchor="${n === 0 ? 'start' : n === list.length - 1 ? 'end' : 'middle'}">${esc(definition.label(i))}</text>`)
    .join('');
  const lines = definition.series
    .map((s, n) => `<polyline class="line line--${n + 1}" points="${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>`)
    .join('');
  // Тло під єдиною лінією: видно масу, а не лише напрям.
  const only = definition.series.length === 1 ? definition.series[0] : undefined;
  const area = only && only.values.length > 1
    ? `<path class="area" d="M${x(0).toFixed(1)} ${y(Math.max(bottom, 0)).toFixed(1)}L${only.values.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}L${x(only.values.length - 1).toFixed(1)} ${y(Math.max(bottom, 0)).toFixed(1)}Z"/>`
    : '';
  const events = definition.events ?? [];
  const pins = events
    .map((e) => `<circle class="event event--${e.tone}" r="6" cx="${x(e.index).toFixed(1)}" cy="${y(definition.series[0]?.values[e.index] ?? 0).toFixed(1)}"/>`)
    .join('');
  const ends = definition.series
    .map((s, n) => `<circle class="dot dot--${n + 1}" r="4" cx="${x(s.values.length - 1)}" cy="${y(s.values[s.values.length - 1] ?? 0)}"/>`)
    .join('');
  const mark = definition.mark;
  const event =
    mark && mark.index > 0 && mark.index < length
      ? `<line class="mark" x1="${x(mark.index)}" x2="${x(mark.index)}" y1="${PAD.top}" y2="${HEIGHT - PAD.bottom}"/><text class="mark-text" x="${x(mark.index) + (x(mark.index) > width - 90 ? -5 : 5)}" y="${PAD.top - 8}" text-anchor="${x(mark.index) > width - 90 ? 'end' : 'start'}">${esc(mark.text)}</text>`
      : '';
  box.innerHTML = `<svg width="${width}" height="${HEIGHT}" role="img" aria-label="${esc(definition.title)}">${grid}${area}${event}${lines}${ends}${pins}${dates}<line class="cross" y1="${PAD.top}" y2="${HEIGHT - PAD.bottom}" visibility="hidden"/></svg><div class="tip" hidden></div>`;

  const cross = box.querySelector('.cross') as SVGLineElement;
  const tip = box.querySelector('.tip') as HTMLElement;
  const hide = (): void => {
    cross.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  };
  box.onpointerleave = hide;
  box.onpointermove = (event) => {
    const at = event.clientX - box.getBoundingClientRect().left;
    const index = Math.round(((at - PAD.left) / (width - PAD.left - PAD.right)) * (length - 1));
    if (index < 0 || index >= length) return hide();
    cross.setAttribute('x1', String(x(index)));
    cross.setAttribute('x2', String(x(index)));
    cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(definition.label(index))}</b>${definition.series.map((s, n) => `<span><i class="key key--${n + 1}"></i>${esc(s.name)}: ${esc(definition.format(s.values[index] ?? 0))}</span>`).join('')}${events.filter((e) => e.index === index).map((e) => `<span class="tip__event">${esc(e.text)}</span>`).join('')}`;
    const left = x(index) + 12;
    tip.style.left = `${left + tip.offsetWidth > width ? Math.max(0, x(index) - tip.offsetWidth - 12) : left}px`;
  };
}

/** Один рядок смужки: підпис, стовпчик, значення. */
export interface Bar {
  readonly label: string;
  readonly value: number;
  readonly text: string;
  readonly strong?: boolean;
}

/** Водоспад: кожна смужка починається там, де скінчилась попередня, а підсумок — від нуля. */
export function waterfall(rows: readonly Bar[]): string {
  let sum = 0;
  const spans = rows.map((r) => {
    const from = r.strong ? 0 : sum;
    if (!r.strong) sum += r.value;
    return { row: r, from, to: from + r.value };
  });
  const low = Math.min(0, ...spans.flatMap((s) => [s.from, s.to]));
  const high = Math.max(0, ...spans.flatMap((s) => [s.from, s.to]));
  const at = (v: number): number => ((v - low) / (high - low || 1)) * 100;
  return `<div class="bars">${spans
    .map(({ row, from, to }) => {
      const kind = row.strong ? (row.value < 0 ? 'bar__loss' : 'bar__total') : row.value < 0 ? 'bar__minus' : 'bar__plus';
      return `<div class="bar${row.strong ? ' bar--strong' : ''}"><span class="bar__label">${esc(row.label)}</span><span class="bar__track"><i class="${kind}" style="left:${at(Math.min(from, to)).toFixed(2)}%;width:${Math.max(0.5, Math.abs(at(to) - at(from))).toFixed(2)}%"></i><b style="left:${at(0).toFixed(2)}%"></b></span><span class="bar__value">${esc(row.text)}</span></div>`;
    })
    .join('')}</div>`;
}

/** Склад цілого: одна смуга, розділена на частини, з підписами під нею. */
export function stack(parts: readonly { readonly label: string; readonly value: number; readonly text: string }[]): string {
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0) || 1;
  return `<div class="stack-bar">${parts.map((p, i) => `<i class="part part--${i + 1}" style="flex-grow:${(Math.max(0, p.value) / total).toFixed(4)}"${p.value > 0 ? '' : ' hidden'}></i>`).join('')}</div><ul class="stack-list">${parts
    .map((p, i) => `<li><i class="key part--${i + 1}"></i><span>${esc(p.label)}</span><b>${esc(p.text)}</b></li>`)
    .join('')}</ul>`;
}
