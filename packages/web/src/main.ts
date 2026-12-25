/** Оболонка: стартовий екран, шапка, розділи, панель подробиць, хід часу. */

import './styles.css';
import './street.css';
import type { CommandParams } from '@uabanksim/core';
import { toMln } from '@uabanksim/core';
import { SCENARIOS, listScenarios, type SavedGame, type ScenarioId } from '@uabanksim/data';
import { KPI_TITLES, isUpperBound, spendable, type RegionId } from '@uabanksim/modules';
import { mountCharts } from './charts.ts';
import { animateFlow } from './flow.ts';
import { icon } from './icons.ts';
import { leverById } from './levers.ts';
import { rosette } from './rosette.ts';
import {
  beginTurn,
  dropSave,
  isPlayable,
  readSave,
  restoreSession,
  snapshot,
  startSession,
  verdict,
  writeSave,
  type Session,
  type Verdict,
} from './session.ts';
import { bank, playerCases } from './tabs/bank.ts';
import { map } from './tabs/map.ts';
import { market } from './tabs/market.ts';
import { board, reports } from './tabs/oversight.ts';
import { sheetHtml, type SheetId } from './tabs/sheets.ts';
import { coverScene, street, streetHtml } from './street.ts';
import { esc, facts, percent, plural, uah, weeksText } from './text.ts';

const TABS = {
  bank: 'Банк',
  map: 'Карта',
  market: 'Ринок',
  board: 'Рада і НБУ',
  reports: 'Звіти',
} as const;
type Tab = keyof typeof TABS;

/** Скільки тижнів щонайбільше триває хід «До події». */
const LONG_TURN = 12;
/** Пауза між тижнями, щоб було видно, як рухаються гроші. */
const BEAT = 190;

/** Стан екрана; у збереження не потрапляє. */
interface Screen {
  session: Session | null;
  result: Verdict | null;
  chosen: ScenarioId | null;
  tab: Tab;
  period: string;
  message: string;
  saved: SavedGame | null;
  /** У браузері лежить гра за старими правилами: відкрити її не можна. */
  outdated: boolean;
  /** Спокійний старт: казначейство й ризики ведуть заступники. */
  calm: boolean;
  sheet: SheetId | null;
  /** Кнопка, з якої відкрили панель: туди повернеться фокус. */
  opener: string;
  region: RegionId;
  caseId: number | null;
  /** Чи розгорнуто поради на вузькому екрані. */
  allTips: boolean;
  /** Таймер ходу «До події». */
  running: number | null;
}

const root = document.getElementById('app') as HTMLElement;
const screen: Screen = { session: null, result: null, chosen: null, tab: 'bank', period: '4', message: '', saved: null, outdated: false, calm: true, sheet: null, opener: '', region: 'kyiv', caseId: null, allTips: false, running: null };

// --- Стартовий екран --------------------------------------------------------------

function intro(): string {
  const { saved, chosen } = screen;
  const resume = saved
    ? `<div class="resume"><p><b>${esc(SCENARIOS[saved.scenario].title)}</b>, прожито ${weeksText(saved.ticks)}</p><button type="button" class="button button--light" data-do="resume">Продовжити</button></div>`
    : screen.outdated
      ? '<p class="resume__old">Попередню гру відкрити не можна: гра оновилась, і правила змінились. Почніть нову.</p>'
      : '';
  const cards = listScenarios()
    .map(
      (s) =>
        `<button type="button" class="scenario" data-do="choose" data-value="${s.id}" aria-pressed="${chosen === s.id}">${street(coverScene(s.id), 'street--card')}<span>${s.startYear}–${s.startYear + Math.floor(((s.startMonth - 1) + s.weeks / 4 - 1) / 12)} · ${esc(s.difficulty)}</span><b>${esc(s.title)}</b><p>${esc(s.summary)}</p></button>`,
    )
    .join('');
  return `<header class="hero"><div class="hero__text"><h1>Керуйте українським банком</h1>
      <p>Щотижня хтось приносить гроші, хтось просить у борг, а хтось пише, що вас ось-ось закриють. Рішення — за вами, бухгалтерія — справжня.</p>${resume}</div>${rosette()}</header>
    <main class="band"><h2>${saved ? 'Або почніть заново' : 'Оберіть, де почати'}</h2><div class="scenarios">${cards}</div>${chosen ? briefing(chosen) : ''}</main>`;
}

