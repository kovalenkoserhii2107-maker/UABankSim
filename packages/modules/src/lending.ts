/**
 * Кредити населенню: гроші готівкою і картки.
 *
 * Бізнес великих чисел. Гравець налаштовує воронку — поріг скорингу і ціну — а
 * результат бачить із запізненням: дефолти нового потоку дозрівають півроку.
 * Портфель ведеться тижневими когортами, що мігрують стадіями МСФЗ 9:
 * стадія 1 платить, стадія 2 прострочила, стадія 3 — NPL.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  add,
  credit,
  debit,
  describeMoney,
  min,
  mln,
  money,
  numberParam,
  scale,
  subtract,
  sum,
  weeklyInterest,
  WEEKS_IN_YEAR,
  zero,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { marketShare } from './demand.ts';
import { depositsState } from './deposits.ts';
import { REGIONS, networkState } from './network.ts';
import { hasProject } from './projects.ts';
import { BankEvents, clamp, writeOff, type BankAcquiredEvent, type BranchesLostEvent } from './shared.ts';

export type LoanProduct = 'cash' | 'card';

export interface LoanCohort {
  readonly product: LoanProduct;
  readonly rate: number;
  /** Імовірність дефолту за рік у спокійній економіці. */
  readonly pd: number;
  /** Тижнів до кінця строку. */
  left: number;
  age: number;
  stage1: Money;
  stage2: Money;
  stage3: Money;
  weeksInDefault: number;
}

export interface LendingState {
  cohorts: LoanCohort[];
  /** Поріг скорингу 0..1: 0 — видаємо всім, 1 — майже нікому. */
  cutoff: number;
  /** Надбавка до ринкової ставки, частка (0,02 = +2 п.п.). */
  markup: number;
  /** Видано за останній тиждень. */
  lastIssued: Money;
}

export interface LendingConfig {
  readonly cutoff?: number;
  readonly inherited?: { readonly performing: number; readonly npl: number; readonly rate: number; readonly pd: number };
}

const SLICE = 'lending';
const ACCOUNT: Record<LoanProduct, string> = { cash: ACC.loansRetailCash, card: ACC.loansRetailCards };
const TERM: Record<LoanProduct, number> = { cash: 72, card: 96 };
const CARD_SHARE = 0.35;
const CARD_PREMIUM = 0.08;
/** Попит на кредити по країні за тиждень, млн грн у цінах 2021 року. */
const MARKET_DEMAND = 15_000;
const LOAN_ELASTICITY = 2.2;

/** Скільки втрачаємо, якщо позичальник таки не заплатив. */
export const RETAIL_LGD = 0.8;
/** Зі стадії 2 за тиждень: одужує 22%, падає у дефолт 26%. */
const CURE = 0.22;
const FALL = 0.26;
const DEFAULT_GIVEN_DELINQUENT = FALL / (CURE + FALL);
/** Через рік після дефолту борг списують. */
const WRITE_OFF_WEEKS = WEEKS_IN_YEAR;
/** Залучення, перевірка й оформлення позичальника, частка суми кредиту. */
export const ORIGINATION_COST = 0.03;
/** Стягнення: частка боргу стадії 3, що повертається за тиждень. */
const COLLECTION = 0.0035;

export const lendingState = (view: Pick<SimView, 'state'>): LendingState => view.state.slice<LendingState>(SLICE);

/** Частка заявок, що проходять скоринг. */
export const approvalRate = (cutoff: number): number => 0.04 + 0.9 * Math.pow(1 - clamp(cutoff, 0, 1), 1.1);

/** Річна дефолтність нового потоку за заданого порога, у спокійній економіці. */
export function newLoanPd(view: Pick<SimView, 'state'>, cutoff: number, markup: number): number {
  const base = 0.03 + 0.42 * Math.pow(1 - clamp(cutoff, 0, 1), 2);
  const bureau = hasProject(view, 'bureau') ? 0.78 : 1;
  // Досвідчений менеджер бачить шахрая; новачок — ні.
  const staff = 1.2 - 0.4 * networkState(view).staffQuality;
  // На дорогий кредит погоджуються ті, кому більше ніхто не дає.
  const adverse = 1 + Math.max(0, markup) * 2.5;
  const { payrollClients, clients } = depositsState(view);
  const payroll = 1 - 0.35 * clamp(payrollClients / Math.max(1, clients), 0, 1);
  return clamp(base * bureau * staff * adverse * payroll, 0.005, 0.6);
}

