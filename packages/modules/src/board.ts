/**
 * Наглядова рада й акціонери.
 *
 * Банк може бути надійним і все одно лишитися без голови правління. Рада має
 * довіру — від 0 до 100 — і щокварталу звіряє її з показниками. Нуль означає
 * звільнення.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  WEEKS_IN_YEAR,
  credit,
  debit,
  describeMoney,
  describePercent,
  max,
  mln,
  numberParam,
  ratio,
  scale,
  zero,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { BankEvents, clamp, raiseCash, type ConfidenceEvent } from './shared.ts';

export type KpiId = 'roe' | 'cir' | 'h2' | 'npl' | 'growth' | 'lcr';

export interface Kpi {
  readonly id: KpiId;
  /** Для ROE, Н2, LCR і приросту — не менше; для CIR і NPL — не більше. */
  readonly target: number;
  /** З якого кварталу рада питає за цей показник. */
  readonly fromQuarter?: number;
  /** Останній квартал, коли діє ця планка: далі рада ставить іншу. */
  readonly untilQuarter?: number;
}

export const kpiActive = (kpi: Kpi, quarter: number): boolean =>
  quarter >= (kpi.fromQuarter ?? 1) && quarter <= (kpi.untilQuarter ?? Infinity);

export const KPI_TITLES: Readonly<Record<KpiId, string>> = {
  roe: 'Рентабельність капіталу (ROE)',
  cir: 'Витрати до доходів (CIR)',
  h2: 'Достатність капіталу (Н2)',
  npl: 'Частка проблемних кредитів',
  growth: 'Приріст активів за рік',
  lcr: 'Запас ліквідності (LCR)',
};

const UPPER: ReadonlySet<KpiId> = new Set(['cir', 'npl']);
export const isUpperBound = (id: KpiId): boolean => UPPER.has(id);

export interface QuarterReview {
  readonly week: number;
  readonly results: readonly { readonly id: KpiId; readonly value: number; readonly target: number; readonly met: boolean }[];
  readonly change: number;
}

export interface BoardState {
  kpis: Kpi[];
  confidence: number;
  readonly reviews: QuarterReview[];
  readonly assetHistory: Money[];
  /** Коли востаннє просили капітал. */
  lastInjection: number;
  totalInjected: Money;
  totalDividends: Money;
  /** Капітал, з яким ви прийняли банк. */
  readonly openingEquity: Money;
}

export interface BoardConfig {
  readonly kpis: readonly Kpi[];
  readonly confidence?: number;
  /** Скільки рада готова внести за один раз, частка статутного капіталу. */
  readonly pocket?: number;
}

const SLICE = 'board';
export const boardState = (view: Pick<SimView, 'state'>): BoardState => view.state.slice<BoardState>(SLICE);

/** Фактичне значення показника: ROE і CIR — за останні пів року. */
export function kpiValue(view: SimView, id: KpiId): number {
  const income = view.incomeOver(WEEKS_IN_YEAR / 2);
  const ratios = view.ratios();
  switch (id) {
    case 'roe':
      return income.weeks === 0 ? 0 : ratio(income.netProfit, max(mln(1), view.equity())) * (WEEKS_IN_YEAR / income.weeks);
    case 'cir':
      return income.costIncomeRatio;
    case 'h2':
      return ratios.h2;
    case 'npl':
      return ratios.nplRatio;
    case 'lcr':
      return ratios.lcr;
    case 'growth': {
      const history = boardState(view).assetHistory;
      const past = history[Math.max(0, history.length - 4)];
      return past && past.minor > 0 ? totalAssets(view).minor / past.minor - 1 : 0;
    }
  }
}

function totalAssets(view: SimView): Money {
  const { journal, macro } = view;
  const rates = new Map([['UAH', 1], ['USD', macro.fx.USD], ['EUR', macro.fx.EUR]] as const);
  const at = (code: string): number => journal.balanceIn(code, 'UAH', rates).minor;
  const claims = [ACC.currentAccountsRetail, ACC.termDepositsRetail, ACC.currentAccountsCorporate, ACC.interbankTaken, ACC.nbuRefinancing];
  return { minor: view.equity().minor + claims.reduce((sum, code) => sum + at(code), 0), currency: 'UAH' };
}

