/**
 * Казначейство: пульт ліквідності всього банку.
 *
 * Працює останнім у тижні, коли відомо все: хто приніс, хто забрав, скільки
 * пішло на зарплати. Розрив закриває сходинками — від найдешевших грошей до
 * кредиту останньої надії. Надлишок не лежить без діла: іде в депсертифікати
 * або ОВДП, які платять більше, та заморожують гроші на рік.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  WEEKS_IN_YEAR,
  add,
  convert,
  credit,
  debit,
  describeMoney,
  fromMinor,
  max,
  min,
  mln,
  money,
  numberParam,
  scale,
  subtract,
  sum,
  toMln,
  weeklyInterest,
  zero,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { hubCount } from './network.ts';
import { hasProject } from './projects.ts';
import { canRefinance, fxLicenceSuspended } from './regulator.ts';
import { BankEvents, clamp, spendable, type PanicShockEvent } from './shared.ts';

export interface BondTranche {
  nominal: Money;
  readonly yield: number;
  /** Тижнів до погашення. */
  left: number;
}

export interface TreasuryState {
  /** Залишок на коррахунку, який тримаємо на щоденні платежі. */
  buffer: Money;
  /** Яку частку вільних коштів тримати в ОВДП. */
  bondShare: number;
  bonds: BondTranche[];
  interbankRate: number;
  /** Скільки тижнів поспіль банк не виконує всі платежі. */
  weeksOverdue: number;
  /** Згладжений тижневий розхід каси. */
  cashNeed: Money;
  /** Скільки доларів уже куплено цього тижня. */
  usdBought: Money;
}

const SLICE = 'treasury';
/** Після стількох тижнів невиконаних платежів НБУ закриває банк. */
export const OVERDUE_LIMIT = 3;
/** Спред на купівлі та продажу валюти. */
const FX_SPREAD = 0.004;
/** НБУ фізично не дасть купити більше. */
const FX_HARD_LIMIT = 0.3;

export const treasuryState = (view: Pick<SimView, 'state'>): TreasuryState => view.state.slice<TreasuryState>(SLICE);

/** Відкрита валютна позиція в доларах: плюс — доларів більше, ніж винні. */
export const usdPosition = (view: Pick<SimView, 'journal'>): Money => scale(view.journal.balance(ACC.fxPosition, 'USD'), -1);

/** Скільки втратимо, якщо продати ОВДП просто зараз, частка номіналу. */
export function bondDiscount(view: Pick<SimView, 'macro'>, bond: BondTranche): number {
  return clamp(0.01 + (view.macro.bondYield + 0.02 - bond.yield) * (bond.left / WEEKS_IN_YEAR), 0.005, 0.3);
}

/**
 * Скільки доларів реально купити за тиждень: ринок неглибокий, а у кризу НБУ ще
 * й обмежує купівлю. Продати можна скільки завгодно.
 */
export function usdPurchaseLimit(view: Pick<SimView, 'state' | 'macro' | 'equity'>): Money {
  const weekly = toMln(max(zero(), view.equity())) * 0.05 * (1 - view.macro.stress * 0.8);
  const limit = money((weekly / view.macro.fx.USD) * 1e6, 'USD');
  return max(zero('USD'), subtract(limit, treasuryState(view).usdBought));
}

const cashFee = (view: Pick<SimView, 'state'>): number =>
  0.004 * (hasProject(view, 'cash-service') ? 0.3 : 1) * (hubCount(view) > 0 ? 0.75 : 1);