/** Множник кризи: у стрес не платять і ті, хто завжди платив. */
export const stressMultiplier = (stress: number): number => 1 + stress * 2;

export const cashLoanRate = (view: Pick<SimView, 'state' | 'macro'>, markup: number): number =>
  Math.max(0.03, view.macro.retailLoanRate + markup);

/** Очікувана тижнева видача за заданих параметрів, млн грн. */
export function expectedIssuance(view: Pick<SimView, 'state' | 'macro'>, cutoff: number, markup: number): number {
  const { macro } = view;
  const advantage = macro.retailLoanRate / cashLoanRate(view, markup);
  const market = MARKET_DEMAND * marketShare(view, 'loans', advantage, LOAN_ELASTICITY);
  const own = depositsState(view).clients * 45e-6;
  return (market + own) * macro.marketSize * (1 - macro.stress * 0.7) * approvalRate(cutoff);
}

/** Резерв, якого вимагає модель, до множника облікової політики. */
export function cohortAllowance(cohort: LoanCohort, stress: number): Money {
  const pd = Math.min(1, cohort.pd * stressMultiplier(stress));
  // Стадія 1 — збитки за рік; амортизований кредит у середньому винен половину.
  return sum([scale(cohort.stage1, pd * RETAIL_LGD * 0.55), scale(cohort.stage2, 0.45), scale(cohort.stage3, RETAIL_LGD)]);
}

/** Резерв під готовий портфель, який переходить до банку: живі й мертві кредити, млн грн. */
export const bookAllowance = (view: Pick<SimView, 'macro'>, performing: number, npl: number, pd: number): Money =>
  cohortAllowance(
    { product: 'cash', rate: 0, pd, left: 1, age: 0, stage1: mln(performing), stage2: zero(), stage3: mln(npl), weeksInDefault: 0 },
    view.macro.stress,
  );

const outstanding = (c: LoanCohort): Money => sum([c.stage1, c.stage2, c.stage3]);
export const retailPortfolio = (view: Pick<SimView, 'state'>): Money => sum(lendingState(view).cohorts.map(outstanding));
export const retailNpl = (view: Pick<SimView, 'state'>): Money => sum(lendingState(view).cohorts.map((c) => c.stage3));

/** Скільки колектори дадуть за проблемний портфель, частка від боргу. */
export const nplPrice = (view: Pick<SimView, 'macro'>): number => 0.16 * (1 - view.macro.stress * 0.6);

