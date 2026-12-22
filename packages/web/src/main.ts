/** Оболонка: стартовий екран, шапка, вкладки, обробка дій. */

import './styles.css';
import type { CommandParams } from '@uabanksim/core';
import { toMln } from '@uabanksim/core';
import { SCENARIOS, listScenarios, type SavedGame, type ScenarioId } from '@uabanksim/data';
import { KPI_TITLES, isUpperBound } from '@uabanksim/modules';
import { mountCharts } from './charts.ts';
import { leverById } from './levers.ts';
import { rosette } from './rosette.ts';
import {
  advance,
  dropSave,
  readSave,
  restoreSession,
  snapshot,
  startSession,
  verdict,
  writeSave,
  type Session,
  type Verdict,
} from './session.ts';
import { business, network, retail, treasury } from './tabs/desks.ts';
import { cabinet, playerCases } from './tabs/cabinet.ts';
import { reports, risk } from './tabs/oversight.ts';
import { esc, facts, percent, plural, uah, weeksText } from './text.ts';

const TABS = {
  cabinet: 'Кабінет',
  retail: 'Роздріб',
  business: 'Бізнес',
  treasury: 'Казначейство',
  network: 'Мережа',
  risk: 'НБУ і ризики',
  reports: 'Звіти',
} as const;
type Tab = keyof typeof TABS;

/** Перемикання вкладок і періодів — стан екрана, у збереження не потрапляє. */
interface Screen {
  session: Session | null;
  result: Verdict | null;
  chosen: ScenarioId | null;
  tab: Tab;
  period: string;
  message: string;
  saved: SavedGame | null;
}

const root = document.getElementById('app') as HTMLElement;
const screen: Screen = { session: null, result: null, chosen: null, tab: 'cabinet', period: '4', message: '', saved: null };

// --- Стартовий екран --------------------------------------------------------------

