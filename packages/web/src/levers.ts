/**
 * Важелі: повзунки, під якими видно наслідок ще до того, як їх відпустили.
 *
 * Прогноз рахує та сама формула, що й симуляція, тож він чесний — з поправкою на
 * випадковість тижня.
 */

import { toMln, mln, type Area, type CommandParams, type Simulation } from '@uabanksim/core';
import {
  ORIGINATION_COST,
  RETAIL_LGD,
  accountingState,
  approvalRate,
  awarenessGain,
  cashLoanRate,
  depositsState,
  expectedInflow,
  expectedIssuance,
  lendingState,
  networkState,
  newLoanPd,
  stressMultiplier,
  treasuryState,
} from '@uabanksim/modules';
import { esc, mlnUah, percent, uah } from './text.ts';
import { scale, subtract } from '@uabanksim/core';

export interface Lever {
  readonly id: string;
  readonly area: Area;
  readonly title: string;
  readonly command: string;
  readonly params: (value: number) => CommandParams;
  readonly range: (sim: Simulation) => readonly [min: number, max: number, step: number];
  readonly ends: readonly [low: string, high: string];
  readonly value: (sim: Simulation) => number;
  readonly format: (value: number) => string;
  readonly effect: (sim: Simulation, value: number) => string;
}

/** Що лишається з кредиту після дефолтів, оформлення й плати вкладникам. */
function loanMargin(sim: Simulation, cutoff: number, markup: number): number {
  const pd = Math.min(0.9, newLoanPd(sim, cutoff, markup) * stressMultiplier(sim.macro.stress));
  // Амортизований кредит живе в середньому дев'ять місяців.
  return cashLoanRate(sim, markup) + 0.028 - pd * RETAIL_LGD - ORIGINATION_COST / 0.75 - depositsState(sim).rates.UAH;
}

function loanEffect(sim: Simulation, cutoff: number, markup: number): string {
  const pd = Math.min(0.9, newLoanPd(sim, cutoff, markup) * stressMultiplier(sim.macro.stress));
  const margin = loanMargin(sim, cutoff, markup);
  return `Видача ≈ ${mlnUah(expectedIssuance(sim, cutoff, markup))} на тиждень, дефолтів ≈ ${percent(pd)} на рік. ${
    margin > 0 ? `Після втрат лишається ≈ ${percent(margin)} річних.` : `Такий кредит збитковий: ${percent(margin)} річних.`
  }`;
}

