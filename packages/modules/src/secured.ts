/**
 * Кредити під заставу: авто й житло.
 *
 * Повна протилежність кредиту готівкою. Втрат мало, капіталу треба небагато,
 * зате відсоток невеликий і застигає на роки, а вклади, якими ви все це
 * оплачуєте, дорожчають за пів року. Банк, що роздав іпотеку під 12%, а
 * вкладникам платить 17%, помирає повільно й не від дефолтів.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  WEEKS_IN_YEAR,
  add,
  credit,
  debit,
  describeMoney,
  describePercent,
  mln,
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
import { marketShare } from './demand.ts';
import { migrate, stressMultiplier } from './lending.ts';
import { REGIONS } from './network.ts';
import { hasProject } from './projects.ts';
import { BankEvents, atPrices, clamp, payCost, spendable, writeOff, type BranchesLostEvent, type ClientsGainedEvent } from './shared.ts';

export type SecuredProduct = 'car' | 'home';

export interface SecuredDefinition {
  readonly id: SecuredProduct;
  readonly title: string;
  readonly account: string;
  /** Тижнів до повного погашення. */
  readonly term: number;
  /** Скільки ринок бере понад ставку за вкладами. */
  readonly spread: number;
  /** Дефолтів на рік за звичайного внеску, у спокійній економіці. */
  readonly pd: number;
  /** Звичайний перший внесок. */
  readonly down: number;
  /** Тижневий попит по країні, млн грн у цінах 2021 року. */
  readonly demand: number;
  /** Ставка, з якої покупку починають відкладати, і як швидко. */
  readonly bearable: number;
  readonly patience: number;
  /** Скільки виручимо за заставу на торгах. */
  readonly auction: number;
  /** Наскільки застава дешевшає у найгіршу кризу. */
  readonly slump: number;
  /** Щорічний знос застави. */
  readonly wear: number;
  /** Комісія страховика й партнерів, частка кредиту. */
  readonly fee: number;
  readonly paperwork: number;
  /** Середній кредит у цінах 2021 року, грн. */
  readonly ticket: number;
  /** Команда й угоди з партнерами, млн грн у цінах 2021 року. */
  readonly launch: number;
  readonly team: number;
}

export const SECURED: Readonly<Record<SecuredProduct, SecuredDefinition>> = {
  car: {
    id: 'car', title: 'Автокредити', account: ACC.loansRetailCars, term: 5 * WEEKS_IN_YEAR, spread: 0.085, pd: 0.035, down: 0.25,
    demand: 2_600, bearable: 0.36, patience: 0.2, auction: 0.65, slump: 0.15, wear: 0.14, fee: 0.025, paperwork: 0.012, ticket: 450_000, launch: 2.5, team: 0.2,
  },
  home: {
    id: 'home', title: 'Іпотека', account: ACC.loansRetailHomes, term: 20 * WEEKS_IN_YEAR, spread: 0.065, pd: 0.016, down: 0.3,
    demand: 2_000, bearable: 0.3, patience: 0.18, auction: 0.72, slump: 0.3, wear: 0, fee: 0.01, paperwork: 0.008, ticket: 900_000, launch: 3, team: 0.12,
  },
};
export const SECURED_PRODUCTS = ['car', 'home'] as const;

export interface SecuredCohort {
  readonly product: SecuredProduct;
  /** Пільгова: клієнт платить частину, решту щомісяця доплачує держава. */
  readonly program: boolean;
  /** Ставка в договорі. Змінити її можна лише на користь клієнта. */
  rate: number;
  readonly pd: number;
  readonly down: number;
  /** Рівень цін, коли купували заставу. */
  readonly bought: number;
  /** Частка застав, яких уже немає. */
  damage: number;
  left: number;
  age: number;
  stage1: Money;
  stage2: Money;
  stage3: Money;
  weeksInDefault: number;
}

export interface SecuredOffer {
  /** Чи видаємо зараз. */
  open: boolean;
  /** Чи вже найняли команду. */
  launched: boolean;
  /** Перший внесок, частка ціни. */
  down: number;
  /** Надбавка до ринкової ставки. */
  markup: number;
  issued: Money;
}