export function createTreasury(config: { readonly buffer: number; readonly bondShare?: number }): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network', 'regulator'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<TreasuryState>(SLICE, {
        buffer: mln(config.buffer),
        bondShare: config.bondShare ?? 0.2,
        bonds: [],
        interbankRate: 0,
        weeksOverdue: 0,
        cashNeed: zero(),
        usdBought: zero('USD'),
      });

      ctx.registerCommand({ type: 'treasury.buffer', area: 'treasury', run: (p) => void (state.buffer = mln(numberParam(p, 'mln', 0, 100_000))) });
      ctx.registerCommand({ type: 'treasury.bonds', area: 'treasury', run: (p) => void (state.bondShare = numberParam(p, 'share', 0, 0.8)) });
      ctx.registerCommand({
        type: 'treasury.fx',
        area: 'treasury',
        check: (p) => {
          const usd = money(numberParam(p, 'usd', -10_000, 10_000) * 1e6, 'USD');
          const rate = ctx.macro.fx.USD;
          const limit = usdPurchaseLimit(ctx);
          if (usd.minor > limit.minor) return `Цього тижня на ринку можна купити щонайбільше ${describeMoney(limit)}`;
          if (usd.minor > 0 && spendable(ctx).minor < usd.minor * rate) return 'Бракує вільної гривні';
          if (usd.minor < 0 && ctx.journal.balance(ACC.nostroBanks, 'USD').minor < -usd.minor) return 'Стільки доларів у банку немає';
          const after = Math.abs(add(usdPosition(ctx), usd).minor * rate);
          const now = Math.abs(usdPosition(ctx).minor * rate);
          if (after > now && fxLicenceSuspended(ctx)) return 'Валютну ліцензію призупинено: позицію можна лише закривати';
          return after > now && after > ctx.equity().minor * FX_HARD_LIMIT ? 'Позиція перевищить 30% капіталу — НБУ не пропустить угоду' : null;
        },
        run: (p) => {
          const usd = money(numberParam(p, 'usd', -10_000, 10_000) * 1e6, 'USD');
          if (usd.minor > 0) state.usdBought = add(state.usdBought, usd);
          tradeUsd(ctx, usd);
        },
      });

      ctx.bus.on(CoreEvents.weekBegin, () => {
        state.usdBought = zero('USD');
        revalue(ctx);
      }, { priority: PRIORITY.macro });
      ctx.bus.on(CoreEvents.weekAccrual, () => accrue(ctx, state), { priority: PRIORITY.accrual });
      ctx.bus.on(CoreEvents.monthEnd, () => settleAccruals(ctx), { priority: PRIORITY.treasury });
      ctx.bus.on(CoreEvents.weekTreasury, () => {
        matureBonds(ctx, state);
        coverUsd(ctx);
        alignReserves(ctx);
        supplyCash(ctx, state);
        repayDebts(ctx, state);
        coverShortfall(ctx, state);
        investSurplus(ctx, state);
      }, { priority: PRIORITY.treasury });

      ctx.contributeToRatios(() => ({
        stressedOutflow: sum([ctx.journal.balance(ACC.interbankTaken), scale(ctx.journal.balance(ACC.nbuRefinancing), 0.1)]),
      }));
    },
  };
}

/** Переоцінка: зміна курсу × відкрита позиція = прибуток або збиток тижня. */
function revalue(ctx: SimContext): void {
  const value = fromMinor(Math.round(usdPosition(ctx).minor * ctx.macro.fx.USD), 'UAH');
  const change = subtract(value, ctx.journal.balance(ACC.fxPositionUah));
  if (change.minor > 0) ctx.post('Переоцінка валютної позиції', debit(ACC.fxPositionUah, change), credit(ACC.fxTradingResult, change));
  else {
    const loss = scale(change, -1);
    ctx.post('Переоцінка валютної позиції', debit(ACC.fxTradingResult, loss), credit(ACC.fxPositionUah, loss));
  }
  if (Math.abs(toMln(change)) > toMln(ctx.equity()) * 0.01) {
    ctx.log(`Переоцінка валюти: ${change.minor > 0 ? 'прибуток' : 'збиток'} ${describeMoney(fromMinor(Math.abs(change.minor), 'UAH'))}`, change.minor > 0 ? 'success' : 'warning');
  }
}

