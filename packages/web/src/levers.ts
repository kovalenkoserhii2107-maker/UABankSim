/**
 * Важелі: повзунки, під якими видно наслідок ще до того, як їх відпустили.
 *
 * Прогноз рахує та сама формула, що й симуляція, тож він чесний — з поправкою на
 * випадковість тижня.
 */

import { mln, money, scale, subtract, toMln, type Area, type Command, type CommandParams, type Simulation } from '@uabanksim/core';
import {
  ORIGINATION_COST,
  RENTS,
  SECURED,
  TARIFFS,
  RETAIL_LGD,
  accountingState,
  acquiringState,
  approvalRate,
  awarenessGain,
  cashLoanRate,
  depositsState,
  expectedInflow,
  expectedIssuance,
  fittingBondShare,
  fittingCutoff,
  lendingState,
  marketDepositRate,
  networkState,
  newLoanPd,
  stressMultiplier,
  treasuryState,
  crisisLoss,
  expectedSecured,
  fittingDown,
  fittingRent,
  fittingTariff,
  securedMargin,
  securedPd,
  securedRate,
  securedState,
  shopFee,
  shopOffer,
  type SecuredProduct,
} from '@uabanksim/modules';
import { asset } from './collateral.ts';
import { terminal } from './terminals.ts';
import { count, esc, mlnUah, percent, uah } from './text.ts';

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

const pledgeRisk = (sim: Simulation, id: SecuredProduct, down: number, markup: number): number => Math.min(0.9, securedPd(sim, id, down, markup) * stressMultiplier(sim.macro.stress));
const weekly = (sim: Simulation, id: SecuredProduct, down: number, markup: number): string => {
  const { own, program } = expectedSecured(sim, id, down, markup);
  return mlnUah(own + program);
};

function securedEffect(sim: Simulation, id: SecuredProduct, down: number, markup: number): string {
  const margin = securedMargin(sim, id, down, markup);
  return `Видача ≈ ${weekly(sim, id, down, markup)} на тиждень під ${percent(securedRate(sim, id, markup))}, не повернуть ≈ ${percent(pledgeRisk(sim, id, down, markup))} за рік. ${
    margin > 0 ? `Після вкладників і втрат лишається ≈ ${percent(margin)} річних.` : `Такий кредит збитковий: ${percent(margin)} річних.`
  }`;
}

const shopsEffect = (sim: Simulation, markup: number, rent: number): string => {
  const { fee, shops, monthly, payback } = shopOffer(sim, markup, rent);
  return `Комісія ${percent(fee, 2)}. Погодиться ≈ ${count(shops)} крамниць, кожна лишає ${count(monthly)} ₴ на місяць. ${payback === null ? 'Термінал не окупиться ніколи.' : `Термінал окупиться за ${Math.ceil(payback)} міс.`}`;
};

const ACQUIRING_LEVERS: readonly Lever[] = [
  {
    id: 'tariff', area: 'corporate', title: 'Комісія з покупки', command: 'acquiring.markup',
    params: (value) => ({ value }), range: () => [-0.006, 0.01, 0.0005], ends: ['дешевше за інших', 'дорожче'],
    value: (sim) => acquiringState(sim).markup,
    format: (v) => (Math.abs(v) < 1e-6 ? 'як у всіх' : `${v > 0 ? '+' : '−'}${percent(Math.abs(v), 2)} до ринку`),
    effect: (sim, v) => shopsEffect(sim, v, acquiringState(sim).rent),
  },
  {
    id: 'rent', area: 'corporate', title: 'Оренда термінала, у цінах 2021 року', command: 'acquiring.rent',
    params: (value) => ({ value }), range: () => [0, 500, 10], ends: ['задарма', 'дорого'],
    value: (sim) => acquiringState(sim).rent,
    format: (v) => `${Math.round(v)} ₴ на місяць`,
    effect: (sim, v) => shopsEffect(sim, acquiringState(sim).markup, v),
  },
];