export interface SecuredState {
  cohorts: SecuredCohort[];
  readonly offers: Readonly<Record<SecuredProduct, SecuredOffer>>;
  /** Чи видаємо житлові кредити за державною програмою. */
  program: boolean;
  programAnnounced: boolean;
  lastPlea: number;
}

const SLICE = 'secured';
/** Через стільки тижнів неплатежів заставу продають. */
const FORECLOSURE_WEEKS = 26;
/** Плата держави понад ставку за вкладами: рухається разом із нею. */
const PROGRAM_SPREAD = 0.045;
/** На скільки пільгова ставка розширює попит. */
const PROGRAM_PULL = 1.3;
/** Різниця ставок, після якої люди йдуть перекредитовуватись. */
const PLEA_GAP = 0.03;

export const securedState = (view: Pick<SimView, 'state'>): SecuredState => view.state.slice<SecuredState>(SLICE);

const outstanding = (c: SecuredCohort): Money => sum([c.stage1, c.stage2, c.stage3]);
const only = (view: Pick<SimView, 'state'>, product?: SecuredProduct): readonly SecuredCohort[] =>
  securedState(view).cohorts.filter((c) => !product || c.product === product);
export const securedPortfolio = (view: Pick<SimView, 'state'>, product?: SecuredProduct): Money => sum(only(view, product).map(outstanding));
export const securedNpl = (view: Pick<SimView, 'state'>, product?: SecuredProduct): Money => sum(only(view, product).map((c) => c.stage3));

// --- Ціна --------------------------------------------------------------------------

export const securedMarketRate = (view: Pick<SimView, 'macro'>, product: SecuredProduct): number =>
  view.macro.depositRate + SECURED[product].spread + view.macro.stress * 0.03;
export const securedRate = (view: Pick<SimView, 'macro'>, product: SecuredProduct, markup: number): number =>
  Math.max(0.03, securedMarketRate(view, product) + markup);

/** Програма: «Доступна іпотека» з березня 2021-го, «єОселя» з жовтня 2022-го. */
export function housingProgram(view: Pick<SimView, 'date'>): { readonly title: string; readonly clientRate: number; readonly minDown: number } | null {
  const month = view.date.year * 12 + view.date.month;
  if (month >= 2022 * 12 + 10) return { title: 'єОселя', clientRate: 0.03, minDown: 0.2 };
  if (month >= 2021 * 12 + 3 && month < 2022 * 12 + 2) return { title: 'Доступна іпотека', clientRate: 0.07, minDown: 0.15 };
  return null;
}

/** Скільки банк отримує за програмою: клієнт і держава разом. */
export const programRate = (view: Pick<SimView, 'macro'>): number => view.macro.depositRate + PROGRAM_SPREAD;
const earning = (view: Pick<SimView, 'macro'>, c: SecuredCohort): number => (c.program ? programRate(view) : c.rate);

/** Середня ставка портфеля; `null` — кредитів немає. */
export function securedYield(view: Pick<SimView, 'state' | 'macro'>, product?: SecuredProduct): number | null {
  const cohorts = only(view, product);
  const total = cohorts.reduce((a, c) => a + c.stage1.minor, 0);
  return total > 0 ? cohorts.reduce((a, c) => a + c.stage1.minor * earning(view, c), 0) / total : null;
}

// --- Ризик ---------------------------------------------------------------------------

const priceLevel = (view: Pick<SimView, 'macro'>, d: SecuredDefinition): number => view.macro.marketSize * (1 - view.macro.stress * d.slump);

export function securedPd(view: Pick<SimView, 'state'>, product: SecuredProduct, down: number, markup: number): number {
  const d = SECURED[product];
  // Хто назбирав на внесок, той уміє рахувати гроші.
  const thrift = Math.exp((d.down - down) * 8);
  return clamp(d.pd * thrift * (1 + Math.max(0, markup) * 6) * (hasProject(view, 'bureau') ? 0.78 : 1), 0.003, 0.4);
}