function briefing(id: ScenarioId): string {
  const s = SCENARIOS[id];
  const goals = s.board.kpis
    .filter((k) => k.untilQuarter === undefined)
    .map((k) => [KPI_TITLES[k.id], `${isUpperBound(k.id) ? 'до' : 'від'} ${percent(k.target, 0)}${(k.fromQuarter ?? 1) > 1 ? ` з ${k.fromQuarter}-го кварталу` : ''}`] as const);
  return `<section class="briefing" id="briefing"><div><h2>${esc(s.bankName)}</h2>${s.briefing.map((p) => `<p>${esc(p)}</p>`).join('')}
    ${id === 'career' ? '<p class="hint">Почнете з роздробу. Решту напрямів отримаєте з підвищеннями.</p>' : `<div class="options modes" role="group" aria-label="Скільки брати на себе">${mode(true, 'Спокійно', 'Казначейство й ризики ведуть заступники. Забрати їх можна будь-коли.')}${mode(false, 'Повний контроль', 'Кожне рішення — ваше, від доларів до резервів.')}</div>`}
    <button type="button" class="button button--main button--big" data-do="start">Прийняти справи</button></div>
    <div><h3>Чого чекає рада</h3>${facts(goals)}<p class="hint">Каденція — ${plural(Math.round(s.weeks / 48), 'рік', 'роки', 'років')}. У місяці чотири тижні, гра зберігається сама.</p></div></section>`;
}

const mode = (calm: boolean, title: string, note: string): string =>
  `<button type="button" class="option${screen.calm === calm ? ' option--on' : ''}" id="mode-${calm ? 'calm' : 'full'}" data-do="mode" data-value="${calm ? 'calm' : 'full'}" aria-pressed="${screen.calm === calm}"><b>${title}</b><span>${note}</span></button>`;

// --- Гра ---------------------------------------------------------------------------

function game(session: Session): string {
  const { sim } = session;
  const open = playerCases(sim);
  const burning = open.filter((c) => c.expiresWeek <= sim.ticks);
  // Заробіток, а не зміна капіталу: внесок акціонерів чи купівля банку — не прибуток.
  const change = toMln(sim.incomeOver(4).netProfit);
  const off = sim.state.isAlive ? '' : ' disabled';
  const steps =
    screen.running === null
      ? `<button type="button" class="button button--main" id="step-week" data-do="week" aria-keyshortcuts="ArrowRight" title="Клавіша →"${off}>${icon('next')}Тиждень</button><button type="button" class="button" id="step-event" data-do="run"${off}>${icon('forward')}До події</button>`
      : `<button type="button" class="button button--main" id="step-stop" data-do="stop">${icon('stop')}Зупинити</button>`;
  const nav = (Object.keys(TABS) as Tab[])
    .map((id) => `<button type="button" role="tab" id="tab-${id}" aria-selected="${id === screen.tab}" aria-controls="panel" data-do="tab" data-value="${id}">${TABS[id]}${id === 'bank' && open.length > 0 ? `<i>${open.length}</i>` : ''}</button>`)
    .join('');
  const behind = screen.sheet ? ' inert' : '';
  return `<header class="top"${behind}><div class="top__row"><div class="top__bank"><b>${esc(sim.state.bankName)}</b><time>${esc(sim.calendar.format(sim.ticks))}</time></div>
      <dl class="top__key"><div><dt>Капітал</dt><dd>${esc(uah(sim.equity()))}</dd></div><div><dt>Прибуток за місяць</dt><dd>${Math.abs(change) < 0.05 ? '' : change < 0 ? '−' : '+'}${Math.abs(change).toLocaleString('uk-UA', { maximumFractionDigits: Math.abs(change) < 100 ? 1 : 0 })} млн</dd></div><div><dt>Вільні гроші</dt><dd>${esc(uah(spendable(sim)))}</dd></div></dl>
      <button type="button" class="button button--quiet top__exit" data-do="restart">Вийти</button></div>
      <div class="top__row top__row--nav"><nav class="tabs" role="tablist" aria-label="Розділи">${nav}</nav><div class="steps" role="group" aria-label="Прожити час">${steps}</div></div></header>
    <div class="status" role="status" aria-live="polite">${screen.message ? esc(screen.message) : burning.length > 0 ? `Цього тижня спливає строк: ${esc(burning.map((c) => c.title).join('; '))}` : ''}</div>
    ${screen.tab === 'bank' && screen.result === null ? `<div${behind}>${streetHtml(sim)}</div>` : ''}<main class="band" id="panel" role="tabpanel" aria-labelledby="tab-${screen.tab}"${behind}>${panel(session)}</main>${screen.sheet ? sheetHtml(session, screen.sheet, shownSheet !== screen.sheet) : ''}`;
}

/** Панель, що вже на екрані: повторно вона не виїжджає. */
let shownSheet: SheetId | null = null;