function intro(): string {
  const { saved, chosen } = screen;
  const resume = saved
    ? `<div class="resume"><p><b>${esc(SCENARIOS[saved.scenario].title)}</b>, прожито ${weeksText(saved.ticks)}</p><button type="button" class="button button--light" data-do="resume">Продовжити</button></div>`
    : '';
  const cards = listScenarios()
    .map(
      (s) =>
        `<button type="button" class="scenario" data-do="choose" data-value="${s.id}" aria-pressed="${chosen === s.id}"><span>${s.startYear}–${s.startYear + Math.floor(((s.startMonth - 1) + s.weeks / 4 - 1) / 12)} · ${esc(s.difficulty)}</span><b>${esc(s.title)}</b><p>${esc(s.summary)}</p></button>`,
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
    <button type="button" class="button button--main" data-do="start">Прийняти справи</button></div>
    <div><h3>Чого чекає рада</h3>${facts(goals)}<p class="hint">Каденція — ${plural(Math.round(s.weeks / 48), 'рік', 'роки', 'років')}. У місяці чотири тижні, гра зберігається сама.</p></div></section>`;
}

// --- Гра ---------------------------------------------------------------------------

function game(session: Session): string {
  const { sim, history } = session;
  const open = playerCases(sim);
  const burning = open.filter((c) => c.expiresWeek <= sim.ticks);
  const alive = sim.state.isAlive;
  const month = history[Math.max(0, history.length - 5)];
  const change = toMln(sim.equity()) - (month?.equity ?? 0);
  const step = (weeks: number, label: string, main = false): string =>
    `<button type="button" class="button ${main ? 'button--main' : ''}" data-do="advance" data-value="${weeks}"${alive ? '' : ' disabled'}>${label}</button>`;
  const nav = (Object.keys(TABS) as Tab[])
    .map((id) => `<button type="button" role="tab" id="tab-${id}" aria-selected="${id === screen.tab}" aria-controls="panel" data-do="tab" data-value="${id}">${TABS[id]}${id === 'cabinet' && open.length > 0 ? `<i>${open.length}</i>` : ''}</button>`)
    .join('');
  return `<header class="top"><div class="top__row"><div class="top__bank"><b>${esc(sim.state.bankName)}</b><time>${esc(sim.calendar.format(sim.ticks))}</time></div>
      <dl class="top__key"><div><dt>Капітал</dt><dd>${esc(uah(sim.equity()))}</dd></div><div><dt>За місяць</dt><dd>${change < 0 ? '−' : '+'}${Math.abs(change).toLocaleString('uk-UA', { maximumFractionDigits: Math.abs(change) < 100 ? 1 : 0 })} млн</dd></div><div><dt>Долар</dt><dd>${sim.macro.fx.USD.toLocaleString('uk-UA', { maximumFractionDigits: 2 })} ₴</dd></div></dl>
      <div class="top__steps" role="group" aria-label="Прожити час">${step(1, 'Тиждень', true)}${step(4, 'Місяць')}${step(12, 'Квартал')}<button type="button" class="button button--quiet" data-do="restart">Вийти</button></div></div>
      <nav class="tabs" role="tablist" aria-label="Розділи">${nav}</nav></header>
    <div class="status" role="status" aria-live="polite">${screen.message ? esc(screen.message) : burning.length > 0 ? `Цього тижня спливає строк: ${esc(burning.map((c) => c.title).join('; '))}` : ''}</div>
    <main class="band" id="panel" role="tabpanel" aria-labelledby="tab-${screen.tab}">${panel(session)}</main>`;
}

function panel(session: Session): string {
  const { sim } = session;
  switch (screen.tab) {
    case 'cabinet':
      return cabinet(session, screen.result);
    case 'retail':
      return retail(sim);
    case 'business':
      return business(sim);
    case 'treasury':
      return treasury(sim);
    case 'network':
      return network(sim);
    case 'risk':
      return risk(session);
    case 'reports':
      return reports(session, screen.period);
  }
}

/** Перемальовує екран, не гублячи фокус, прокрутку вкладок і відкриті подробиці. */
function render(): void {
  const focused = document.activeElement?.id;
  const tabsAt = root.querySelector('.tabs')?.scrollLeft ?? 0;
  const details = root.querySelector('details')?.open ?? false;
  root.innerHTML = screen.session ? game(screen.session) : intro();
  const tabs = root.querySelector('.tabs');
  if (tabs) tabs.scrollLeft = tabsAt;
  const next = root.querySelector('details');
  if (next) next.open = details;
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  mountCharts(root);
}

function changed(session: Session): void {
  if (!session.sim.state.isAlive && screen.result === null) {
    screen.result = verdict(session);
    screen.tab = 'cabinet';
  }
  writeSave(session);
  render();
}

function command(type: string, params: CommandParams): void {
  const { session } = screen;
  if (!session) return;
  const result = session.sim.dispatch({ type, params });
  screen.message = result.ok ? '' : result.error;
  changed(session);
}

function enter(session: Session): void {
  Object.assign(screen, { session, result: null, tab: 'cabinet', message: '' });
  changed(session);
  window.scrollTo(0, 0);
}

const ACTIONS: Readonly<Record<string, (value: string) => void>> = {
  choose(value) {
    screen.chosen = value as ScenarioId;
    render();
    document.getElementById('briefing')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  },
  start() {
    if (screen.chosen) enter(startSession(screen.chosen));
  },
  resume() {
    if (!screen.saved) return;
    try {
      enter(restoreSession(screen.saved));
    } catch {
      // Правила гри змінились, і старі рішення більше не відтворюються.
      dropSave();
      screen.saved = null;
      render();
    }
  },
  restart() {
    const { session } = screen;
    // Незавершена гра лишається під кнопкою «Продовжити».
    screen.saved = session?.sim.state.isAlive ? snapshot(session) : null;
    Object.assign(screen, { session: null, result: null, chosen: null, message: '' });
    render();
    window.scrollTo(0, 0);
  },
  advance(value) {
    const { session } = screen;
    if (!session) return;
    const waiting = playerCases(session.sim).length;
    advance(session, Number(value));
    screen.message = '';
    if (playerCases(session.sim).length > waiting) screen.tab = 'cabinet';
    changed(session);
  },
  tab(value) {
    screen.tab = value as Tab;
    screen.message = '';
    render();
    root.querySelector(`#tab-${value}`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
    window.scrollTo(0, 0);
  },
  period(value) {
    screen.period = value;
    render();
  },
};

root.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button');
  if (!button) return;
  const { do: action, value = '', command: type, params = '{}' } = button.dataset;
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
  screen.saved = saved && saved.scenario in SCENARIOS ? saved : null;
  if (data?.game && screen.saved) ACTIONS['resume']?.('');
  else render();
}

if (hot?.ready) hot.ready(boot);
else boot(hot?.data);