/** Борг до нинішньої ціни застави. */
export function loanToValue(view: Pick<SimView, 'macro'>, c: SecuredCohort): number {
  const d = SECURED[c.product];
  const price = (priceLevel(view, d) / c.bought) * Math.pow(1 - d.wear, c.age / WEEKS_IN_YEAR) * (1 - c.damage);
  return ((1 - c.down) * (c.left / d.term)) / Math.max(0.01, price);
}

/** Яку частину боргу не покриє продаж застави. */
const shortfall = (ltv: number, d: SecuredDefinition): number => clamp(1 - d.auction / Math.max(0.05, ltv), 0.05, 1);
export const securedLgd = (view: Pick<SimView, 'macro'>, c: SecuredCohort): number => shortfall(loanToValue(view, c), SECURED[c.product]);

/** Втрата на новому кредиті, якщо криза застане його в перший рік. */
export function crisisLoss(product: SecuredProduct, down: number): number {
  const d = SECURED[product];
  return shortfall((1 - down) / ((1 - d.slump * 0.8) * (1 - d.wear / 2)), d);
}

/** Борг до ціни застав у середньому по портфелю. */
export function averageLtv(view: Pick<SimView, 'state' | 'macro'>, product: SecuredProduct): number | null {
  const cohorts = only(view, product);
  const total = cohorts.reduce((a, c) => a + outstanding(c).minor, 0);
  return total > 0 ? cohorts.reduce((a, c) => a + outstanding(c).minor * loanToValue(view, c), 0) / total : null;
}

function requiredAllowance(view: Pick<SimView, 'macro'>, c: SecuredCohort): Money {
  const lgd = securedLgd(view, c);
  const pd = Math.min(1, c.pd * stressMultiplier(view.macro.stress));
  return sum([scale(c.stage1, pd * lgd * 0.9), scale(c.stage2, lgd * 0.5), scale(c.stage3, lgd)]);
}

/** Резерв, якого потребують усі кредити під заставу. */
export const securedAllowance = (view: Pick<SimView, 'state' | 'macro'>): Money =>
  sum(securedState(view).cohorts.map((c) => requiredAllowance(view, c)));

// --- Попит ---------------------------------------------------------------------------

/** Частка охочих, у яких набереться такий внесок. */
export const affordShare = (down: number): number => 0.76 * Math.exp(-2.3 * down);

/** Очікувана видача за тиждень, млн грн: своя і за програмою. */
export function expectedSecured(view: SimView, product: SecuredProduct, down: number, markup: number): { readonly own: number; readonly program: number } {
  const { macro } = view;
  const d = SECURED[product];
  const rate = securedRate(view, product, markup);
  const country = d.demand * macro.marketSize * (1 - macro.stress * 0.9) * affordShare(down);
  const desire = (r: number): number => clamp((d.bearable - r) / d.patience, 0.05, 1.3);
  const own = country * desire(rate) * marketShare(view, 'loans', securedMarketRate(view, product) / rate, 3);
  const program = product === 'home' && securedState(view).program ? housingProgram(view) : null;
  if (!program || down < program.minDown) return { own, program: 0 };
  // Хто може отримати пільгову ставку, той не питає про звичайну.
  return { own: own * 0.4, program: country * PROGRAM_PULL * marketShare(view, 'loans', 1, 3) };
}

/** Скільки лишається з кредиту на рік після вкладників, втрат і паперів. */
export function securedMargin(view: SimView, product: SecuredProduct, down: number, markup: number): number {
  const d = SECURED[product];
  const pd = securedPd(view, product, down, markup) * stressMultiplier(view.macro.stress);
  const lgd = shortfall((1 - down) / (1 - d.wear / 2), d);
  return securedRate(view, product, markup) - view.macro.depositRate - pd * (lgd + 0.05) + (d.fee - d.paperwork) / (d.term / WEEKS_IN_YEAR / 2);
}

// --- Продаж портфеля -------------------------------------------------------------------

