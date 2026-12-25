/**
 * Клієнти й пасиви населення.
 *
 * Гроші на поточних рахунках майже безкоштовні, але можуть піти будь-якої
 * секунди; строкові вклади дорогі, зате стоять до кінця строку. Валютні вклади
 * дешевші за гривневі, та тільки доки курс спокійний: продати залучені долари й
 * видати їх гривнею — спокуса, на якій горіли банки у 2014-му.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  add,
  allocate,
  credit,
  debit,
  fromMinor,
  min,
  mln,
  money,
  numberParam,
  scale,
  subtract,
  sum,
  textParam,
  toMln,
  weeklyInterest,
  zero,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { marketShare, presence, trustFactor } from './demand.ts';
import { hasProject } from './projects.ts';
import { pressure } from './rivals.ts';
import { BankEvents, clamp, type BankAcquiredEvent, type ClientsGainedEvent, type PanicShockEvent, type RateMatchEvent } from './shared.ts';

export type DepositCurrency = 'UAH' | 'USD';

export interface DepositCohort {
  readonly currency: DepositCurrency;
  /** Ставка зафіксована в договорі: ринок рухається, а вона ні. */
  readonly rate: number;
  principal: Money;
  accrued: Money;
  /** Тижнів до погашення. */
  left: number;
}

export interface DepositsState {
  cohorts: DepositCohort[];
  /** Ставки, які банк пропонує зараз. */
  readonly rates: Record<DepositCurrency, number>;
  /** Ставка, прив'язана до ринку: частка від ринкової. `null` — задана вручну. */
  readonly follow: Record<DepositCurrency, number | null>;
  clients: number;
  /** Із них отримують у банку зарплату. */
  payrollClients: number;
  /** Паніка 0..1. */
  panic: number;
  /** Поштовх від подій; щотижня слабшає. */
  shock: number;
}

export interface DepositsConfig {
  readonly clients: number;
  /** Ставки відносно ринку на старті. */
  readonly initialRateFactor?: number;
  readonly inherited?: { readonly termUah: number; readonly termUsd?: number; readonly current: number; readonly rate: number };
}

const SLICE = 'deposits';
export const TERM_WEEKS = 24;
/** Гривень на поточному рахунку середнього клієнта у цінах 2021 року. */
const BALANCE_PER_CLIENT = 6500;
/** Нових гривневих вкладів на тиждень по країні, млн грн у цінах 2021 року. */
const MARKET_FLOW_UAH = 11_000;
const MARKET_FLOW_USD = 3_800;
const MARKET_NEW_CLIENTS = 70_000;
export const DEPOSIT_ELASTICITY = 2.6;

const TERM_ACCOUNT = ACC.termDepositsRetail;
/** Рахунок, через який рухаються гроші цієї валюти. */
export const settlementAccount = (currency: DepositCurrency): string => (currency === 'UAH' ? ACC.nostroNbu : ACC.nostroBanks);

export const depositsState = (view: Pick<SimView, 'state'>): DepositsState => view.state.slice<DepositsState>(SLICE);

export const marketDepositRate = (view: Pick<SimView, 'macro'>, currency: DepositCurrency): number =>
  currency === 'UAH' ? view.macro.depositRate : view.macro.depositRateUsd;

export function termDeposits(view: Pick<SimView, 'state'>, currency: DepositCurrency): Money {
  return sum(depositsState(view).cohorts.filter((c) => c.currency === currency).map((c) => c.principal), currency);
}

/** Очікуваний тижневий приплив строкових вкладів за заданої ставки, у млн валюти. */
export function expectedInflow(view: Pick<SimView, 'state' | 'macro'>, currency: DepositCurrency, rate: number): number {
  const { macro } = view;
  const market = currency === 'UAH' ? MARKET_FLOW_UAH : MARKET_FLOW_USD / 27;
  const advantage = rate / Math.max(0.002, marketDepositRate(view, currency));
  // У кризу люди тримають гроші під рукою, а не на строк.
  const mood = (1 - macro.stress * 0.55) * (1 - depositsState(view).panic);
  // Валютний ринок не росте разом із гривневими цінами.
  const size = currency === 'UAH' ? macro.marketSize : 1;
  return market * size * mood * marketShare(view, 'deposits', advantage, currency === 'UAH' ? DEPOSIT_ELASTICITY : 0.8);
}

/** Частка вкладників, що залишаються на новий строк. */
export function rolloverRate(view: Pick<SimView, 'state' | 'macro'>, currency: DepositCurrency): number {
  const { panic, rates } = depositsState(view);
  const advantage = Math.log(Math.max(0.05, rates[currency] / Math.max(0.002, marketDepositRate(view, currency))));
  const base = 0.62 + clamp(advantage, -1.5, 0.5) * (currency === 'UAH' ? 0.8 : 0.2) + (view.state.reputation - 0.5) * 0.4;
  return clamp(base, 0.05, 0.93) * (1 - panic * 0.8);
}