export function createLending(config: LendingConfig = {}): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network', 'deposits'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<LendingState>(SLICE, {
        cohorts: [],
        cutoff: config.cutoff ?? 0.55,
        markup: 0,
        lastIssued: zero(),
      });
      if (config.inherited) inherit(ctx, state, config.inherited);

      ctx.registerCommand({
        type: 'lending.cutoff',
        area: 'retail',
        run: (params) => void (state.cutoff = numberParam(params, 'value', 0, 1)),
      });
      ctx.registerCommand({
        type: 'lending.markup',
        area: 'retail',
        run: (params) => void (state.markup = numberParam(params, 'value', -0.15, 0.2)),
      });
      ctx.registerCommand({
        type: 'lending.sell-npl',
        area: 'risk',
        check: () => (retailNpl(ctx).minor < mln(3).minor ? 'Проблемних кредитів замало, щоб хтось їх купив' : null),
        run: () => sellNpl(ctx, state),
      });

      // Хто жив у зоні бойових дій, той наступного дня не платить.
      ctx.bus.on<BranchesLostEvent>(BankEvents.branchesLost, ({ region, share }) => {
        const country = REGIONS.reduce((total, r) => total + r.weight, 0);
        const affected = share * ((REGIONS.find((r) => r.id === region)?.weight ?? 0) / country) * 0.6;
        for (const cohort of state.cohorts) {
          const lost = scale(cohort.stage1, affected);
          cohort.stage1 = subtract(cohort.stage1, lost);
          cohort.stage2 = add(cohort.stage2, scale(lost, 0.5));
          cohort.stage3 = add(cohort.stage3, subtract(lost, scale(lost, 0.5)));
        }
      });

      ctx.bus.on<BankAcquiredEvent>(BankEvents.bankAcquired, ({ loans }) => inherit(ctx, state, loans));

      ctx.bus.on(CoreEvents.weekMain, () => {
        repay(ctx, state);
        migrate(ctx, state.cohorts);
        collectAndWriteOff(ctx, state);
        originate(ctx, state);
        state.cohorts = state.cohorts.filter((c) => outstanding(c).minor > 0);
      });

      ctx.bus.on(CoreEvents.weekAccrual, () => {
        // Відсотки визнаємо лише за тими, хто справді платить: жодних "паперових" доходів.
        const interest = sum(state.cohorts.map((c) => weeklyInterest(c.stage1, c.rate)));
        ctx.post('Нарахування відсотків за кредитами населенню', debit(ACC.accruedRetailInterest, interest), credit(ACC.interestIncomeRetail, interest));
      }, { priority: PRIORITY.accrual });

      ctx.bus.on(CoreEvents.monthEnd, () => {
        const due = ctx.journal.balance(ACC.accruedRetailInterest);
        ctx.post('Сплата відсотків за кредитами населенню', debit(ACC.nostroNbu, due), credit(ACC.accruedRetailInterest, due));
      }, { priority: PRIORITY.accrual });

      ctx.contributeToRatios(() => ({
        nonPerformingLoans: retailNpl(ctx),
        requiredAllowance: sum(state.cohorts.map((c) => cohortAllowance(c, ctx.macro.stress))),
      }));
    },
  };
}

function inherit(ctx: SimContext, state: LendingState, from: NonNullable<LendingConfig['inherited']>): void {
  const principal = mln(from.performing + from.npl);
  ctx.post('Прийнято кредитний портфель банку', debit(ACC.loansRetailCash, principal), credit(ACC.nostroNbu, principal));
  const slices = 12;
  for (let i = 0; i < slices; i += 1) {
    state.cohorts.push({
      product: 'cash',
      rate: from.rate,
      pd: from.pd,
      left: Math.round(((i + 1) * TERM.cash) / slices),
      age: 30,
      stage1: scale(mln(from.performing), 1 / slices),
      stage2: zero(),
      // Проблемні борги дозріють до списання теж поступово.
      stage3: scale(mln(from.npl), 1 / slices),
      weeksInDefault: i * 3,
    });
  }
  // Ділення на когорти могло загубити копійки — віддаємо їх останній.
  const fresh = state.cohorts.slice(-slices);
  const last = fresh[slices - 1] as LoanCohort;
  last.stage1 = add(last.stage1, subtract(principal, sum(fresh.map(outstanding))));
}

function byProduct(cohorts: readonly LoanCohort[], pick: (c: LoanCohort) => Money): ReturnType<typeof credit>[] {
  return (['cash', 'card'] as const).map((product) =>
    credit(ACCOUNT[product], sum(cohorts.filter((c) => c.product === product).map(pick))),
  );
}

function repay(ctx: SimContext, state: LendingState): void {
  const paid = new Map<LoanCohort, Money>();
  for (const cohort of state.cohorts) {
    const amount = scale(cohort.stage1, 1 / Math.max(1, cohort.left));
    paid.set(cohort, amount);
    cohort.stage1 = subtract(cohort.stage1, amount);
    cohort.left = Math.max(1, cohort.left - 1);
    cohort.age += 1;
  }
  const total = sum([...paid.values()]);
  ctx.post('Погашення кредитів населенням', debit(ACC.nostroNbu, total), ...byProduct(state.cohorts, (c) => paid.get(c) ?? zero()));
}

/** Частина когорти, від якої залежить, хто перестане платити. */
export type Migrating = Pick<LoanCohort, 'pd' | 'age' | 'stage1' | 'stage2' | 'stage3' | 'weeksInDefault'>;