/** Скільки дадуть за гривню боргу: старий дешевий кредит коштує менше за нові. */
export function bookPrice(view: Pick<SimView, 'macro'>, c: SecuredCohort): number {
  const life = c.left / WEEKS_IN_YEAR / 2;
  const duration = life / (1 + life * 0.08);
  return clamp(0.99 - Math.max(0, securedMarketRate(view, c.product) - earning(view, c)) * duration * (c.program ? 0.3 : 1), 0.4, 0.99);
}

export function saleOffer(view: Pick<SimView, 'state' | 'macro'>, product: SecuredProduct): { readonly debt: Money; readonly price: Money } {
  const cohorts = only(view, product);
  return { debt: sum(cohorts.map((c) => c.stage1)), price: sum(cohorts.map((c) => scale(c.stage1, bookPrice(view, c)))) };
}

export const launchCost = (view: Pick<SimView, 'macro'>, product: SecuredProduct): Money => atPrices(view, mln(SECURED[product].launch));

// --- Модуль ----------------------------------------------------------------------------

export function createSecured(): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network', 'deposits', 'lending'],
    setup(ctx: SimContext) {
      const offer = (product: SecuredProduct): SecuredOffer => ({ open: false, launched: false, down: SECURED[product].down, markup: 0, issued: zero() });
      const state = ctx.state.registerSlice<SecuredState>(SLICE, {
        cohorts: [],
        offers: { car: offer('car'), home: offer('home') },
        program: false,
        programAnnounced: false,
        lastPlea: -WEEKS_IN_YEAR,
      });
      const product = (params: Parameters<typeof textParam>[0]): SecuredProduct | null => {
        const id = textParam(params, 'product');
        return id === 'car' || id === 'home' ? id : null;
      };

      ctx.registerCommand({
        type: 'secured.open',
        area: 'retail',
        check: (params) => {
          const id = product(params);
          if (!id) return 'Такого кредиту немає';
          if (params['on'] !== true || state.offers[id].launched) return null;
          const cost = launchCost(ctx, id);
          return spendable(ctx).minor < cost.minor ? `Бракує вільних коштів: потрібно ${describeMoney(cost)}` : null;
        },
        run: (params) => {
          const id = product(params);
          if (id) setOpen(ctx, state, id, params['on'] === true);
        },
      });
      ctx.registerCommand({
        type: 'secured.down',
        area: 'retail',
        check: (params) => (product(params) ? null : 'Такого кредиту немає'),
        run: (params) => {
          const id = product(params);
          if (id) state.offers[id].down = numberParam(params, 'value', 0.05, 0.7);
        },
      });
      ctx.registerCommand({
        type: 'secured.markup',
        area: 'retail',
        check: (params) => (product(params) ? null : 'Такого кредиту немає'),
        run: (params) => {
          const id = product(params);
          if (id) state.offers[id].markup = numberParam(params, 'value', -0.06, 0.1);
        },
      });
      ctx.registerCommand({
        type: 'secured.program',
        area: 'retail',
        check: (params) => {
          if (params['on'] !== true) return null;
          if (!housingProgram(ctx)) return 'Державної програми зараз немає';
          return state.offers.home.launched ? null : 'Спершу почніть видавати іпотеку';
        },
        run: (params) => void (state.program = params['on'] === true),
      });
      ctx.registerCommand({
        type: 'secured.sell',
        area: 'retail',
        check: (params) => {
          const id = product(params);
          if (!id) return 'Такого кредиту немає';
          if (saleOffer(ctx, id).debt.minor < mln(3).minor) return 'Кредитів замало, щоб хтось їх купив';
          return ctx.macro.stress > 0.65 ? 'У таку грозу чужих кредитів ніхто не купує' : null;
        },
        run: (params) => {
          const id = product(params);
          if (id) sell(ctx, state, id);
        },
      });

      // Чого не вберегла застава, того вже не продати.
      ctx.bus.on<BranchesLostEvent>(BankEvents.branchesLost, ({ region, share }) => {
        const country = REGIONS.reduce((total, r) => total + r.weight, 0);
        const affected = share * ((REGIONS.find((r) => r.id === region)?.weight ?? 0) / country) * 0.5;
        for (const c of state.cohorts) {
          const lost = scale(c.stage1, affected);
          c.stage1 = subtract(c.stage1, lost);
          c.stage3 = add(c.stage3, lost);
          c.damage = 1 - (1 - c.damage) * (1 - affected);
        }
      });

      ctx.bus.on(CoreEvents.weekBegin, () => {
        announceProgram(ctx, state);
        plead(ctx, state);
      }, { priority: PRIORITY.market + 30 });

      ctx.bus.on(CoreEvents.weekMain, () => {
        repay(ctx, state);
        migrate(ctx, state.cohorts);
        foreclose(ctx, state);
        for (const id of SECURED_PRODUCTS) originate(ctx, state, id);
        state.cohorts = state.cohorts.filter((c) => outstanding(c).minor > 0);
      });

      // Нараховане сплачують разом з іншими кредитами населенню, у кінці місяця.
      ctx.bus.on(CoreEvents.weekAccrual, () => {
        const interest = (program: boolean): Money => sum(state.cohorts.filter((c) => c.program === program).map((c) => weeklyInterest(c.stage1, earning(ctx, c))));
        for (const [narrative, amount] of [
          ['Нарахування відсотків за автокредитами й іпотекою', interest(false)],
          ['Відсотки за пільговою іпотекою: клієнт і держава', interest(true)],
        ] as const) {
          ctx.post(narrative, debit(ACC.accruedRetailInterest, amount), credit(ACC.interestIncomeRetail, amount));
        }
      }, { priority: PRIORITY.accrual - 1 });

      ctx.bus.on(CoreEvents.monthEnd, () => {
        for (const id of SECURED_PRODUCTS) {
          if (state.offers[id].launched) payCost(ctx, `Команда: ${SECURED[id].title.toLowerCase()}`, ACC.staffCost, atPrices(ctx, mln(SECURED[id].team)));
        }
      }, { priority: PRIORITY.accrual - 1 });

      ctx.contributeToRatios(() => ({
        nonPerformingLoans: securedNpl(ctx),
        requiredAllowance: securedAllowance(ctx),
      }));
    },
  };
}

