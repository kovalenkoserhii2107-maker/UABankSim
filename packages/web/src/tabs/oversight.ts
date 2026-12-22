/** Рада і НБУ: чого від вас чекають. Звіти: бухгалтерія без прикрас. */

import { RATIO_LIMITS, WEEKS_IN_YEAR, reportLineTitle, type Money, type Simulation } from '@uabanksim/core';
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
import { lcrText } from '../health.ts';
import { choiceHtml } from '../levers.ts';
import type { Session } from '../session.ts';
import { badge, decimal, esc, facts, percent, ratioText, uah, weeksText, type Tone } from '../text.ts';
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
      return `<li class="goal goal--${met ? 'good' : 'bad'}"><span>${esc(KPI_TITLES[k.id])}</span><b>${esc(kpiText(k.id, value))}</b><small>треба ${isUpperBound(k.id) ? 'до' : 'від'} ${esc(percent(k.target, 0))}</small>${badge(met ? 'good' : 'bad', met ? 'виконано' : 'нижче плану')}</li>`;
    })
    .join('');
  const soon = board.kpis
    .filter((k) => (k.fromQuarter ?? 1) > quarter)
    .map((k) => `${KPI_TITLES[k.id]} — ${isUpperBound(k.id) ? 'не більше' : 'від'} ${percent(k.target, 0)} з ${k.fromQuarter ?? 1}-го кварталу`)
    .join('; ');
  const career = sim.state.hasSlice('career') ? sim.state.slice<CareerState>('career') : null;
  return `${career ? `<p class="hint">Ваша посада: ${esc(career.ranks[career.rank] ?? '')}.</p>` : ''}<ul class="goals">${rows}</ul>${soon ? `<p class="hint">Згодом: ${esc(soon)}.</p>` : ''}<p class="hint">Рада підбиває підсумок щокварталу. Виконані пункти додають довіри, невиконані — забирають.</p>${capitalForm(sim)}`;
}

// --- НБУ -----------------------------------------------------------------------------

export function board({ sim, history }: Session): string {
  const r = sim.ratios();
  const { grades, total } = camels(sim);
  const state = regulatorState(sim);
  const locked = sim.state.isDeputised('risk') || !sim.state.isAlive;
  const has = (code: string): string => (r.breaches.some((b) => b.code === code) ? badge('bad', 'порушено') : badge('good', 'виконано'));
  const ratios = [
    ['Н1. Регулятивний капітал', esc(uah(r.regulatoryCapital)), `від ${RATIO_LIMITS.h1MinCapitalMln} млн ₴`, has('H1')],
    ['Н2. Капітал до ризикових активів', esc(ratioText(r.h2)), `від ${percent(RATIO_LIMITS.h2Min, 0)}`, has('H2')],
    ['Н7. Найбільший позичальник', esc(percent(r.h7)), `до ${percent(RATIO_LIMITS.h7Max, 0)} капіталу`, has('H7')],
    ['LCR. Покриття відпливу', esc(lcrText(r.lcr)), `від ${percent(RATIO_LIMITS.lcrMin, 0)}`, has('LCR')],
    ['Валютна позиція', esc(percent(r.fxPositionRatio)), `до ±${percent(RATIO_LIMITS.fxPositionMax, 0)} капіталу`, has('FX')],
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
    ${section('Нормативи', table(['Норматив', 'Зараз', 'Вимога', 'Стан'], ratios, 'fold'))}
    <div class="halves">
      ${section('Резерви', `${choiceHtml(sim, 'prudence')}${facts([
        ['Потрібно за моделлю', uah(r.requiredAllowance)],
        ['Сформовано', uah(r.allowance)],
        ['Не платять', `${uah(r.nonPerformingLoans)}, ${percent(r.nplRatio)}`],
      ])}`)}
      ${section('Фінмоніторинг', `<div class="options">${stances}</div>`)}
    </div>
    ${section(`Рейтинг CAMELS: ${decimal(total, 1)}`, `<ul class="camels">${grades.map((g) => `<li><b>${g.letter}</b><span>${esc(g.title)}</span>${badge(tone(g.score), `${g.score} — ${word[g.score]}`)}</li>`).join('')}</ul><p class="hint">Одиниця — найкраще, п’ятірка — найгірше. З оцінкою понад 3,4 НБУ не дасть рефінансування.</p>`)}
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

export function reports({ sim, entries: posted }: Session, period: string): string {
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
  return `<div class="halves">
      ${section('Баланс', `<h3>Активи</h3>${table(['Стаття', 'Сума'], [...lines(sheet.assetLines), ['<b>Усього активів</b>', `<b>${plain(sheet.totalAssets)}</b>`]])}
        <h3>Зобов’язання й капітал</h3>${table(['Стаття', 'Сума'], [...lines(sheet.liabilityLines), ...lines(sheet.equityLines), ['<b>Усього</b>', `<b>${plain({ ...sheet.totalLiabilities, minor: sheet.totalLiabilities.minor + sheet.totalEquity.minor })}</b>`]])}`)}
      ${section('Прибутки та збитки', `<div class="pills" role="group" aria-label="Період">${pick}</div>${table(['Стаття', 'Сума'], income)}<p class="hint">Витрати до доходів: ${esc(percent(i.costIncomeRatio, 0))}. Період: останні ${weeksText(i.weeks)}.</p>`)}
    </div>
    ${section('Останні проводки', table(['Операція', 'Дебет', 'Кредит', 'Сума'], entries.map((e) => {
      const side = (s: 'debit' | 'credit'): string => esc([...new Set(e.postings.filter((p) => p.side === s).map((p) => p.account))].join(', '));
      const amount = e.postings.filter((p) => p.side === 'debit').reduce((a, p) => ({ ...p.amount, minor: a.minor + p.amount.minor }), { minor: 0, currency: 'UAH' } as Money);
      return [`${esc(e.narrative)}<small>${esc(sim.calendar.format(e.week))}</small>`, side('debit'), side('credit'), esc(uah(amount))];
    })))}`;
}
