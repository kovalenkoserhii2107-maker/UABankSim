import { WEEKS_IN_YEAR, scale, toMln, type LogRecord, type OpenCase, type Simulation } from '@uabanksim/core';
import {
  AREA_TITLES,
  KPI_TITLES,
  boardState,
  depositsState,
  injectionLimit,
  isUpperBound,
  kpiActive,
  kpiMet,
  kpiValue,
  type CareerState,
  type KpiId,
} from '@uabanksim/modules';
import { chart, divergingBars } from '../charts.ts';
import type { Session, Verdict } from '../session.ts';
import { badge, esc, facts, negate, percent, ratioText, signed, uah, weeksText, type Tone } from '../text.ts';
import { section } from './common.ts';

export function cabinet(session: Session, result: Verdict | null): string {
  const { sim } = session;
  return `${result ? finale(session, result) : ''}
    <div class="split">
      <div>${sim.state.isAlive ? cases(sim) : ''}${section('Що зрушило прибуток за місяць', profitDrivers(sim))}${charts(session)}${section('Стрічка подій', feed(session))}</div>
      <aside>${section('Пульс банку', pulse(sim))}${section('План ради', plan(sim))}</aside>
    </div>`;
}

// --- Справи -------------------------------------------------------------------

export const playerCases = (sim: Simulation): readonly OpenCase[] => sim.state.isAlive ? sim.openCases.filter((c) => !sim.state.isDeputised(c.area)) : [];

function cases(sim: Simulation): string {
  const open = playerCases(sim);
  if (open.length === 0) {
    return `<section class="calm"><h2>Справ на столі немає</h2><p>${
      sim.ticks === 0
        ? 'Перший день. Погляньте на ставки й скоринг у «Роздробі», а тоді проживіть перший тиждень.'
        : 'Можна проживати час далі: гра спиниться, щойно знадобиться ваше рішення.'
    }</p></section>`;
  }
  return `<section class="cases"><h2>На столі: ${open.length}</h2>${open.map((c) => caseCard(sim, c)).join('')}</section>`;
}

function caseCard(sim: Simulation, c: OpenCase): string {
  const left = c.expiresWeek - sim.ticks + 1;
  return `<article class="case${c.urgent ? ' case--urgent' : ''}">
    <header><span>${esc(c.from)}</span><span class="case__due">${left <= 1 ? 'вирішити цього тижня' : `ще ${weeksText(left)}`}</span></header>
    <h3>${esc(c.title)}</h3><p>${esc(c.body)}</p>${c.facts ? facts(c.facts) : ''}
    <div class="options">${c.options
      .map(
        (o) =>
          `<button type="button" class="option" data-command="case.resolve" data-params="${esc(JSON.stringify({ id: c.id, option: o.id }))}"><b>${esc(o.label)}</b><span>${esc(o.hint)}</span></button>`,
      )
      .join('')}</div>
    ${c.advice ? `<p class="advice"><b>${esc(AREA_TITLES[c.area])} радить «${esc(c.options.find((o) => o.id === c.advice?.option)?.label ?? '')}».</b> ${esc(c.advice.text)}</p>` : ''}
    <p class="case__default">Без відповіді: ${esc(c.options.find((o) => o.id === c.fallback)?.label ?? '')}</p>
  </article>`;
}

// --- Прибуток --------------------------------------------------------------------

function profitDrivers(sim: Simulation): string {
  if (sim.ticks === 0) return '<p class="hint">З’явиться після першого тижня: що принесло гроші, а що їх з’їло.</p>';
  const i = sim.incomeOver(4);
  const row = (label: string, value: typeof i.netProfit, strong = false) => ({ label, value: toMln(value), text: signed(value), strong });
  const rows = [
    row('Чисті відсотки', i.netInterestIncome),
    row('Комісії', i.feeIncome),
    row('Курс і торгівля', i.tradingResult),
    row('Люди, офіси, ІТ', negate({ ...i.totalOperatingCost, minor: i.totalOperatingCost.minor - i.marketingCost.minor })),
    row('Реклама й залучення', negate(i.marketingCost)),
    row('Резерви під кредити', negate(i.provisionCharge)),
    row('Штрафи та втрати', negate({ ...i.penalties, minor: i.penalties.minor + i.otherLoss.minor })),
    row('Податок', negate(i.tax)),
  ].filter((r) => r.value !== 0);
  return divergingBars([...rows, row('Чистий прибуток', i.netProfit, true)]);
}