function setOpen(ctx: SimContext, state: SecuredState, id: SecuredProduct, on: boolean): void {
  const offer = state.offers[id];
  offer.open = on;
  if (!on) offer.issued = zero();
  if (!on || offer.launched) return;
  offer.launched = true;
  payCost(ctx, `Запуск: ${SECURED[id].title.toLowerCase()}`, ACC.marketingCost, launchCost(ctx, id));
  ctx.log(id === 'car' ? 'Відтепер ваш банк дає гроші на авто' : 'Відтепер ваш банк дає гроші на житло', 'success');
}

/** Гроші, що повертаються за графіком і раніше графіка. */
function repay(ctx: SimContext, state: SecuredState): void {
  for (const id of SECURED_PRODUCTS) {
    const market = securedMarketRate(ctx, id);
    let total = zero();
    for (const c of state.cohorts) {
      if (c.product !== id) continue;
      const planned = scale(c.stage1, 1 / Math.max(1, c.left));
      // Дешевший кредит у сусіда — привід погасити ваш.
      const early = c.program ? 0.0008 : 0.0012 + clamp(c.rate - market - 0.02, 0, 0.12) * 0.12;
      const amount = add(planned, scale(subtract(c.stage1, planned), early));
      c.stage1 = subtract(c.stage1, amount);
      c.left = Math.max(1, c.left - 1);
      c.age += 1;
      total = add(total, amount);
    }
    ctx.post(id === 'car' ? 'Погашення автокредитів' : 'Погашення іпотеки', debit(ACC.nostroNbu, total), credit(SECURED[id].account, total));
  }
}