/** Тиждень міграції між стадіями. Однакова для кредитів готівкою і під заставу. */
export function migrate(ctx: SimContext, cohorts: readonly Migrating[]): void {
  const pressure = stressMultiplier(ctx.macro.stress) * ctx.rng.lognormalFactor(0.12);
  for (const cohort of cohorts) {
    // Дефолти кеш-кредитів достигають: перші тижні платять майже всі.
    const seasoning = Math.min(1.15, 0.2 + cohort.age / 14);
    const weekly = (cohort.pd / WEEKS_IN_YEAR / DEFAULT_GIVEN_DELINQUENT) * pressure * seasoning;
    const late = scale(cohort.stage1, Math.min(0.2, weekly));
    const cured = scale(cohort.stage2, CURE * (1 - ctx.macro.stress * 0.3));
    const fallen = scale(cohort.stage2, FALL);
    cohort.stage1 = add(subtract(cohort.stage1, late), cured);
    cohort.stage2 = subtract(add(cohort.stage2, late), add(cured, fallen));
    cohort.stage3 = add(cohort.stage3, fallen);
    if (cohort.stage3.minor > 0) cohort.weeksInDefault += 1;
  }
}

function collectAndWriteOff(ctx: SimContext, state: LendingState): void {
  const recovered = new Map<LoanCohort, Money>();
  for (const cohort of state.cohorts) {
    const amount = scale(cohort.stage3, COLLECTION);
    recovered.set(cohort, amount);
    cohort.stage3 = subtract(cohort.stage3, amount);
    if (cohort.weeksInDefault < WRITE_OFF_WEEKS) continue;
    writeOff(ctx, 'Списання безнадійних кредитів', ACCOUNT[cohort.product], cohort.stage3);
    cohort.stage3 = zero();
    cohort.weeksInDefault = 0;
  }
  const total = sum([...recovered.values()]);
  ctx.post('Стягнення проблемних боргів', debit(ACC.nostroNbu, total), ...byProduct(state.cohorts, (c) => recovered.get(c) ?? zero()));
}

function originate(ctx: SimContext, state: LendingState): void {
  const volume = expectedIssuance(ctx, state.cutoff, state.markup) * ctx.rng.lognormalFactor(0.15);
  state.lastIssued = mln(volume);
  const pd = newLoanPd(ctx, state.cutoff, state.markup);
  const rate = cashLoanRate(ctx, state.markup);
  const processing = scale(state.lastIssued, ORIGINATION_COST);
  ctx.post('Залучення й перевірка позичальників', debit(ACC.marketingCost, processing), credit(ACC.nostroNbu, processing));
  for (const product of ['cash', 'card'] as const) {
    const amount = money(volume * 1e6 * (product === 'card' ? CARD_SHARE : 1 - CARD_SHARE));
    if (amount.minor <= 0) continue;
    const cash = min(scale(amount, 0.3), ctx.journal.balance(ACC.cashVault));
    ctx.post(
      product === 'cash' ? 'Видача кредитів готівкою' : 'Використання лімітів за кредитними картками',
      debit(ACCOUNT[product], amount),
      credit(ACC.cashVault, cash),
      credit(ACC.nostroNbu, subtract(amount, cash)),
    );
    state.cohorts.push({
      product,
      rate: product === 'card' ? rate + CARD_PREMIUM : rate,
      pd: Math.min(0.7, product === 'card' ? pd * 1.2 : pd),
      left: TERM[product],
      age: 0,
      stage1: amount,
      stage2: zero(),
      stage3: zero(),
      weeksInDefault: 0,
    });
  }
}

/** Продаж NPL: мало грошей, зате баланс чистий сьогодні, а не через рік. */
function sellNpl(ctx: SimContext, state: LendingState): void {
  const debt = retailNpl(ctx);
  const price = scale(debt, nplPrice(ctx));
  for (const product of ['cash', 'card'] as const) {
    const amount = sum(state.cohorts.filter((c) => c.product === product).map((c) => c.stage3));
    const paid = scale(amount, nplPrice(ctx));
    ctx.post('Оплата за проданий проблемний портфель', debit(ACC.nostroNbu, paid), credit(ACCOUNT[product], paid));
    writeOff(ctx, 'Списання проданого проблемного портфеля', ACCOUNT[product], subtract(amount, paid));
  }
  for (const cohort of state.cohorts) {
    cohort.stage3 = zero();
    cohort.weeksInDefault = 0;
  }
  ctx.log(`Продано проблемних кредитів на ${describeMoney(debt)} за ${describeMoney(price)}`, 'success');
}