function charts({ history, sim }: Session): string {
  if (history.length < 6) return '';
  const label = (i: number): string => sim.calendar.formatShort(history[i]?.week ?? 0);
  // Витрати проводять наприкінці місяця, тож капітал показуємо за місяцями: інакше графік — пилка.
  const months = history.filter((h) => h.week % 4 === 0);
  const war = warWeek(sim);
  const mark = war === null ? {} : { mark: { index: war, text: '24 лютого' } };
  const mln = (v: number): string => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} млрд` : `${Math.round(v).toLocaleString('uk-UA')} млн`);
  return `<div class="pair">${chart('equity', { title: 'Капітал', series: [{ name: 'Капітал', values: months.map((h) => h.equity) }], label: (i) => label(i * 4), format: mln, ...(war === null ? {} : { mark: { index: war / 4, text: '24 лютого' } }) })}
    ${chart('volumes', { title: 'Кошти клієнтів і кредити', series: [{ name: 'Кошти клієнтів', values: history.map((h) => h.deposits) }, { name: 'Кредити', values: history.map((h) => h.loans) }], label, format: mln, fromZero: true, ...mark })}</div>`;
}

function warWeek(sim: Simulation): number | null {
  if (sim.calendar.startYear > 2022 || sim.date.year < 2022) return null;
  const week = sim.calendar.weekOfMonthStart(2022, 2) + 3;
  return week < sim.ticks ? week + 1 : null;
}

// --- Пульс ------------------------------------------------------------------------

interface Meter {
  readonly label: string;
  readonly text: string;
  /** Положення на шкалі 0..1. */
  readonly level: number;
  /** Де на шкалі межа. */
  readonly limit?: number;
  readonly tone: Tone;
  readonly note: string;
}

const toneBy = (value: number, bad: number, warn: number): Tone => (value < bad ? 'bad' : value < warn ? 'warn' : 'good');

function meters(sim: Simulation): readonly Meter[] {
  const r = sim.ratios();
  const { panic } = depositsState(sim);
  const { confidence } = boardState(sim);
  const { reputation, regulatorAttention } = sim.state;
  const forgiven = sim.macro.forbearance;
  return [
    { label: 'Довіра ради', text: `${Math.round(confidence)} зі 100`, level: confidence / 100, tone: toneBy(confidence, 25, 45), note: 'Нуль — звільнення' },
    { label: 'Капітал, Н2', text: ratioText(r.h2), level: Math.min(1, r.h2 / 0.4), limit: 0.25, tone: toneBy(r.h2, 0.1, 0.13), note: forgiven ? 'Мінімум 10%, та НБУ зараз не карає' : 'Мінімум 10%' },
    { label: 'Ліквідність, LCR', text: r.lcr > 9.99 ? 'понад 1000%' : percent(r.lcr, 0), level: Math.min(1, r.lcr / 4), limit: 0.25, tone: toneBy(r.lcr, 1, 1.4), note: 'Мінімум 100%' },
    { label: 'Репутація', text: percent(reputation, 0), level: reputation, tone: toneBy(reputation, 0.3, 0.45), note: 'Від неї залежить, чи несуть вам гроші' },
    { label: 'Паніка вкладників', text: panic < 0.02 ? 'немає' : percent(panic, 0), level: panic, tone: panic > 0.3 ? 'bad' : panic > 0.1 ? 'warn' : 'good', note: 'Росте за тижні, вщухає місяцями' },
    { label: 'Увага НБУ', text: `${Math.round(regulatorAttention)} зі 100`, level: regulatorAttention / 100, tone: regulatorAttention > 60 ? 'bad' : regulatorAttention > 30 ? 'warn' : 'good', note: 'На сотні приходить перевірка' },
  ];
}

const pulse = (sim: Simulation): string =>
  `<ul class="meters">${meters(sim)
    .map(
      (m) =>
        `<li><div><span>${esc(m.label)}</span><b>${esc(m.text)}</b></div><div class="meter meter--${m.tone}"><i style="width:${(Math.max(0, m.level) * 100).toFixed(1)}%"></i>${m.limit === undefined ? '' : `<s style="left:${m.limit * 100}%"></s>`}</div><small>${esc(m.note)}${m.tone === 'good' ? '' : ` ${badge(m.tone)}`}</small></li>`,
    )
    .join('')}</ul>`;

// --- Рада ----------------------------------------------------------------------------

const kpiText = (id: KpiId, value: number): string => (id === 'h2' ? ratioText(value) : id === 'lcr' && value > 9.99 ? 'понад 1000%' : percent(value, id === 'lcr' ? 0 : 1));

function plan(sim: Simulation): string {
  const board = boardState(sim);
  const quarter = board.reviews.length + 1;
  const active = board.kpis.filter((k) => kpiActive(k, quarter));
  const later = board.kpis.filter((k) => (k.fromQuarter ?? 1) > quarter);
  const rows = active
    .map((k) => {
      const value = kpiValue(sim, k.id);
      return `<li><span>${esc(KPI_TITLES[k.id])}</span><b>${esc(kpiText(k.id, value))}</b><small>${isUpperBound(k.id) ? 'не більше' : 'не менше'} ${esc(percent(k.target, 0))}</small>${badge(kpiMet(k, value) ? 'good' : 'bad', kpiMet(k, value) ? 'виконано' : 'нижче плану')}</li>`;
    })
    .join('');
  const soon = later
    .map((k) => `${KPI_TITLES[k.id]} — ${isUpperBound(k.id) ? 'не більше' : 'від'} ${percent(k.target, 0)} з ${k.fromQuarter ?? 1}-го кварталу`)
    .join('; ');
  const career = sim.state.hasSlice('career') ? sim.state.slice<CareerState>('career') : null;
  return `${career ? `<p class="hint">Ваша посада: ${esc(career.ranks[career.rank] ?? '')}.</p>` : ''}<ul class="kpis">${rows}</ul>${soon ? `<p class="hint">Згодом: ${esc(soon)}.</p>` : ''}${capitalForm(sim)}`;
}

function capitalForm(sim: Simulation): string {
  if (sim.state.isDeputised('board') || !sim.state.isAlive) return '';
  const { limit, refusal } = injectionLimit(sim);
  if (refusal) return `<p class="hint">Капітал від акціонерів: ${esc(refusal.toLowerCase())}.</p>`;
  const most = Math.floor(toMln(limit));
  const wanted = Math.round(toMln(scale(limit, 0.5)));
  return `<form class="inline" data-form="capital"><label for="capital-mln">Попросити капітал, млн ₴</label><input id="capital-mln" name="mln" type="number" min="1" max="${most}" step="1" value="${wanted}" inputmode="numeric" required /><button class="button" type="submit">Попросити</button><p class="hint">До ${esc(uah(limit))}, раз на рік. Довіра ради −14.</p></form>`;
}

// --- Стрічка ---------------------------------------------------------------------------

const TONE: Readonly<Record<LogRecord['severity'], string>> = { info: 'plain', success: 'good', warning: 'warn', critical: 'bad' };
const WORD: Readonly<Record<LogRecord['severity'], string>> = { info: '', success: 'добре', warning: 'увага', critical: 'важливо' };

function feed({ sim, fresh }: Session): string {
  const latest = new Set(fresh);
  const records = [...sim.logs].reverse().slice(0, 30);
  if (records.length === 0) return '<p class="hint">Поки що тихо.</p>';
  return `<ol class="feed">${records
    .map((r) => `<li class="feed__item feed__item--${TONE[r.severity]}${latest.has(r) ? ' feed__item--new' : ''}"><time>${esc(sim.calendar.format(r.week))}${WORD[r.severity] ? ` · ${WORD[r.severity]}` : ''}</time>${esc(r.message)}</li>`)
    .join('')}</ol>`;
}

// --- Кінець гри --------------------------------------------------------------------------

function finale({ sim, history }: Session, result: Verdict): string {
  const lost = sim.state.outcome?.kind === 'defeat';
  const mln = (v: number): string => `${v < 0 ? '−' : ''}${Math.round(Math.abs(v)).toLocaleString('uk-UA')} млн ₴`;
  return `<section class="finale${lost ? ' finale--lost' : ''}" id="finale"><p>${esc(sim.calendar.format(sim.week))}</p><h2>${esc(result.grade)}</h2>
    <p>${esc(sim.state.outcome?.message ?? '')} ${esc(result.text)}</p>
    ${facts([
      ['Створено вартості', mln(result.created)],
      ['Заступники без вас', result.deputiesSurvived ? mln(result.deputies) : 'теж утратили б банк'],
      ['Клієнтів', `${Math.round(history[0]?.clients ?? 0).toLocaleString('uk-UA')} → ${Math.round(history[history.length - 1]?.clients ?? 0).toLocaleString('uk-UA')}`],
      ['Прожито', `${(sim.ticks / WEEKS_IN_YEAR).toLocaleString('uk-UA', { maximumFractionDigits: 1 })} року`],
    ])}
    <p class="hint">Створена вартість — на скільки зріс капітал відтоді, як ви прийняли банк, плюс дивіденди, мінус нові внески акціонерів.</p>
    <button type="button" class="button button--main" data-do="restart">Нова гра</button></section>`;
}
