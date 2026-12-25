/** Рада і НБУ: чого від вас чекають. Звіти: бухгалтерія без прикрас. */

import { RATIO_LIMITS, WEEKS_IN_YEAR, reportLineTitle, toMln, type Money, type Simulation } from '@uabanksim/core';
import {
  KPI_TITLES,
  RECAPITALISATION_WEEKS,
  STANCES,
  boardState,
  camels,
  fxLicenceSuspended,
  isUpperBound,
  kpiActive,
  kpiMet,
  kpiValue,
  regulatorState,
  type CareerState,
  type KpiId,
  type Stance,
} from '@uabanksim/modules';
import { chart } from '../charts.ts';
import { dial, lcrText } from '../health.ts';
import { choiceHtml } from '../levers.ts';
import type { Session } from '../session.ts';
import { badge, decimal, esc, facts, percent, ratioText, uah, weeksText, type Tone } from '../text.ts';
import { boardTable } from '../portraits.ts';
import { chronicle, profitDrivers } from './bank.ts';
import { areaBar, capitalForm, section, table } from './common.ts';

// --- Рада ----------------------------------------------------------------------------

const kpiText = (id: KpiId, value: number): string => (id === 'h2' ? ratioText(value) : id === 'lcr' ? lcrText(value) : percent(value));

function plan(sim: Simulation): string {
  const board = boardState(sim);
  const quarter = board.reviews.length + 1;
  const rows = board.kpis
    .filter((k) => kpiActive(k, quarter))
    .map((k) => {
      const value = kpiValue(sim, k.id);
      const met = kpiMet(k, value);
      return `<li class="goal goal--${met ? 'good' : 'bad'}"><span>${esc(KPI_TITLES[k.id])}</span>${dial(k.target > 0 ? value / (2 * k.target) : 0.5, met ? 'good' : 'bad', 0.5)}<b>${esc(kpiText(k.id, value))}</b><small>треба ${isUpperBound(k.id) ? 'до' : 'від'} ${esc(percent(k.target, 0))}</small>${badge(met ? 'good' : 'bad', met ? 'виконано' : 'нижче плану')}</li>`;
    })
    .join('');
  const soon = board.kpis
    .filter((k) => (k.fromQuarter ?? 1) > quarter)
    .map((k) => `${KPI_TITLES[k.id]} — ${isUpperBound(k.id) ? 'не більше' : 'від'} ${percent(k.target, 0)} з ${k.fromQuarter ?? 1}-го кварталу`)
    .join('; ');
  const career = sim.state.hasSlice('career') ? sim.state.slice<CareerState>('career') : null;
  return `${career ? `<p class="hint">Ваша посада: ${esc(career.ranks[career.rank] ?? '')}.</p>` : ''}<div class="plan"><div>${boardTable(board.confidence)}<p class="board-word">Довіра ради: <b>${Math.round(board.confidence)} зі 100</b></p></div><ul class="goals">${rows}</ul></div>${soon ? `<p class="hint">Згодом: ${esc(soon)}.</p>` : ''}<p class="hint">Рада підбиває підсумок щокварталу. Виконані пункти додають довіри, невиконані — забирають.</p>${capitalForm(sim)}`;
}

// --- НБУ -----------------------------------------------------------------------------