export const LEVERS: readonly Lever[] = [
  {
    id: 'rate-uah', area: 'retail', title: 'Ставка за вкладами у гривні', command: 'deposits.rate',
    params: (rate) => ({ currency: 'UAH', rate }),
    range: (sim) => [0, Math.max(0.15, Math.ceil(sim.macro.depositRate * 200) / 100), 0.0025],
    ends: ['дешеві гроші', 'більше вкладів'],
    value: (sim) => depositsState(sim).rates.UAH,
    format: (v) => percent(v, 2),
    effect: (sim, v) => `Ринок дає ${percent(sim.macro.depositRate)}. Нових вкладів ≈ ${mlnUah(expectedInflow(sim, 'UAH', v))} на тиждень.`,
  },
  {
    id: 'rate-usd', area: 'retail', title: 'Ставка за вкладами в доларах', command: 'deposits.rate',
    params: (rate) => ({ currency: 'USD', rate }),
    range: (sim) => [0, Math.max(0.04, Math.ceil(sim.macro.depositRateUsd * 200) / 100), 0.001],
    ends: ['не потрібні', 'більше доларів'],
    value: (sim) => depositsState(sim).rates.USD,
    format: (v) => percent(v, 1),
    effect: (sim, v) => `Ринок дає ${percent(sim.macro.depositRateUsd)}. Нових вкладів ≈ $${(expectedInflow(sim, 'USD', v) * 1000).toLocaleString('uk-UA', { maximumFractionDigits: 0 })} тис. на тиждень.`,
  },
  {
    id: 'cutoff', area: 'retail', title: 'Поріг скорингу', command: 'lending.cutoff',
    params: (value) => ({ value }),
    range: () => [0.05, 0.95, 0.01],
    ends: ['даємо майже всім', 'лише найкращим'],
    value: (sim) => lendingState(sim).cutoff,
    format: (v) => `схвалюємо ${percent(approvalRate(v), 0)}`,
    effect: (sim, v) => loanEffect(sim, v, lendingState(sim).markup),
  },
  {
    id: 'markup', area: 'retail', title: 'Ставка за кредитами', command: 'lending.markup',
    params: (value) => ({ value }),
    range: () => [-0.12, 0.2, 0.005],
    ends: ['дешевше за ринок', 'дорожче'],
    value: (sim) => lendingState(sim).markup,
    format: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${percent(Math.abs(v))} до ринку`,
    effect: (sim, v) => `Готівкою під ${percent(cashLoanRate(sim, v))}. ${loanEffect(sim, lendingState(sim).cutoff, v)}`,
  },
  {
    id: 'buffer', area: 'treasury', title: 'Запас на коррахунку', command: 'treasury.buffer',
    params: (value) => ({ mln: value }),
    range: (sim) => [0, Math.max(50, Math.ceil(toMln(sim.equity()) / 50) * 25), 1],
    ends: ['усе працює', 'спокійний сон'],
    value: (sim) => toMln(treasuryState(sim).buffer),
    format: (v) => mlnUah(v),
    effect: (sim, v) => `Ці гроші не приносять доходу: сертифікати дали б ≈ ${mlnUah((v * sim.macro.certificateRate) / 12)} на місяць.`,
  },
  {
    id: 'bonds', area: 'treasury', title: 'Частка вільних коштів в ОВДП', command: 'treasury.bonds',
    params: (share) => ({ share }),
    range: () => [0, 0.8, 0.05],
    ends: ['гроші під рукою', 'вищий дохід'],
    value: (sim) => treasuryState(sim).bondShare,
    format: (v) => percent(v, 0),
    effect: (sim) => `ОВДП дають ${percent(sim.macro.bondYield)}, сертифікати — ${percent(sim.macro.certificateRate)}. Облігації заморожені на рік; терміново — лише зі знижкою.`,
  },
  {
    id: 'pay', area: 'network', title: 'Зарплати відносно ринку', command: 'network.pay',
    params: (level) => ({ level }),
    range: () => [0.8, 1.4, 0.01],
    ends: ['економимо', 'беремо найкращих'],
    value: (sim) => networkState(sim).payLevel,
    format: (v) => percent(v, 0),
    effect: (sim, v) => `Якість персоналу зараз ${percent(networkState(sim).staffQuality, 0)} і прямує до ${percent(Math.min(1, Math.max(0.1, 0.5 + (v - 1) * 1.25)), 0)}. Від неї залежать дефолти й стійкість до атак.`,
  },
  {
    id: 'marketing', area: 'network', title: 'Реклама на місяць', command: 'network.marketing',
    params: (value) => ({ mln: value }),
    range: (sim) => [0, Math.max(10, Math.ceil(toMln(sim.equity()) * 0.03)), 0.2],
    ends: ['тиша', 'звідусіль'],
    value: (sim) => toMln(networkState(sim).marketing),
    format: (v) => mlnUah(v),
    effect: (sim, v) => {
      const change = awarenessGain(sim, mln(v)) - 0.032 * sim.state.brandAwareness;
      return `Про банк знають ${percent(sim.state.brandAwareness, 0)} людей. За такого бюджету — ${change >= 0 ? '+' : '−'}${percent(Math.abs(change))} на місяць.`;
    },
  },
  {
    id: 'prudence', area: 'risk', title: 'Резерви під кредити', command: 'risk.prudence',
    params: (value) => ({ value }),
    range: () => [0.5, 1.4, 0.05],
    ends: ['прикрасити прибуток', 'перестрахуватись'],
    value: (sim) => accountingState(sim).prudence,
    format: (v) => `${percent(v, 0)} від потреби`,
    effect: (sim, v) => {
      const { requiredAllowance, allowance } = sim.ratios();
      const change = subtract(scale(requiredAllowance, v), allowance);
      const step = change.minor > 0 ? `забере з прибутку ≈ ${uah(change)}` : `додасть до прибутку ≈ ${uah({ ...change, minor: -change.minor })}`;
      return `Кінець місяця ${step}.${v < 0.95 ? ' Різницю знайде інспекція, а увага НБУ зростатиме щотижня.' : ''}`;
    },
  },
];

export const leverById = (id: string): Lever | undefined => LEVERS.find((l) => l.id === id);

export function leverHtml(sim: Simulation, id: string): string {
  const lever = leverById(id);
  if (!lever) return '';
  const [min, max, step] = lever.range(sim);
  const value = lever.value(sim);
  const locked = sim.state.isDeputised(lever.area) || !sim.state.isAlive;
  return `<div class="lever">
    <label for="lever-${id}">${esc(lever.title)}</label><output id="lever-${id}-value" for="lever-${id}">${esc(lever.format(value))}</output>
    <input type="range" id="lever-${id}" data-lever="${id}" min="${min}" max="${Math.max(max, value)}" step="${step}" value="${value}"${locked ? ' disabled' : ''} aria-describedby="lever-${id}-effect" />
    <div class="lever__ends"><span>${esc(lever.ends[0])}</span><span>${esc(lever.ends[1])}</span></div>
    <p id="lever-${id}-effect">${esc(lever.effect(sim, value))}</p>
  </div>`;
}