/** Продаж застави: частина боргу повертається, решту бере на себе резерв. */
function foreclose(ctx: SimContext, state: SecuredState): void {
  // Під час воєнного стану стягувати заставу заборонено.
  if (ctx.macro.forbearance) return;
  for (const c of state.cohorts) {
    if (c.weeksInDefault < FORECLOSURE_WEEKS) continue;
    const { account } = SECURED[c.product];
    const returned = scale(c.stage3, 1 - securedLgd(ctx, c));
    ctx.post('Продаж застави', debit(ACC.nostroNbu, returned), credit(account, returned));
    writeOff(ctx, 'Борг, якого застава не покрила', account, subtract(c.stage3, returned));
    c.stage3 = zero();
    c.weeksInDefault = 0;
  }
}

function originate(ctx: SimContext, state: SecuredState, id: SecuredProduct): void {
  const offer = state.offers[id];
  if (!offer.open) return;
  const d = SECURED[id];
  const luck = ctx.rng.lognormalFactor(0.2);
  const expected = expectedSecured(ctx, id, offer.down, offer.markup);
  offer.issued = zero();
  for (const program of [false, true]) {
    const amount = mln((program ? expected.program : expected.own) * luck);
    if (amount.minor <= 0) continue;
    offer.issued = add(offer.issued, amount);
    ctx.post(id === 'car' ? 'Видача автокредитів' : program ? 'Видача пільгової іпотеки' : 'Видача іпотеки', debit(d.account, amount), credit(ACC.nostroNbu, amount));
    state.cohorts.push({
      product: id, program,
      rate: program ? (housingProgram(ctx)?.clientRate ?? 0) : securedRate(ctx, id, offer.markup),
      // Держава перевіряє позичальника ще раз.
      pd: securedPd(ctx, id, offer.down, program ? 0 : offer.markup) * (program ? 0.7 : 1),
      down: offer.down, bought: priceLevel(ctx, d), damage: 0,
      left: d.term, age: 0, stage1: amount, stage2: zero(), stage3: zero(), weeksInDefault: 0,
    });
  }
  const papers = scale(offer.issued, d.paperwork);
  ctx.post('Оцінка застави й нотаріус', debit(ACC.marketingCost, papers), credit(ACC.nostroNbu, papers));
  const fee = scale(offer.issued, d.fee);
  ctx.post('Комісія страховика за заставу', debit(ACC.nostroNbu, fee), credit(ACC.feeIncomeRko, fee));
  const people = Math.round(toMln(offer.issued) * 1e6 / (d.ticket * ctx.macro.marketSize));
  if (people > 0) ctx.emit<ClientsGainedEvent>({ type: BankEvents.clientsGained, count: people, payroll: false });
}

function sell(ctx: SimContext, state: SecuredState, id: SecuredProduct): void {
  const { account, title } = SECURED[id];
  const { debt, price } = saleOffer(ctx, id);
  ctx.post(`Продаж портфеля: ${title.toLowerCase()}`, debit(ACC.nostroNbu, price), debit(ACC.otherLoss, subtract(debt, price)), credit(account, debt));
  for (const c of state.cohorts) if (c.product === id) c.stage1 = zero();
  ctx.log(`${title}: портфель на ${describeMoney(debt)} продано за ${describeMoney(price)}`, price.minor > debt.minor * 0.93 ? 'success' : 'warning');
}

// --- Події -------------------------------------------------------------------------------