export function board({ sim, history }: Session): string {
  const r = sim.ratios();
  const { grades, total } = camels(sim);
  const state = regulatorState(sim);
  const locked = sim.state.isDeputised('risk') || !sim.state.isAlive;
  /** `level` і `limit` — місце на шкалі приладу: значення й межа НБУ. */
  const ratio = (code: string, title: string, text: string, rule: string, level: number, limit: number): string => {
    const bad = r.breaches.some((b) => b.code === code);
    return `<li class="goal goal--${bad ? 'bad' : 'good'}"><span>${title}</span>${dial(level, bad ? 'bad' : 'good', limit)}<b>${esc(text)}</b><small>${rule}</small>${bad ? badge('bad', 'порушено') : badge('good', 'виконано')}</li>`;
  };
  const ratios = [
    ratio('H1', 'Н1. Регулятивний капітал', uah(r.regulatoryCapital), `від ${RATIO_LIMITS.h1MinCapitalMln} млн ₴`, toMln(r.regulatoryCapital) / (4 * RATIO_LIMITS.h1MinCapitalMln), 0.25),
    ratio('H2', 'Н2. Капітал до ризиків', ratioText(r.h2), `від ${percent(RATIO_LIMITS.h2Min, 0)}`, r.h2 / (4 * RATIO_LIMITS.h2Min), 0.25),
    ratio('H7', 'Н7. Найбільший позичальник', percent(r.h7), `до ${percent(RATIO_LIMITS.h7Max, 0)} капіталу`, r.h7 / (RATIO_LIMITS.h7Max / 0.75), 0.75),
    ratio('LCR', 'LCR. Покриття відпливу', lcrText(r.lcr), `від ${percent(RATIO_LIMITS.lcrMin, 0)}`, r.lcr / (4 * RATIO_LIMITS.lcrMin), 0.25),
    ratio('FX', 'Валютна позиція', percent(r.fxPositionRatio), `до ±${percent(RATIO_LIMITS.fxPositionMax, 0)} капіталу`, Math.abs(r.fxPositionRatio) / (RATIO_LIMITS.fxPositionMax / 0.75), 0.75),
  ];
  const tone = (score: number): Tone => (score <= 2 ? 'good' : score === 3 ? 'warn' : 'bad');
  const word = ['', 'сильно', 'добре', 'посередньо', 'слабко', 'критично'];
  const stances = (Object.keys(STANCES) as Stance[])
    .map((id) => {
      const on = state.stance === id;
      return `<button type="button" class="option${on ? ' option--on' : ''}" aria-pressed="${on}" data-command="compliance.stance" data-params='{"value":"${id}"}'${locked ? ' disabled' : ''}><b>${esc(STANCES[id].title)}</b><span>${esc(STANCES[id].note)}</span></button>`;
    })
    .join('');
  const { macro } = sim;
  const label = (i: number): string => sim.calendar.formatShort(history[i]?.week ?? 0);
  return `${section('План ради', plan(sim))}
    <h2 class="part-title">НБУ і ризики</h2>${areaBar(sim, 'risk')}
    ${macro.forbearance ? '<p class="notice">Воєнний стан: НБУ не штрафує за нормативи й не приходить з перевірками до лютого 2023 року.</p>' : ''}
    ${state.weeksUndercapitalised > 0 ? `<p class="notice notice--bad">Капіталу бракує вже ${weeksText(state.weeksUndercapitalised)}. На ${RECAPITALISATION_WEEKS + 1}-й НБУ відкличе ліцензію.</p>` : ''}
    ${fxLicenceSuspended(sim) ? '<p class="notice notice--bad">Валютну ліцензію призупинено: позицію можна лише закривати.</p>' : ''}
    ${section('Нормативи', `<ul class="goals">${ratios.join('')}</ul>`)}
    <div class="halves">
      ${section('Резерви', `${choiceHtml(sim, 'prudence')}${facts([
        ['Потрібно за моделлю', uah(r.requiredAllowance)],
        ['Сформовано', uah(r.allowance)],
        ['Не платять', `${uah(r.nonPerformingLoans)}, ${percent(r.nplRatio)}`],
      ])}`)}
      ${section('Фінмоніторинг', `<div class="options">${stances}</div>`)}
    </div>
    ${section(`Рейтинг CAMELS: ${decimal(total, 1)}`, `<ul class="camels">${grades.map((g) => `<li><b>${g.letter}</b><span>${esc(g.title)}</span><i class="steps5 steps5--${tone(g.score)}" aria-hidden="true">${[1, 2, 3, 4, 5].map((n) => `<s${n <= 6 - g.score ? ' class="on"' : ''}></s>`).join('')}</i>${badge(tone(g.score), `${g.score} — ${word[g.score]}`)}</li>`).join('')}</ul><p class="hint">Одиниця — найкраще, п’ятірка — найгірше. З оцінкою понад 3,4 НБУ не дасть рефінансування.</p>`)}
    ${section('Економіка країни', `${facts([
      ['Облікова ставка НБУ', percent(macro.keyRate)],
      ['Інфляція за рік', percent(macro.inflation)],
      ['Ставка за вкладами на ринку', percent(macro.depositRate)],
      ['Кредити населенню на ринку', percent(macro.retailLoanRate)],
      ['Кредити бізнесу на ринку', percent(macro.corporateLoanRate)],
      ['Податок на прибуток банків', percent(macro.profitTaxRate, 0)],
    ])}${history.length > 2 ? `<div class="pair">${chart('usd', { title: 'Курс долара', series: [{ name: 'Гривень за долар', values: history.map((h) => h.usd) }], label, format: (v) => decimal(v, 1) })}${chart('key-rate', { title: 'Облікова ставка', series: [{ name: 'Ставка', values: history.map((h) => h.keyRate) }], label, format: (v) => percent(v) })}</div>` : ''}`)}`;
}