export function createDeposits(config: DepositsConfig): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network'],
    setup(ctx: SimContext) {
      const factor = config.initialRateFactor ?? 1;
      const state = ctx.state.registerSlice<DepositsState>(SLICE, {
        cohorts: [],
        rates: { UAH: ctx.macro.depositRate * factor, USD: ctx.macro.depositRateUsd * factor },
        follow: { UAH: null, USD: null },
        clients: config.clients,
        payrollClients: 0,
        panic: 0,
        shock: 0,
      });
      if (config.inherited) inherit(ctx, state, config.inherited);

      ctx.registerCommand({
        type: 'deposits.rate',
        area: 'retail',
        run: (params) => {
          const currency = textParam(params, 'currency') === 'USD' ? 'USD' : 'UAH';
          state.rates[currency] = numberParam(params, 'rate', 0, 0.4);
          state.follow[currency] = null;
        },
      });
      ctx.registerCommand({
        type: 'deposits.follow',
        area: 'retail',
        run: (params) => {
          state.follow[textParam(params, 'currency') === 'USD' ? 'USD' : 'UAH'] = numberParam(params, 'ratio', 0, 2);
          followMarket(ctx, state);
        },
      });
      ctx.bus.on(CoreEvents.weekBegin, () => followMarket(ctx, state), { priority: PRIORITY.market - 20 });

      ctx.bus.on<ClientsGainedEvent>(BankEvents.clientsGained, ({ count, payroll }) => {
        state.clients += count;
        if (payroll) state.payrollClients += count;
      });
      ctx.bus.on<BankAcquiredEvent>(BankEvents.bankAcquired, ({ clients, deposits }) => {
        state.clients += clients;
        inherit(ctx, state, deposits);
      });
      ctx.bus.on<RateMatchEvent>(BankEvents.rateMatch, ({ ratio }) => {
        state.follow.UAH = ratio;
        followMarket(ctx, state);
      });
      ctx.bus.on<PanicShockEvent>(BankEvents.panicShock, ({ delta }) => {
        state.shock = clamp(state.shock + delta, 0, 1);
        if (delta < 0) state.panic = clamp(state.panic + delta, 0, 1);
      });

      ctx.bus.on(CoreEvents.weekMain, () => {
        updatePanic(ctx, state);
        moveClients(ctx, state);
        currentAccounts(ctx, state);
        matureDeposits(ctx, state);
        earlyWithdrawals(ctx, state);
        raiseDeposits(ctx, state);
      });
      ctx.bus.on(CoreEvents.weekAccrual, () => accrue(ctx, state), { priority: PRIORITY.accrual });
      ctx.bus.on(CoreEvents.monthEnd, () => chargeFees(ctx, state), { priority: PRIORITY.accrual });

      ctx.contributeToRatios(() => {
        const inUah = (m: Money): Money =>
          m.currency === 'UAH' ? m : fromMinor(Math.round(m.minor * ctx.macro.fx.USD), 'UAH');
        const soon = sum(state.cohorts.filter((c) => c.left <= 4).map((c) => inUah(c.principal)));
        const later = sum(state.cohorts.filter((c) => c.left > 4).map((c) => inUah(c.principal)));
        const current = ctx.journal.balance(ACC.currentAccountsRetail);
        // Спрощений LCR: третина поточних, 80% вкладів зі строком цього місяця, 10% решти.
        return { stressedOutflow: sum([scale(current, 0.35), scale(soon, 0.8), scale(later, 0.1)]) };
      });
    },
  };
}

/** Ставка, яку гравець прив'язав до ринку, рухається за ним сама. */
function followMarket(ctx: SimContext, state: DepositsState): void {
  for (const currency of ['UAH', 'USD'] as const) {
    const ratio = state.follow[currency];
    if (ratio !== null) state.rates[currency] = clamp(marketDepositRate(ctx, currency) * ratio, 0, 0.4);
  }
}