function announceProgram(ctx: SimContext, state: SecuredState): void {
  const program = housingProgram(ctx);
  if (!program) {
    if (state.program) ctx.log('Державна програма житла зупинилась: нові кредити лише на звичайних умовах', 'warning');
    state.program = false;
    state.programAnnounced = false;
    return;
  }
  if (state.programAnnounced) return;
  state.programAnnounced = true;
  const offer = state.offers.home;
  const cost = launchCost(ctx, 'home');
  const ratios = ctx.ratios();
  const affordable = offer.launched || spendable(ctx).minor > cost.minor * 2;
  if (!affordable) return;
  ctx.openCase(
    {
      kind: 'housing-program',
      area: 'retail',
      from: 'Міністерство економіки',
      title: `«${program.title}»: житло під ${describePercent(program.clientRate, 0)}`,
      body: 'Клієнт платить пільгову ставку, решту щомісяця доплачує держава. Доплата рухається разом зі ставками за вкладами, тому довга іпотека перестає бути лотереєю. Зате й заробіток скромний.',
      facts: [
        ['Платить клієнт', describePercent(program.clientRate, 0)],
        ['Перший внесок', `від ${describePercent(program.minDown, 0)}`],
        ['Отримує банк', describePercent(programRate(ctx))],
        ['Ви платите вкладникам', describePercent(ctx.macro.depositRate)],
      ],
      options: [
        { id: 'join', label: 'Приєднатись', hint: offer.launched ? 'Охочих стане більше. Вийти можна будь-коли.' : `Почнемо видавати іпотеку: запуск коштує ${describeMoney(cost)}.` },
        { id: 'skip', label: 'Обійдемось', hint: 'Приєднатись можна й згодом, у розділі «Житло й авто».' },
      ],
      deadline: 3,
      fallback: 'skip',
      advice:
        ratios.h2 > 0.14 && ratios.lcr > 1.4 && ctx.macro.stress < 0.6
          ? { option: 'join', text: 'Ризик ставки бере на себе держава. Такого партнера нам і треба.' }
          : { option: 'skip', text: 'Спершу впораймося з тим, що маємо.' },
    },
    (option) => {
      if (option !== 'join') return;
      setOpen(ctx, state, 'home', true);
      state.program = true;
    },
  );
}

/** Ставки впали, а договір старий: позичальники приходять із проханням і з пропозицією сусіда. */
function plead(ctx: SimContext, state: SecuredState): void {
  if (ctx.week - state.lastPlea < 36 || ctx.macro.stress > 0.5) return;
  const market = securedMarketRate(ctx, 'home');
  const upset = state.cohorts.filter((c) => c.product === 'home' && !c.program && c.rate > market + PLEA_GAP);
  const debt = sum(upset.map((c) => c.stage1));
  if (debt.minor < Math.max(mln(8).minor, ctx.equity().minor * 0.04)) return;
  state.lastPlea = ctx.week;
  const average = upset.reduce((a, c) => a + c.stage1.minor * c.rate, 0) / debt.minor;
  const fair = market + 0.01;
  const yearly = scale(debt, average - fair);
  ctx.openCase(
    {
      kind: 'refinance',
      area: 'retail',
      from: 'Іпотечні клієнти, колективний лист',
      title: 'Сусідній банк дає іпотеку дешевше',
      body: 'Коли ви видавали ці кредити, гроші були дорогі. Тепер ставки впали, і люди просять переглянути договір або готують папери на переїзд до іншого банку.',
      facts: [
        ['Платять вам', describePercent(average)],
        ['Сьогодні беруть', describePercent(market)],
        ['Їхній борг', describeMoney(debt)],
      ],
      options: [
        { id: 'cut', label: `Знизити до ${describePercent(fair)}`, hint: `Мінус ${describeMoney(yearly)} доходу на рік, зате всі залишаться.` },
        { id: 'hold', label: 'Договір є договір', hint: `Приблизно третина погасить борг і піде: ${describeMoney(scale(debt, 0.35))} повернеться одразу.` },
      ],
      deadline: 2,
      fallback: 'hold',
      advice:
        fair > ctx.macro.certificateRate + 0.02
          ? { option: 'cut', text: 'Навіть дешевша іпотека приносить більше, ніж ці гроші в НБУ.' }
          : { option: 'hold', text: 'Нехай повертають: НБУ за ці гроші платить не менше.' },
    },
    (option) => {
      if (option === 'cut') {
        for (const c of upset) c.rate = Math.min(c.rate, fair);
        ctx.state.adjustReputation(0.015);
        return;
      }
      const leaving = upset.map((c) => {
        const amount = scale(c.stage1, 0.35);
        c.stage1 = subtract(c.stage1, amount);
        return amount;
      });
      const total = sum(leaving);
      ctx.post('Дострокове погашення іпотеки', debit(ACC.nostroNbu, total), credit(ACC.loansRetailHomes, total));
      ctx.state.adjustReputation(-0.01);
    },
  );
}