/** Купівля (плюс) або продаж (мінус) доларів за гривню, без перевірки лімітів. */
export function tradeUsd(ctx: SimContext, usd: Money): void {
  if (usd.minor === 0) return;
  const volume = fromMinor(Math.abs(usd.minor), 'USD');
  const official = convert(volume, 'UAH', ctx.macro.fx.USD);
  const spread = scale(official, FX_SPREAD);
  if (usd.minor > 0) {
    const shortage = max(zero(), subtract(add(official, spread), ctx.journal.balance(ACC.nostroNbu)));
    const sold = min(shortage, ctx.journal.balance(ACC.nbuCertificates));
    ctx.post('Продаж депозитних сертифікатів НБУ', debit(ACC.nostroNbu, sold), credit(ACC.nbuCertificates, sold));
    ctx.post('Купівля доларів', debit(ACC.nostroBanks, volume), credit(ACC.fxPosition, volume));
    ctx.post('Купівля доларів', debit(ACC.fxPositionUah, official), debit(ACC.fxTradingResult, spread), credit(ACC.nostroNbu, add(official, spread)));
  } else {
    ctx.post('Продаж доларів', debit(ACC.fxPosition, volume), credit(ACC.nostroBanks, volume));
    ctx.post('Продаж доларів', debit(ACC.nostroNbu, subtract(official, spread)), debit(ACC.fxTradingResult, spread), credit(ACC.fxPositionUah, official));
  }
}

/** Клієнти забрали більше доларів, ніж було, — докуповуємо за будь-яких умов. */
function coverUsd(ctx: SimContext): void {
  const balance = ctx.journal.balance(ACC.nostroBanks, 'USD');
  if (balance.minor < 0) tradeUsd(ctx, scale(balance, -1));
}

function alignReserves(ctx: SimContext): void {
  const { journal, macro } = ctx;
  const uah = sum([journal.balance(ACC.currentAccountsRetail), journal.balance(ACC.currentAccountsCorporate)]);
  const usd = convert(journal.balance(ACC.termDepositsRetail, 'USD'), 'UAH', macro.fx.USD);
  const required = add(scale(uah, macro.reserveRequirement), scale(usd, macro.reserveRequirementFx));
  const change = subtract(required, journal.balance(ACC.mandatoryReserves));
  if (change.minor > 0) ctx.post('Обов’язкові резерви в НБУ', debit(ACC.mandatoryReserves, change), credit(ACC.nostroNbu, change));
  else ctx.post('Вивільнення обов’язкових резервів', debit(ACC.nostroNbu, scale(change, -1)), credit(ACC.mandatoryReserves, scale(change, -1)));
}

/** Каса тримає запас на два-три тижні зняття; кожен рейс коштує грошей. */
function supplyCash(ctx: SimContext, state: TreasuryState): void {
  const base = scale(add(ctx.journal.balance(ACC.currentAccountsRetail), ctx.journal.balance(ACC.termDepositsRetail)), 0.025);
  state.cashNeed = add(scale(state.cashNeed, 0.6), scale(base, 0.4));
  const gap = subtract(max(state.cashNeed, mln(1)), ctx.journal.balance(ACC.cashVault));
  if (Math.abs(gap.minor) < state.cashNeed.minor * 0.1) return;
  const amount = fromMinor(Math.abs(gap.minor), 'UAH');
  const sides = [debit(ACC.cashVault, amount), credit(ACC.nostroNbu, amount)];
  if (gap.minor > 0) ctx.post('Підкріплення кас готівкою', ...sides);
  else ctx.post('Здавання надлишку готівки', debit(ACC.nostroNbu, amount), credit(ACC.cashVault, amount));
  const fee = scale(amount, cashFee(ctx));
  ctx.post('Інкасація та перерахунок готівки', debit(ACC.cashLogisticsCost, fee), credit(ACC.nostroNbu, fee));
}

function repayDebts(ctx: SimContext, state: TreasuryState): void {
  const free = (): Money => max(zero(), ctx.journal.balance(ACC.nostroNbu));
  // Прострочені платежі клієнтів — перші в черзі.
  const overdue = min(ctx.journal.balance(ACC.otherPayables), free());
  ctx.post('Виконання затриманих платежів', debit(ACC.otherPayables, overdue), credit(ACC.nostroNbu, overdue));
  // Овернайт повертають наступного ж дня; якщо треба — позичать знову.
  const interbank = min(ctx.journal.balance(ACC.interbankTaken), free());
  ctx.post('Повернення міжбанківського кредиту', debit(ACC.interbankTaken, interbank), credit(ACC.nostroNbu, interbank));
  const extra = subtract(add(free(), ctx.journal.balance(ACC.nbuCertificates)), scale(state.buffer, 2));
  const refinancing = min(ctx.journal.balance(ACC.nbuRefinancing), max(zero(), min(extra, free())));
  ctx.post('Погашення рефінансування НБУ', debit(ACC.nbuRefinancing, refinancing), credit(ACC.nostroNbu, refinancing));
}