export const kpiMet = (kpi: Kpi, value: number): boolean => (UPPER.has(kpi.id) ? value <= kpi.target : value >= kpi.target);

/** Скільки капіталу акціонери готові внести зараз, або чому ні. */
export function injectionLimit(view: SimView, config: Pick<BoardConfig, 'pocket'> = {}): { readonly limit: Money; readonly refusal: string | null } {
  const board = boardState(view);
  const limit = scale(view.journal.balance(ACC.shareCapital), config.pocket ?? 0.4);
  if (view.week - board.lastInjection < WEEKS_IN_YEAR) return { limit: zero(), refusal: 'Акціонери вже вносили гроші цього року' };
  if (board.confidence < 30) return { limit: zero(), refusal: 'Рада вам не довіряє і грошей не дасть' };
  return { limit, refusal: null };
}

export function createBoard(config: BoardConfig): SimModule {
  return {
    id: SLICE,
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<BoardState>(SLICE, {
        kpis: [...config.kpis],
        confidence: config.confidence ?? 60,
        reviews: [],
        assetHistory: [],
        lastInjection: -WEEKS_IN_YEAR,
        totalInjected: zero(),
        totalDividends: zero(),
        openingEquity: ctx.equity(),
      });

      const adjust = (delta: number): void => {
        state.confidence = clamp(state.confidence + delta, 0, 100);
        if (state.confidence > 0) return;
        ctx.gameOver({ kind: 'defeat', reason: 'shareholders', message: 'Наглядова рада втратила до вас довіру і достроково припинила контракт.' });
      };
      ctx.bus.on<ConfidenceEvent>(BankEvents.confidence, ({ delta }) => adjust(delta));

      ctx.registerCommand({
        type: 'board.capital',
        area: 'board',
        check: (params) => {
          const { limit, refusal } = injectionLimit(ctx, config);
          if (refusal) return refusal;
          const wanted = numberParam(params, 'mln', 0, 1e6);
          if (wanted <= 0) return 'Вкажіть суму';
          return mln(wanted).minor > limit.minor ? `Акціонери готові внести щонайбільше ${describeMoney(limit)}` : null;
        },
        run: (params) => {
          const amount = mln(numberParam(params, 'mln', 0, 1e6));
          ctx.post('Додатковий внесок акціонерів', debit(ACC.nostroNbu, amount), credit(ACC.shareCapital, amount));
          state.lastInjection = ctx.week;
          state.totalInjected = { ...amount, minor: state.totalInjected.minor + amount.minor };
          ctx.log(`Акціонери внесли ${describeMoney(amount)}. Рада чекає віддачі`, 'warning');
          adjust(-14);
        },
      });

      ctx.bus.on(CoreEvents.quarterEnd, () => {
        const quarter = state.reviews.length + 1;
        const results = state.kpis
          .filter((kpi) => kpiActive(kpi, quarter))
          .map((kpi) => {
            const value = kpiValue(ctx, kpi.id);
            return { id: kpi.id, value, target: kpi.target, met: kpiMet(kpi, value) };
          });
        state.assetHistory.push(totalAssets(ctx));
        const missed = results.filter((r) => !r.met);
        const share = results.length === 0 ? 1 : 1 - missed.length / results.length;
        // Усе провалено: −24. Усе виконано: до +10, але задоволену раду здивувати важче.
        const mood = -24 + 34 * share;
        const change = results.length === 0 ? 0 : Math.round(mood > 0 ? mood * (1.2 - state.confidence / 100) : mood);
        state.reviews.push({ week: ctx.week, results, change });
        if (results.length === 0) ctx.log('Рада дає час на розбудову: цього кварталу план не питали', 'info');
        else if (missed.length === 0) ctx.log('Квартал: план ради виконано повністю', 'success');
        else ctx.log(`Квартал: рада незадоволена — ${missed.map((r) => KPI_TITLES[r.id]).join(', ')}`, 'warning');
        adjust(change);
      }, { priority: PRIORITY.reporting });

      ctx.bus.on(CoreEvents.yearEnd, () => {
        raiseTargets(ctx, state);
        proposeDividends(ctx, state, adjust);
      }, { priority: PRIORITY.reporting });
    },
  };
}