/** Клієнти придбаного банку приходять разом із грошима, які банк їм винен. */
function inherit(ctx: SimContext, state: DepositsState, from: NonNullable<DepositsConfig['inherited']>): void {
  const current = mln(from.current);
  ctx.post('Прийнято поточні рахунки клієнтів', debit(ACC.nostroNbu, current), credit(ACC.currentAccountsRetail, current));
  const portfolios: [Money, DepositCurrency, number][] = [
    [mln(from.termUah), 'UAH', from.rate],
    [money((from.termUsd ?? 0) * 1e6, 'USD'), 'USD', ctx.macro.depositRateUsd * 1.2],
  ];
  for (const [amount, currency, rate] of portfolios) {
    ctx.post('Прийнято строкові вклади клієнтів', debit(settlementAccount(currency), amount), credit(TERM_ACCOUNT, amount));
    if (amount.minor === 0) continue;
    // Драбина погашень: вклади спливають поступово, а не одного дня.
    allocate(amount, TERM_WEEKS).forEach((principal, index) => {
      state.cohorts.push({ currency, rate, principal, accrued: zero(currency), left: index + 1 });
    });
  }
}

/**
 * Паніка наростає за тижні, а вщухає місяцями. Живиться трьома речами: кризою в
 * країні, поганою репутацією і новинами саме про ваш банк.
 */
function updatePanic(ctx: SimContext, state: DepositsState): void {
  const climate = Math.pow(ctx.macro.stress, 2) * (1.15 - ctx.state.reputation);
  const target = clamp(climate - 0.15 + state.shock, 0, 1);
  const before = state.panic;
  state.panic = target > state.panic ? state.panic + (target - state.panic) * 0.5 : Math.max(target, state.panic * 0.88);
  state.shock *= 0.7;
  if (before < 0.3 && state.panic >= 0.3) {
    ctx.log('Вкладники нервують: у відділеннях черги, забирають гроші достроково', 'critical');
  } else if (before >= 0.15 && state.panic < 0.15) {
    ctx.log('Паніка вщухла, вкладники заспокоїлись', 'success');
  }
}

function moveClients(ctx: SimContext, state: DepositsState): void {
  const gained = MARKET_NEW_CLIENTS * presence(ctx) * trustFactor(ctx) * (1 - ctx.macro.stress * 0.5) * ctx.rng.lognormalFactor(0.15) / pressure(ctx, 'clients');
  // Від поганого сервісу йдуть швидше, від банку із застосунком — повільніше.
  const churn = 0.003 * clamp(1.6 - ctx.state.reputation, 0.6, 1.6) * (hasProject(ctx, 'app') ? 0.7 : 1);
  state.clients = Math.max(0, state.clients * (1 - churn) + gained);
  state.payrollClients = Math.max(0, state.payrollClients * (1 - churn * 0.6));
}

/** Залишки на поточних рахунках тягнуться до звичного рівня; паніка його ламає. */
function currentAccounts(ctx: SimContext, state: DepositsState): void {
  const balance = ctx.journal.balance(ACC.currentAccountsRetail);
  const target = money(
    (state.clients + state.payrollClients) * BALANCE_PER_CLIENT * ctx.macro.marketSize * (1 - state.panic * 0.55),
  );
  const change = scale(subtract(target, balance), 0.14 * ctx.rng.lognormalFactor(0.2));
  if (change.minor > 0) {
    receive(ctx, 'Надходження на рахунки населення', ACC.currentAccountsRetail, change);
  } else {
    payOut(ctx, 'Зняття з рахунків населення', ACC.currentAccountsRetail, min(scale(change, -1), balance));
  }
}

function matureDeposits(ctx: SimContext, state: DepositsState): void {
  for (const cohort of state.cohorts) cohort.left -= 1;
  const matured = state.cohorts.filter((c) => c.left <= 0);
  state.cohorts = state.cohorts.filter((c) => c.left > 0);
  for (const cohort of matured) {
    const rolled = scale(cohort.principal, rolloverRate(ctx, cohort.currency));
    payOut(ctx, 'Виплата відсотків за вкладами', ACC.accruedDepositExpense, cohort.accrued);
    payOut(ctx, 'Повернення строкових вкладів', TERM_ACCOUNT, subtract(cohort.principal, rolled));
    addCohort(state, cohort.currency, rolled, state.rates[cohort.currency]);
  }
}

/** Дострокове розірвання: клієнт готовий втратити відсотки, аби забрати тіло. */
function earlyWithdrawals(ctx: SimContext, state: DepositsState): void {
  if (state.panic < 0.12) return;
  // Під час воєнного стану НБУ обмежив видачу готівки — це стримує відплив.
  const share = state.panic * (ctx.macro.forbearance ? 0.035 : 0.075);
  for (const cohort of state.cohorts) {
    const amount = scale(cohort.principal, share);
    const forfeited = scale(cohort.accrued, share);
    if (cohort.currency === 'UAH') {
      ctx.post('Сторно відсотків за розірваними вкладами', debit(ACC.accruedDepositExpense, forfeited), credit(ACC.interestExpenseTermRetail, forfeited));
    } else if (forfeited.minor > 0) {
      ctx.postFxResult('Сторно відсотків за розірваними валютними вкладами', {
        currency: 'USD', amount: forfeited, account: ACC.accruedDepositExpense, resultAccount: ACC.interestExpenseTermRetail, kind: 'income',
      });
    }
    cohort.accrued = subtract(cohort.accrued, forfeited);
    cohort.principal = subtract(cohort.principal, amount);
    payOut(ctx, 'Дострокове зняття вкладів', TERM_ACCOUNT, amount);
  }
}