/** Ліміт, який інші банки готові відкрити на вас. */
export function interbankLimit(view: Pick<SimView, 'state' | 'macro' | 'equity'>): Money {
  const trust = clamp((view.state.reputation - 0.15) * 1.2, 0, 1) * (1 - view.macro.stress * 0.7);
  return max(zero(), scale(view.equity(), trust * 0.5));
}

export function refinancingLimit(view: SimView): Money {
  if (!canRefinance(view)) return zero();
  const { journal } = view;
  const collateral = add(
    scale(journal.balance(ACC.governmentBonds), 0.85),
    scale(subtract(view.ratios().grossLoans, view.ratios().nonPerformingLoans), 0.35),
  );
  return max(zero(), subtract(collateral, journal.balance(ACC.nbuRefinancing)));
}

export const refinancingRate = (view: Pick<SimView, 'macro'>): number => view.macro.keyRate + 0.02;

function coverShortfall(ctx: SimContext, state: TreasuryState): void {
  const need = (): Money => max(zero(), subtract(state.buffer, ctx.journal.balance(ACC.nostroNbu)));

  // 1. Депсертифікати — миттєво й без втрат.
  const certificates = min(need(), ctx.journal.balance(ACC.nbuCertificates));
  ctx.post('Продаж депозитних сертифікатів НБУ', debit(ACC.nostroNbu, certificates), credit(ACC.nbuCertificates, certificates));

  // Далі позичаємо лише на реальні платежі, а не на комфортний запас.
  const urgent = (): Money => max(zero(), subtract(scale(state.buffer, 0.3), ctx.journal.balance(ACC.nostroNbu)));

  // 2. Міжбанк: дають тим, кому вірять.
  const overnight = min(urgent(), interbankLimit(ctx));
  if (overnight.minor > 0) {
    state.interbankRate = ctx.macro.keyRate + 0.01 + (1 - ctx.state.reputation) * 0.04 + ctx.macro.stress * 0.04;
    ctx.post('Кредит овернайт на міжбанку', debit(ACC.nostroNbu, overnight), credit(ACC.interbankTaken, overnight));
  }

  // 3. ОВДП раніше строку — зі збитком.
  sellBonds(ctx, state, urgent());

  // 4. Рефінансування НБУ під заставу, якщо регулятор вважає банк живим.
  const refinancing = min(urgent(), refinancingLimit(ctx));
  if (refinancing.minor > 0) {
    ctx.post('Кредит рефінансування НБУ', debit(ACC.nostroNbu, refinancing), credit(ACC.nbuRefinancing, refinancing));
    ctx.log(`Взято рефінансування НБУ: ${describeMoney(refinancing)}`, 'warning');
  }

  // 5. Грошей немає: платежі стають у чергу, і про це дізнаються всі.
  const nostro = ctx.journal.balance(ACC.nostroNbu);
  if (nostro.minor < 0) {
    const delayed = scale(nostro, -1);
    ctx.post('Платежі, які банк не зміг виконати вчасно', debit(ACC.nostroNbu, delayed), credit(ACC.otherPayables, delayed));
  }
  const overdue = ctx.journal.balance(ACC.otherPayables);
  if (overdue.minor === 0) {
    state.weeksOverdue = 0;
    return;
  }
  state.weeksOverdue += 1;
  ctx.state.adjustReputation(-0.05);
  ctx.emit<PanicShockEvent>({ type: BankEvents.panicShock, delta: 0.25 });
  ctx.log(`Банк затримує платежі на ${describeMoney(overdue)} — тиждень ${state.weeksOverdue} з ${OVERDUE_LIMIT}`, 'critical');
  if (state.weeksOverdue >= OVERDUE_LIMIT) {
    ctx.gameOver({
      kind: 'defeat',
      reason: 'liquidity',
      message: `Банк ${OVERDUE_LIMIT} тижні поспіль не виконував платежі клієнтів. НБУ запровадив тимчасову адміністрацію.`,
    });
  }
}