/**
 * Апетит приходить під час їди: торішній успіх стає цьогорічним планом. Стелі
 * є — рада вимоглива, а не божевільна.
 */
const CEILING: Partial<Record<KpiId, number>> = { roe: 0.3, growth: 0.25 };

function raiseTargets(ctx: SimContext, state: BoardState): void {
  const raised: string[] = [];
  state.kpis = state.kpis.map((kpi) => {
    const ceiling = CEILING[kpi.id];
    if (ceiling === undefined || !kpiActive(kpi, state.reviews.length + 1)) return kpi;
    const target = Math.floor(clamp(kpiValue(ctx, kpi.id) * 0.8, kpi.target, Math.max(kpi.target, Math.min(ceiling, kpi.target + 0.08))) * 100) / 100;
    if (target <= kpi.target) return kpi;
    raised.push(`${KPI_TITLES[kpi.id]} — від ${Math.round(target * 100)}%`);
    return { ...kpi, target };
  });
  if (raised.length > 0) ctx.log(`Рада підняла планку на рік: ${raised.join('; ')}`, 'warning');
}

function proposeDividends(ctx: SimContext, state: BoardState, adjust: (delta: number) => void): void {
  // У перший рік війни НБУ заборонив банкам виплачувати дивіденди.
  if (ctx.macro.forbearance) return;
  const profit = ctx.incomeToDate().netProfit;
  if (profit.minor <= mln(5).minor) return;
  const half = scale(profit, 0.5);
  // Дивіденди зменшують капітал: рахуємо, що станеться з Н2.
  const ratios = ctx.ratios();
  const after = (paid: Money): number =>
    ratios.riskWeightedAssets.minor === 0 ? 9 : (ratios.regulatoryCapital.minor - paid.minor) / ratios.riskWeightedAssets.minor;
  const show = (paid: Money): string => (after(paid) > 5 ? 'Н2 із великим запасом' : `Н2 стане ${describePercent(after(paid))}`);
  const pay = (amount: Money): void => {
    raiseCash(ctx, amount);
    ctx.post('Виплата дивідендів', debit(ACC.retainedEarnings, amount), credit(ACC.nostroNbu, amount));
    state.totalDividends = { ...amount, minor: state.totalDividends.minor + amount.minor };
  };
  ctx.openCase(
    {
      kind: 'dividends',
      area: 'board',
      from: 'Загальні збори акціонерів',
      title: `Рік закрито з прибутком ${describeMoney(profit)}. Що з дивідендами?`,
      body: 'Виплатити — порадувати власників, але віддати капітал, на якому росте кредитний портфель.',
      facts: [['Н2 зараз', ratios.h2 > 5 ? 'із великим запасом' : describePercent(ratios.h2)]],
      options: [
        { id: 'half', label: `Виплатити половину, ${describeMoney(half)}`, hint: `Довіра ради +12. ${show(half)}.` },
        { id: 'quarter', label: `Виплатити чверть, ${describeMoney(scale(profit, 0.25))}`, hint: `Довіра ради +4. ${show(scale(profit, 0.25))}.` },
        { id: 'keep', label: 'Залишити все в банку', hint: 'Довіра ради −5. Капітал працює на зростання.' },
      ],
      deadline: 3,
      fallback: 'keep',
      advice:
        after(half) > 0.17
          ? { option: 'half', text: 'Запас капіталу дозволяє.' }
          : after(scale(profit, 0.25)) > 0.14
            ? { option: 'quarter', text: 'Компроміс: і раді приємно, і Н2 живий.' }
            : { option: 'keep', text: 'Капітал зараз дорожчий за чужу усмішку.' },
    },
    (option) => {
      if (option === 'keep') return adjust(-5);
      pay(option === 'half' ? half : scale(profit, 0.25));
      adjust(option === 'half' ? 12 : 4);
    },
  );
}

/** Створена вартість: приріст капіталу й дивіденди мінус нові внески акціонерів. */
export function valueCreated(view: SimView): Money {
  const board = boardState(view);
  return { currency: 'UAH', minor: view.equity().minor - board.openingEquity.minor + board.totalDividends.minor - board.totalInjected.minor };
}