function panel(session: Session): string {
  switch (screen.tab) {
    case 'bank':
      return bank(session, screen.result, screen.caseId, screen.allTips);
    case 'map':
      return map(session.sim, screen.region);
    case 'market':
      return market(session);
    case 'board':
      return board(session);
    case 'reports':
      return reports(session, screen.period);
  }
}

/** Перемальовує екран, не гублячи фокус, прокрутку й відкриті подробиці. */
function render(): void {
  const focused = document.activeElement?.id;
  const scrolls = ['.tabs', '.sheet__body', '.feed', '.outside__view'].map((selector) => {
    const node = root.querySelector(selector);
    return [selector, node?.scrollLeft ?? null, node?.scrollTop ?? 0] as const;
  });
  const open = [...root.querySelectorAll<HTMLDetailsElement>('details[open]')].map((d) => d.id);
  const sameSheet = shownSheet === screen.sheet;
  // Розмітка нова, а рух триває: анімації беруть фазу з цього годинника.
  document.documentElement.style.setProperty('--now', `${(performance.now() / 1000).toFixed(2)}s`);
  root.innerHTML = screen.session ? game(screen.session) : intro();
  for (const [selector, left, top] of scrolls) {
    const node = root.querySelector(selector);
    if (!node || (selector === '.sheet__body' && !sameSheet)) continue;
    // Вулиця ширша за телефон: спершу показуємо середину, де банк.
    node.scrollLeft = left ?? (selector === '.outside__view' ? (node.scrollWidth - node.clientWidth) / 2 : 0);
    node.scrollTop = top;
  }
  for (const id of open) {
    const details = document.getElementById(id);
    if (details instanceof HTMLDetailsElement) details.open = true;
  }
  document.documentElement.classList.toggle('locked', screen.sheet !== null);
  if (!sameSheet && screen.sheet) document.getElementById('sheet-title')?.focus({ preventScroll: true });
  else if (!sameSheet && screen.opener) document.getElementById(screen.opener)?.focus({ preventScroll: true });
  else if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  shownSheet = screen.sheet;
  mountCharts(root);
  animateFlow(root);
}

function changed(session: Session): void {
  if (!session.sim.state.isAlive && screen.result === null) {
    screen.result = verdict(session);
    Object.assign(screen, { tab: 'bank', sheet: null });
    window.scrollTo(0, 0);
  }
  writeSave(session);
  render();
}

function command(type: string, params: CommandParams): void {
  const { session } = screen;
  if (!session) return;
  const result = session.sim.dispatch({ type, params });
  screen.message = result.ok ? '' : result.error;
  halt();
  changed(session);
}

function enter(session: Session): void {
  Object.assign(screen, { session, result: null, tab: 'bank', message: '', sheet: null, caseId: null, region: 'kyiv' });
  changed(session);
  window.scrollTo(0, 0);
}

// --- Хід часу ------------------------------------------------------------------------

function halt(): void {
  if (screen.running !== null) window.clearTimeout(screen.running);
  screen.running = null;
}

/** Кінець ходу: якщо з'явилась справа, показуємо її. */
function settle(session: Session, waiting: number): void {
  halt();
  if (playerCases(session.sim).length > waiting) {
    Object.assign(screen, { tab: 'bank', sheet: null, caseId: null });
    window.scrollTo(0, 0);
  }
  changed(session);
}

function live(weeks: number): void {
  const { session } = screen;
  if (!session?.sim.state.isAlive || screen.running !== null) return;
  screen.message = '';
  const waiting = playerCases(session.sim).length;
  const turn = beginTurn(session);
  let left = weeks;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const beat = (): void => {
    let more: boolean;
    do {
      left -= 1;
      more = turn.step() && left > 0;
    } while (more && calm);
    if (!more) return settle(session, waiting);
    screen.running = window.setTimeout(beat, BEAT);
    render();
  };
  beat();
}