const SECURED_LEVERS: readonly Lever[] = (['car', 'home'] as const).flatMap((id): readonly Lever[] => [
  {
    id: `down-${id}`, area: 'retail', title: 'Перший внесок', command: 'secured.down',
    params: (value) => ({ product: id, value }),
    range: () => [0.05, 0.7, 0.05],
    ends: ['беруть охоче', 'надійніше'],
    value: (sim) => securedState(sim).offers[id].down,
    format: (v) => `внесок ${percent(v, 0)}`,
    effect: (sim, v) => securedEffect(sim, id, v, securedState(sim).offers[id].markup),
  },
  {
    id: `markup-${id}`, area: 'retail', title: 'Ставка новим клієнтам', command: 'secured.markup',
    params: (value) => ({ product: id, value }),
    range: () => [-0.06, 0.1, 0.005],
    ends: ['дешевше за ринок', 'дорожче'],
    value: (sim) => securedState(sim).offers[id].markup,
    format: (v) => (Math.abs(v) < 0.0005 ? 'на рівні ринку' : `${v > 0 ? '+' : '−'}${percent(Math.abs(v))} до ринку`),
    effect: (sim, v) => securedEffect(sim, id, securedState(sim).offers[id].down, v),
  },
]);

export const LEVERS: readonly Lever[] = [
  ...SECURED_LEVERS,
  ...ACQUIRING_LEVERS,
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
    effect: (sim, v) => `Ринок дає ${percent(sim.macro.depositRateUsd)}. Нових вкладів ≈ ${uah(money(expectedInflow(sim, 'USD', v) * 1e6, 'USD'))} на тиждень.`,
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
    format: (v) => (Math.abs(v) < 0.0005 ? 'на рівні ринку' : `${v > 0 ? '+' : '−'}${percent(Math.abs(v))} до ринку`),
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

// --- Готові варіанти ---------------------------------------------------------------

interface Choice {
  /** Малюнок варіанта; без нього — позичальники або монети. */
  readonly picture?: string;
  readonly label: string;
  readonly command: Command;
  /** Значення, за яким видно, що цей варіант обрано. */
  readonly value: number;
  readonly facts: readonly (readonly [label: string, value: string])[];
  /** Частка позичальників, що не повернуть: малюємо людьми. Інакше — монетами. */
  readonly risk?: number;
}

/** Двадцятеро позичальників: червоні не повернуть. */
const borrowers = (risk: number): string => {
  const bad = Math.min(20, Math.max(risk > 0.01 ? 1 : 0, Math.round(risk * 20)));
  return `<span class="heads" aria-hidden="true">${Array.from({ length: 20 }, (_, i) => `<i${i >= 20 - bad ? ' class="lost"' : ''}></i>`).join('')}</span>`;
};
/** Стос монет: варіанти порівнюють очима, числа лишаються поруч. */
const coins = (n: number): string => `<span class="coin-stack" aria-hidden="true">${'<i></i>'.repeat(n)}</span>`;

interface ChoiceSet {
  readonly question: string;
  readonly list: (sim: Simulation) => readonly Choice[];
  /** Поточне значення у тих самих одиницях; `null` — задано вручну. */
  readonly current: (sim: Simulation) => number | null;
  /** Яке значення обрав би заступник. */
  readonly advised?: (sim: Simulation) => number;
  /** Наскільки поточне значення може відхилитись від варіанта, лишаючись ним. */
  readonly near: number;
}

function depositChoices(currency: 'UAH' | 'USD', options: readonly (readonly [label: string, ratio: number])[]): ChoiceSet['list'] {
  return (sim) =>
    options.map(([label, ratio]) => {
      const rate = marketDepositRate(sim, currency) * ratio;
      const inflow = expectedInflow(sim, currency, rate);
      return {
        label, value: ratio, command: { type: 'deposits.follow', params: { currency, ratio } },
        facts: [['Платимо на рік', percent(rate)], ['Нові за тиждень', currency === 'UAH' ? mlnUah(inflow) : uah(money(inflow * 1e6, 'USD'))]],
      };
    });
}

const loanRisk = (sim: Simulation, cutoff: number, markup: number): number => Math.min(0.9, newLoanPd(sim, cutoff, markup) * stressMultiplier(sim.macro.stress));

const loanFacts = (sim: Simulation, cutoff: number, markup: number): Choice['facts'] => [
  ['За тиждень', mlnUah(expectedIssuance(sim, cutoff, markup))],
  ['Не повернуть', `${percent(Math.min(0.9, newLoanPd(sim, cutoff, markup) * stressMultiplier(sim.macro.stress)), 0)} за рік`],
  [loanMargin(sim, cutoff, markup) > 0 ? 'Заробимо' : 'Втратимо', `${percent(Math.abs(loanMargin(sim, cutoff, markup)), 0)} за рік`],
];

/** Гроші клієнтів, від яких рахують запас. */
const bufferBase = (sim: Simulation): number => Math.max(100, toMln(sim.balanceSheet().totalLiabilities));

function downChoices(id: SecuredProduct, options: readonly (readonly [label: string, down: number])[]): ChoiceSet {
  return {
    question: id === 'car' ? 'Скільки клієнт платить за авто сам?' : 'Скільки клієнт платить за житло сам?', near: 0.03,
    list: (sim) =>
      options.map(([label, down]) => {
        const { markup } = securedState(sim).offers[id];
        const margin = securedMargin(sim, id, down, markup);
        return {
          label, value: down, picture: asset(id, down), command: { type: 'secured.down', params: { product: id, value: down } },
          facts: [
            ['За тиждень', weekly(sim, id, down, markup)],
            ['Не повернуть', `${percent(pledgeRisk(sim, id, down, markup))} за рік`],
            ['Втрата в кризу', `${percent(crisisLoss(id, down), 0)} боргу`],
            [margin > 0 ? 'Заробимо' : 'Втратимо', `${percent(Math.abs(margin))} за рік`],
          ],
        };
      }),
    current: (sim) => securedState(sim).offers[id].down,
    advised: (sim) => fittingDown(sim, id),
  };
}

function shopFacts(sim: Simulation, markup: number, rent: number): Choice['facts'] {
  const { shops, monthly, balance } = shopOffer(sim, markup, rent);
  const total = (shops * monthly) / 1e6;
  return [['Крамниць', count(shops)], ['За місяць', `${total < 0 ? '−' : '+'}${mlnUah(Math.abs(total))}`], ['На рахунках', mlnUah((shops * balance) / 1e6)]];
}

const CHOICES: Readonly<Record<string, ChoiceSet>> = {
  'down-car': downChoices('car', [['Десяту частину', 0.1], ['Чверть', SECURED.car.down], ['Майже половину', 0.45]]),
  'down-home': downChoices('home', [['Десяту частину', 0.1], ['Третину', SECURED.home.down], ['Половину', 0.5]]),
  tariff: {
    question: 'Скільки брати з кожної покупки?', near: 0.0004,
    list: (sim) =>
      (['Дешевше за інших', 'Як у всіх', 'Дорожче'] as const).map((label, i) => {
        const value = TARIFFS[i] ?? 0;
        return { label, value, picture: terminal(percent(shopFee(sim, value), 2)), command: { type: 'acquiring.markup', params: { value } }, facts: shopFacts(sim, value, acquiringState(sim).rent) };
      }),
    current: (sim) => acquiringState(sim).markup,
    advised: fittingTariff,
  },
  rent: {
    question: 'Скільки брати за термінал?', near: 6,
    list: (sim) =>
      (['Задарма', 'Як у всіх', 'Удвічі дорожче'] as const).map((label, i) => {
        const value = RENTS[i] ?? 0;
        return { label, value, picture: terminal(`${count(value * sim.macro.marketSize)} ₴`), command: { type: 'acquiring.rent', params: { value } }, facts: shopFacts(sim, acquiringState(sim).markup, value) };
      }),
    current: (sim) => acquiringState(sim).rent,
    advised: fittingRent,
  },
  'rate-uah': {
    question: 'Скільки платити за вклади в гривні?', near: 0.001,
    list: depositChoices('UAH', [['Ощадно', 0.88], ['Як у всіх', 1], ['Щедро', 1.15]]),
    current: (sim) => depositsState(sim).follow.UAH,
  },
  'rate-usd': {
    question: 'Скільки платити за вклади в доларах?', near: 0.001,
    list: depositChoices('USD', [['Не заохочувати', 0.6], ['Як у всіх', 1], ['Щедро', 1.3]]),
    current: (sim) => depositsState(sim).follow.USD,
  },
  cutoff: {
    question: 'Кому давати кредити?', near: 0.05,
    list: (sim) =>
      ([['Багатьом', 0.46], ['Помірно', 0.58], ['Обережно', 0.72], ['Лише найкращим', 0.9]] as const).map(([label, value]) => ({
        label, value, command: { type: 'lending.cutoff', params: { value } }, facts: loanFacts(sim, value, lendingState(sim).markup), risk: loanRisk(sim, value, lendingState(sim).markup),
      })),
    current: (sim) => lendingState(sim).cutoff,
    advised: fittingCutoff,
  },
  markup: {
    question: 'Під який відсоток?', near: 0.01,
    list: (sim) =>
      ([['Дешевше за інших', -0.05], ['Як у всіх', 0], ['Дорожче', 0.06]] as const).map(([label, value]) => ({
        label, value, command: { type: 'lending.markup', params: { value } },
        facts: [['Ставка', percent(cashLoanRate(sim, value), 0)], ...loanFacts(sim, lendingState(sim).cutoff, value)], risk: loanRisk(sim, lendingState(sim).cutoff, value),
      })),
    current: (sim) => lendingState(sim).markup,
  },
  buffer: {
    question: 'Скільки грошей тримати напоготові?', near: 0.012,
    list: (sim) =>
      ([['Мінімум', 0.015], ['Звичайно', 0.04], ['Із запасом', 0.08]] as const).map(([label, share]) => {
        const amount = Math.round(bufferBase(sim) * share);
        return { label, value: share, command: { type: 'treasury.buffer', params: { mln: amount } }, facts: [['Лежить на рахунку', mlnUah(amount)], ['Ціна спокою', `${mlnUah((amount * sim.macro.certificateRate) / 12)}/міс.`]] };
      }),
    current: (sim) => toMln(treasuryState(sim).buffer) / bufferBase(sim),
  },
  bonds: {
    question: 'Скільки вільних грошей вкласти в ОВДП?', near: 0.08,
    list: (sim) =>
      ([['Трохи', 0.15], ['Третину', 0.35], ['Більшість', 0.6]] as const).map(([label, share]) => ({
        label, value: share, command: { type: 'treasury.bonds', params: { share } },
        facts: [['Середній дохід', percent(share * sim.macro.bondYield + (1 - share) * sim.macro.certificateRate)], ['Під рукою', percent(1 - share, 0)]],
      })),
    current: (sim) => treasuryState(sim).bondShare,
    advised: fittingBondShare,
  },
  pay: {
    question: 'Як платити людям?', near: 0.03,
    list: () =>
      ([['Економимо', 0.9], ['Як у всіх', 1], ['Беремо кращих', 1.2]] as const).map(([label, level]) => ({
        label, value: level, command: { type: 'network.pay', params: { level } },
        facts: [['Зарплати', `${percent(level, 0)} ринку`], ['Якість згодом', percent(Math.min(1, Math.max(0.1, 0.5 + (level - 1) * 1.25)), 0)]],
      })),
    current: (sim) => networkState(sim).payLevel,
  },
  marketing: {
    question: 'Скільки давати на рекламу?', near: 0.0012,
    list: (sim) =>
      ([['Тиша', 0], ['Помірно', 0.005], ['Голосно', 0.012]] as const).map(([label, share]) => {
        const amount = Math.round(Math.max(share && 1, toMln(sim.equity()) * share) * 10) / 10;
        const change = awarenessGain(sim, mln(amount)) - 0.032 * sim.state.brandAwareness;
        return { label, value: share, command: { type: 'network.marketing', params: { mln: amount } }, facts: [['На місяць', mlnUah(amount)], ['Знатимуть вас', `${change >= 0 ? '+' : '−'}${percent(Math.abs(change))}/міс.`]] };
      }),
    current: (sim) => toMln(networkState(sim).marketing) / Math.max(1, toMln(sim.equity())),
  },
  prudence: {
    question: 'Скільки відкладати на погані кредити?', near: 0.02,
    list: (sim) =>
      ([['Прикрасити звіт', 0.8], ['Чесно', 1], ['Із запасом', 1.2]] as const).map(([label, value]) => {
        const { requiredAllowance, allowance } = sim.ratios();
        const change = subtract(allowance, scale(requiredAllowance, value));
        return {
          label, value, command: { type: 'risk.prudence', params: { value } },
          facts: [['Прибуток місяця', `${change.minor < 0 ? '−' : '+'}${uah({ ...change, minor: Math.abs(change.minor) })}`], ['Увага НБУ', value < 0.95 ? 'росте' : 'спокійна']],
        };
      }),
    current: (sim) => accountingState(sim).prudence,
    advised: () => 1,
  },
};

const nearest = (list: readonly Choice[], value: number): Choice | undefined =>
  [...list].sort((a, b) => Math.abs(a.value - value) - Math.abs(b.value - value))[0];

/** Питання, три-чотири відповіді з наслідками, а для охочих — точний повзунок. */
export function choiceHtml(sim: Simulation, id: string): string {
  const lever = leverById(id);
  const set = CHOICES[id];
  if (!lever || !set) return '';
  const locked = sim.state.isDeputised(lever.area) || !sim.state.isAlive;
  const list = set.list(sim);
  const current = set.current(sim);
  const close = current === null ? undefined : nearest(list, current);
  const chosen = close && current !== null && Math.abs(close.value - current) <= set.near ? close : undefined;
  const advised = set.advised && !locked ? nearest(list, set.advised(sim)) : undefined;
  const cards = list
    .map(
      (c, i) => `<button type="button" id="choice-${id}-${i}" class="choice" aria-pressed="${c === chosen}" data-command="${c.command.type}" data-params="${esc(JSON.stringify(c.command.params))}"${locked ? ' disabled' : ''}>
        <b>${esc(c.label)}</b>${c.picture ?? (c.risk === undefined ? coins(c.value === 0 ? 0 : 1 + i * 2) : borrowers(c.risk))}${c === advised ? '<em>радить фахівець</em>' : ''}<dl>${c.facts.map(([l, v]) => `<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></button>`,
    )
    .join('');
  const now = lever.format(lever.value(sim));
  return `<div class="ask"><h3>${esc(set.question)}</h3><div class="choices choices--${list.length}">${cards}</div>
    <details id="exact-${id}"><summary>${chosen ? `Точніше: ${esc(now)}` : `Задано вручну: ${esc(now)}`}</summary>${sliderHtml(sim, lever, locked)}</details></div>`;
}

/** Лише повзунок, без готових варіантів. */
export function leverHtml(sim: Simulation, id: string): string {
  const lever = leverById(id);
  return lever ? sliderHtml(sim, lever, sim.state.isDeputised(lever.area) || !sim.state.isAlive) : '';
}

function sliderHtml(sim: Simulation, lever: Lever, locked: boolean): string {
  const { id } = lever;
  const [min, max, step] = lever.range(sim);
  const value = lever.value(sim);
  return `<div class="lever">
    <label for="lever-${id}">${esc(lever.title)}</label><output id="lever-${id}-value" for="lever-${id}">${esc(lever.format(value))}</output>
    <input type="range" id="lever-${id}" data-lever="${id}" min="${min}" max="${Math.max(max, value)}" step="${step}" value="${value}"${locked ? ' disabled' : ''} aria-describedby="lever-${id}-effect" />
    <div class="lever__ends"><span>${esc(lever.ends[0])}</span><span>${esc(lever.ends[1])}</span></div>
    <p id="lever-${id}-effect">${esc(lever.effect(sim, value))}</p>
  </div>`;
}