function raiseDeposits(ctx: SimContext, state: DepositsState): void {
  for (const currency of ['UAH', 'USD'] as const) {
    const expected = expectedInflow(ctx, currency, state.rates[currency]);
    const amount = money(expected * 1e6 * ctx.rng.lognormalFactor(0.2), currency);
    receive(ctx, 'Залучення строкових вкладів', TERM_ACCOUNT, amount);
    addCohort(state, currency, amount, state.rates[currency]);
  }
}

function addCohort(state: DepositsState, currency: DepositCurrency, principal: Money, rate: number): void {
  if (principal.minor > 0) state.cohorts.push({ currency, rate, principal, accrued: zero(currency), left: TERM_WEEKS });
}

/** Третину гривневих сум клієнти приносять і забирають готівкою. */
const CASH_SHARE = 0.3;

function receive(ctx: SimContext, narrative: string, account: string, amount: Money): void {
  if (amount.currency !== 'UAH') {
    ctx.post(narrative, debit(ACC.nostroBanks, amount), credit(account, amount));
    return;
  }
  const cash = scale(amount, CASH_SHARE);
  ctx.post(narrative, debit(ACC.cashVault, cash), debit(ACC.nostroNbu, subtract(amount, cash)), credit(account, amount));
}

/**
 * Виплата. Готівкою — скільки є в касі; решта переказом. Якщо каса порожня,
 * клієнт свої гроші отримає, але розповість про це всім.
 */
function payOut(ctx: SimContext, narrative: string, account: string, amount: Money): void {
  if (amount.minor <= 0) return;
  if (amount.currency !== 'UAH') {
    ctx.post(narrative, debit(account, amount), credit(ACC.nostroBanks, amount));
    return;
  }
  const wanted = scale(amount, CASH_SHARE);
  const cash = min(wanted, ctx.journal.balance(ACC.cashVault));
  ctx.post(narrative, debit(account, amount), credit(ACC.cashVault, cash), credit(ACC.nostroNbu, subtract(amount, cash)));
  const unmet = subtract(wanted, cash);
  if (unmet.minor > 0) {
    const vaultTurnover = Math.max(1, toMln(ctx.journal.balance(ACC.currentAccountsRetail)) * 0.02);
    ctx.state.adjustReputation(-0.02 * clamp(toMln(unmet) / vaultTurnover, 0, 1));
  }
}

function accrue(ctx: SimContext, state: DepositsState): void {
  const interest: Record<DepositCurrency, Money> = { UAH: zero('UAH'), USD: zero('USD') };
  for (const cohort of state.cohorts) {
    const due = weeklyInterest(cohort.principal, cohort.rate);
    cohort.accrued = add(cohort.accrued, due);
    interest[cohort.currency] = add(interest[cohort.currency], due);
  }
  ctx.post('Нарахування відсотків за вкладами', debit(ACC.interestExpenseTermRetail, interest.UAH), credit(ACC.accruedDepositExpense, interest.UAH));
  if (interest.USD.minor > 0) {
    ctx.postFxResult('Нарахування відсотків за валютними вкладами', {
      currency: 'USD', amount: interest.USD, account: ACC.accruedDepositExpense, resultAccount: ACC.interestExpenseTermRetail, kind: 'expense',
    });
  }
}

/** Місячна економіка картки: комісії мінус процесинг. */
export function clientEconomics(view: Pick<SimView, 'state' | 'macro'>): { readonly fee: number; readonly cost: number } {
  const size = view.macro.marketSize;
  return {
    fee: (24 + (hasProject(view, 'app-banking') ? 6 : 0) + (hasProject(view, 'app-bonds') ? 5 : 0)) * size,
    // Чужий процесинг бере за кожну картку й транзакцію.
    cost: (hasProject(view, 'processing') ? 2.5 : 13) * size,
  };
}

function chargeFees(ctx: SimContext, state: DepositsState): void {
  const { fee, cost } = clientEconomics(ctx);
  const income = money(state.clients * fee);
  const processing = money(state.clients * cost);
  ctx.post('Комісії за картками й платежами', debit(ACC.nostroNbu, income), credit(ACC.feeIncomeCards, income));
  ctx.post('Процесинг та платіжні системи', debit(ACC.itCost, processing), credit(ACC.nostroNbu, processing));
}