const ACTIONS: Readonly<Record<string, (value: string) => void>> = {
  choose(value) {
    screen.chosen = value as ScenarioId;
    render();
    document.getElementById('briefing')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  },
  start() {
    if (!screen.chosen) return;
    const session = startSession(screen.chosen);
    if (screen.calm && screen.chosen !== 'career') {
      for (const area of ['treasury', 'risk']) session.sim.dispatch({ type: 'area.delegate', params: { area, on: true } });
    }
    enter(session);
  },
  mode(value) {
    screen.calm = value === 'calm';
    render();
  },
  resume() {
    if (!screen.saved) return;
    try {
      enter(restoreSession(screen.saved));
    } catch {
      // Правила гри змінились, і старі рішення більше не відтворюються.
      dropSave();
      Object.assign(screen, { saved: null, outdated: true });
      render();
    }
  },
  restart() {
    const { session } = screen;
    halt();
    // Незавершена гра лишається під кнопкою «Продовжити».
    screen.saved = session?.sim.state.isAlive ? snapshot(session) : null;
    screen.outdated = false;
    Object.assign(screen, { session: null, result: null, chosen: null, message: '', sheet: null });
    render();
    window.scrollTo(0, 0);
  },
  week: () => live(1),
  run: () => live(LONG_TURN),
  stop() {
    halt();
    if (screen.session) changed(screen.session);
  },
  tab(value) {
    Object.assign(screen, { tab: value as Tab, message: '', sheet: null, opener: '' });
    render();
    root.querySelector(`#tab-${value}`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
    window.scrollTo(0, 0);
  },
  sheet(value) {
    if (screen.sheet === null) screen.opener = document.activeElement?.id ?? '';
    screen.sheet = value as SheetId;
    screen.message = '';
    render();
  },
  close() {
    screen.sheet = null;
    render();
  },
  tips() {
    screen.allTips = true;
    render();
  },
  region(value) {
    screen.region = value as RegionId;
    render();
    // На телефоні подробиці області лежать під картою.
    document.getElementById('region-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  },
  case(value) {
    screen.caseId = Number(value);
    render();
  },
  period(value) {
    screen.period = value;
    render();
  },
};

root.addEventListener('click', (event) => {
  const target = (event.target as Element).closest<HTMLElement | SVGElement>('[data-do], [data-command]');
  if (!target || (target instanceof HTMLButtonElement && target.disabled)) return;
  const { do: action, value = '', command: type, params = '{}' } = target.dataset;
  if (action) ACTIONS[action]?.(value);
  else if (type) command(type, JSON.parse(params) as CommandParams);
});

// Поки повзунок рухається, оновлюється лише прогноз; рішення — коли його відпустили.
root.addEventListener('input', (event) => {
  const input = event.target as HTMLInputElement;
  const lever = leverById(input.dataset['lever'] ?? '');
  if (!lever || !screen.session) return;
  const value = Number(input.value);
  const set = (id: string, text: string): void => {
    const node = document.getElementById(id);
    if (node) node.textContent = text;
  };
  set(`${input.id}-value`, lever.format(value));
  set(`${input.id}-effect`, lever.effect(screen.session.sim, value));
});

root.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const lever = leverById(input.dataset['lever'] ?? '');
  if (lever) command(lever.command, lever.params(Number(input.value)));
});

root.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  if (form.dataset['form'] === 'capital') command('board.capital', { mln: Number(data.get('mln')) });
  if (form.dataset['form'] === 'fx') {
    const direction = (event.submitter as HTMLButtonElement | null)?.value === 'sell' ? -1 : 1;
    command('treasury.fx', { usd: direction * Number(data.get('usd')) });
  }
});

root.addEventListener('keydown', (event) => {
  const tab = (event.target as Element).closest('[role=tab]');
  if (!tab || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return;
  const ids = Object.keys(TABS) as Tab[];
  const next = ids[(ids.indexOf(screen.tab) + (event.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length] as Tab;
  ACTIONS['tab']?.(next);
  document.getElementById(`tab-${next}`)?.focus();
});

// Стрілка вправо — наступний тиждень, Esc — закрити панель чи спинити час.
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (screen.sheet) ACTIONS['close']?.('');
    else if (screen.running !== null) ACTIONS['stop']?.('');
    return;
  }
  const busy = (event.target as Element).closest('input, [role=tab], .feed, .scroll');
  if (event.key !== 'ArrowRight' || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || busy || screen.sheet) return;
  live(1);
});

// --- Запуск ------------------------------------------------------------------------------

interface HotHost {
  readonly data?: { readonly game?: SavedGame };
  ready?(start: (data?: { readonly game?: SavedGame }) => void): void;
  snapshot?(take: () => unknown): void;
}
/** Середовище claude.ai оновлює сторінку на місці й уміє передати їй стан. */
const hot = (window as { claude?: { hot?: HotHost } }).claude?.hot;
hot?.snapshot?.(() => (screen.session?.sim.state.isAlive ? { game: snapshot(screen.session) } : {}));

function boot(data?: { readonly game?: SavedGame }): void {
  const saved = data?.game ?? readSave();
  screen.saved = saved && isPlayable(saved) ? saved : null;
  screen.outdated = saved !== null && screen.saved === null;
  if (data?.game && screen.saved) ACTIONS['resume']?.('');
  else render();
}

if (hot?.ready) hot.ready(boot);
else boot(hot?.data);