function sellBonds(ctx: SimContext, state: TreasuryState, need: Money): void {
  let left = need;
  for (const bond of [...state.bonds].sort((a, b) => a.left - b.left)) {
    if (left.minor <= 0) break;
    const discount = bondDiscount(ctx, bond);
    const nominal = min(bond.nominal, scale(left, 1 / (1 - discount)));
    const loss = scale(nominal, discount);
    ctx.post('Терміновий продаж ОВДП', debit(ACC.nostroNbu, subtract(nominal, loss)), debit(ACC.fxTradingResult, loss), credit(ACC.governmentBonds, nominal));
    bond.nominal = subtract(bond.nominal, nominal);
    left = subtract(left, subtract(nominal, loss));
  }
  state.bonds = state.bonds.filter((b) => b.nominal.minor > 0);
}

function matureBonds(ctx: SimContext, state: TreasuryState): void {
  for (const bond of state.bonds) bond.left -= 1;
  const matured = sum(state.bonds.filter((b) => b.left <= 0).map((b) => b.nominal));
  ctx.post('Погашення ОВДП', debit(ACC.nostroNbu, matured), credit(ACC.governmentBonds, matured));
  state.bonds = state.bonds.filter((b) => b.left > 0);
}

function investSurplus(ctx: SimContext, state: TreasuryState): void {
  const { journal } = ctx;
  const surplus = max(zero(), subtract(journal.balance(ACC.nostroNbu), state.buffer));
  const liquid = add(surplus, journal.balance(ACC.nbuCertificates));
  const bonds = journal.balance(ACC.governmentBonds);
  const wanted = subtract(scale(add(liquid, bonds), state.bondShare), bonds);
  // Купуємо поступово: аукціони щотижневі, а помилитись із моментом легко.
  const purchase = max(zero(), min(scale(wanted, 0.25), surplus));
  if (purchase.minor > mln(0.1).minor) {
    ctx.post('Купівля ОВДП', debit(ACC.governmentBonds, purchase), credit(ACC.nostroNbu, purchase));
    state.bonds.push({ nominal: purchase, yield: ctx.macro.bondYield, left: WEEKS_IN_YEAR });
  }
  const rest = max(zero(), subtract(journal.balance(ACC.nostroNbu), state.buffer));
  ctx.post('Розміщення в депозитні сертифікати НБУ', debit(ACC.nbuCertificates, rest), credit(ACC.nostroNbu, rest));
}

function accrue(ctx: SimContext, state: TreasuryState): void {
  const { journal, macro } = ctx;
  const income = add(
    weeklyInterest(journal.balance(ACC.nbuCertificates), macro.certificateRate),
    sum(state.bonds.map((b) => weeklyInterest(b.nominal, b.yield))),
  );
  ctx.post('Дохід за депсертифікатами та ОВДП', debit(ACC.accruedSecuritiesIncome, income), credit(ACC.interestIncomeSecurities, income));

  const usd = weeklyInterest(max(zero('USD'), journal.balance(ACC.nostroBanks, 'USD')), macro.nostroRateUsd);
  if (usd.minor > 0) {
    ctx.postFxResult('Відсотки за валютним коррахунком', {
      currency: 'USD', amount: usd, account: ACC.nostroBanks, resultAccount: ACC.interestIncomeSecurities, kind: 'income',
    });
  }

  const interbank = weeklyInterest(journal.balance(ACC.interbankTaken), state.interbankRate);
  ctx.post('Відсотки за міжбанківським кредитом', debit(ACC.interestExpenseInterbank, interbank), credit(ACC.accruedInterbankExpense, interbank));
  const refinancing = weeklyInterest(journal.balance(ACC.nbuRefinancing), refinancingRate(ctx));
  ctx.post('Відсотки за рефінансуванням НБУ', debit(ACC.interestExpenseNbu, refinancing), credit(ACC.accruedInterbankExpense, refinancing));
}

function settleAccruals(ctx: SimContext): void {
  const income = ctx.journal.balance(ACC.accruedSecuritiesIncome);
  ctx.post('Отримано дохід за цінними паперами', debit(ACC.nostroNbu, income), credit(ACC.accruedSecuritiesIncome, income));
  const expense = ctx.journal.balance(ACC.accruedInterbankExpense);
  ctx.post('Сплачено відсотки банкам і НБУ', debit(ACC.accruedInterbankExpense, expense), credit(ACC.nostroNbu, expense));
}