const PERIODS = [
  ['4', 'Місяць'],
  ['12', 'Квартал'],
  [String(WEEKS_IN_YEAR), 'Рік'],
] as const;

export function reports(session: Session, period: string): string {
  const { sim, entries: posted } = session;
  const sheet = sim.balanceSheet();
  const lines = (map: ReadonlyMap<string, Money>): string[][] =>
    [...map].filter(([, v]) => Math.abs(v.minor) > 100).sort((a, b) => b[1].minor - a[1].minor).map(([line, v]) => [esc(reportLineTitle(line)), esc(uah(v))]);
  const i = sim.incomeOver(Number(period));
  const cost = (v: Money): string => esc(uah({ ...v, minor: -v.minor }));
  const plain = (v: Money): string => esc(uah(v));
  const income: string[][] = [
    ['Процентні доходи', plain(i.interestIncome)],
    ['Процентні витрати', cost(i.interestExpense)],
    ['<b>Чистий процентний дохід</b>', `<b>${plain(i.netInterestIncome)}</b>`],
    ['Комісійний дохід', plain(i.feeIncome)],
    ['Комісійні витрати', cost(i.feeExpense)],
    ['Результат від валюти й торгівлі', plain(i.tradingResult)],
    ['<b>Операційний дохід</b>', `<b>${plain(i.operatingIncome)}</b>`],
    ['Персонал', cost(i.staffCost)],
    ['Оренда й утримання', cost(i.occupancyCost)],
    ['ІТ та процесинг', cost(i.itCost)],
    ['Реклама й залучення клієнтів', cost(i.marketingCost)],
    ['Перевезення готівки', cost(i.cashLogisticsCost)],
    ['Амортизація', cost(i.depreciation)],
    ['Відрахування в резерви', cost(i.provisionCharge)],
    ['Штрафи', cost(i.penalties)],
    ['Інші втрати', cost(i.otherLoss)],
    ['Податок на прибуток', cost(i.tax)],
    ['<b>Чистий прибуток</b>', `<b>${plain(i.netProfit)}</b>`],
  ];
  const entries = [...posted].reverse();
  const pick = PERIODS.map(([id, title]) => `<button type="button" class="pill" data-do="period" data-value="${id}" aria-pressed="${id === period}">${title}</button>`).join('');
  return `${section('Літопис', chronicle(session))}
    ${section('З чого склався результат', `<div class="pills" role="group" aria-label="Період">${pick}</div>${profitDrivers(sim, Number(period))}`)}
    <div class="halves">
      ${section('Баланс', `<h3>Активи</h3>${table(['Стаття', 'Сума'], [...lines(sheet.assetLines), ['<b>Усього активів</b>', `<b>${plain(sheet.totalAssets)}</b>`]])}
        <h3>Зобов’язання й капітал</h3>${table(['Стаття', 'Сума'], [...lines(sheet.liabilityLines), ...lines(sheet.equityLines), ['<b>Усього</b>', `<b>${plain({ ...sheet.totalLiabilities, minor: sheet.totalLiabilities.minor + sheet.totalEquity.minor })}</b>`]])}`)}
      ${section('Прибутки та збитки', `${table(['Стаття', 'Сума'], income)}<p class="hint">Витрати до доходів: ${esc(percent(i.costIncomeRatio, 0))}. Період: останні ${weeksText(i.weeks)}.</p>`)}
    </div>
    ${section('Останні проводки', table(['Операція', 'Дебет', 'Кредит', 'Сума'], entries.map((e) => {
      const side = (s: 'debit' | 'credit'): string => esc([...new Set(e.postings.filter((p) => p.side === s).map((p) => p.account))].join(', '));
      const amount = e.postings.filter((p) => p.side === 'debit').reduce((a, p) => ({ ...p.amount, minor: a.minor + p.amount.minor }), { minor: 0, currency: 'UAH' } as Money);
      return [`${esc(e.narrative)}<small>${esc(sim.calendar.format(e.week))}</small>`, side('debit'), side('credit'), esc(uah(amount))];
    })))}`;
}
