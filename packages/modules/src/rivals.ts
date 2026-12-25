/**
 * Конкуренти: банки-сусіди, що ділять із вами той самий ринок.
 *
 * Кожен має характер, гроші, відділення й запас міцності. Вони змінюють ставки,
 * запускають акції, відкриваються поруч і відповідають на ваші ходи — тим
 * охочіше, чим помітніші ви для них. Слабкі в кризу падають, і їхні клієнти
 * шукають новий банк.
 *
 * На гравця це діє через тиск: у формулі частки ринку «решта банків» — не стала
 * одиниця, а сума їхніх пропозицій. На старті вона дорівнює одиниці.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  describeMoney,
  describePercent,
  mln,
  money,
  textParam,
  toMln,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { depositsState } from './deposits.ts';
import { lendingState } from './lending.ts';
import { REGIONS, branchCount, branchType, type RegionId } from './network.ts';
import {
  BankEvents,
  atPrices,
  clamp,
  payCost,
  spendable,
  type BranchesGainedEvent,
  type BankAcquiredEvent,
  type BranchesLostEvent,
  type ClientsGainedEvent,
  type ConfidenceEvent,
  type PanicShockEvent,
  type RateMatchEvent,
} from './shared.ts';

export type RivalId = 'kasa' | 'alpen' | 'forsazh' | 'pixel' | 'chumak' | 'promin';

export interface RivalDefinition {
  readonly id: RivalId;
  readonly title: string;
  /** Одне слово для вивісок і підписів. */
  readonly short: string;
  readonly kind: string;
  readonly note: string;
  /** Роки, у які банк існує. */
  readonly from?: number;
  readonly until?: number;
  /** Кошти населення, млн грн у цінах 2021 року. */
  readonly deposits: number;
  readonly clients: number;
  /** Яка частина вашого ринку дивиться на його пропозицію. */
  readonly weight: number;
  /** Звичні ціни: вклади — частка ринкової ставки, кредити — надбавка до неї. */
  readonly depositRatio: number;
  readonly loanMarkup: number;
  readonly trust: number;
  /** Запас міцності 0..1; на нулі банк закривають. */
  readonly strength: number;
  /** Скільки ризику бере: у кризу за нього платять міцністю. */
  readonly risk: number;
  /** Готовність відповідати на чужі ходи й робити власні. */
  readonly temper: number;
  readonly branches: Readonly<Partial<Record<RegionId, number>>>;
}

export const RIVALS: readonly RivalDefinition[] = [
  {
    id: 'kasa', title: 'Всеукраїнська Каса', short: 'Каса', kind: 'державний велетень',
    note: 'Пенсії, черги й відділення в кожному райцентрі. Платить мало, зате держава не дасть упасти.',
    deposits: 160_000, clients: 3_200_000, weight: 0.24, depositRatio: 0.82, loanMarkup: -0.01, trust: 0.72, strength: 0.95, risk: 0.1, temper: 0.15,
    branches: { kyiv: 7, west: 8, center: 8, south: 7, east: 8, north: 7 },
  },
  {
    id: 'alpen', title: 'Альпен Кредит', short: 'Альпен', kind: 'іноземна група',
    note: 'Обережні гроші з Європи. Дає дешеві кредити, але лише тим, хто й так заплатить.',
    deposits: 28_000, clients: 620_000, weight: 0.15, depositRatio: 0.72, loanMarkup: -0.04, trust: 0.76, strength: 0.88, risk: 0.12, temper: 0.25,
    branches: { kyiv: 5, west: 4, center: 1, south: 2, east: 1, north: 1 },
  },
  {
    id: 'promin', title: 'Промінь Капітал', short: 'Промінь', kind: 'банк одного власника', until: 2016,
    note: 'Збирає вклади щедрою ставкою і кредитує заводи свого власника.',
    deposits: 8_500, clients: 260_000, weight: 0.08, depositRatio: 1.14, loanMarkup: 0.01, trust: 0.55, strength: 0.52, risk: 0.95, temper: 0.55,
    branches: { kyiv: 3, west: 1, center: 2, south: 2, east: 5, north: 1 },
  },
  {
    id: 'forsazh', title: 'Форсаж Банк', short: 'Форсаж', kind: 'агресивний гравець',
    note: 'Живе акціями: щедрі вклади, швидкі кредити, гучна реклама. Відповідає на кожен випад.',
    deposits: 7_500, clients: 280_000, weight: 0.1, depositRatio: 1.12, loanMarkup: 0.02, trust: 0.52, strength: 0.6, risk: 0.8, temper: 1,
    branches: { kyiv: 4, west: 2, center: 3, south: 3, east: 3, north: 1 },
  },
  {
    id: 'pixel', title: 'Піксель', short: 'Піксель', kind: 'банк у телефоні', from: 2017,
    note: 'Жодного відділення, зате застосунок, який люблять. Щомісяця його знає дедалі більше людей.',
    deposits: 3_600, clients: 260_000, weight: 0.08, depositRatio: 1.02, loanMarkup: 0.01, trust: 0.62, strength: 0.7, risk: 0.45, temper: 0.7,
    branches: {},
  },
  {
    id: 'chumak', title: 'Чумацький Банк', short: 'Чумак', kind: 'місцевий банк',
    note: 'Невеликий банк степових областей. Тримається на знайомствах, грошей на розмах не має.',
    deposits: 2_300, clients: 110_000, weight: 0.05, depositRatio: 1.03, loanMarkup: 0, trust: 0.58, strength: 0.58, risk: 0.5, temper: 0.35,
    branches: { center: 3, south: 5, east: 2 },
  },
];

export interface Rival {
  readonly id: RivalId;
  /** Кошти населення, млн грн. */
  deposits: number;
  clients: number;
  depositRatio: number;
  loanMarkup: number;
  trust: number;
  strength: number;
  /** Наскільки ця партія до нього прихильна: множник збитків у кризу. */
  readonly luck: number;
  /** Охоплення відносно старту: росте в тих, хто росте. */
  reach: number;
  branches: Record<RegionId, number>;
  /** Тижнів до кінця акції. */
  promo: number;
  /** Тижнів, протягом яких пам'ятає ваш випад. */
  grudge: number;
  closedWeek: number | null;
  /** Його купили ви. */
  yours: boolean;
}

export interface RivalsState {
  readonly rivals: Rival[];
  /** Дрібні банки, яких не назвати поіменно; сюди йде частина клієнтів закритих. */
  rest: number;
  /** Тиск і густина відділень на старті: від них рахуємо зміни. */
  readonly base: { deposits: number; loans: number; clients: number; readonly regions: Record<RegionId, number> };
  /** Найкраще місце, яке банк гравця вже займав. */
  bestPlace: number;
  /** З якого тижня можна знову переманювати клієнтів. */
  campaignFrom: number;
  /** Останній тиждень, коли сусіди турбували гравця справою. */
  lastCase: number;
}

const SLICE = 'rivals';
/** Скільки акція додає до ставки за вкладами, частка ринкової. */
const PROMO_BONUS = 0.22;
const PROMO_WEEKS = 8;
export const CAMPAIGN_PAUSE = 12;
/** Міцність, нижче якої всі бачать, що банк хитається. */
export const SHAKY = 0.35;
const DEPOSIT_PULL = 2.6;
const LOAN_PULL = 2.2;
const DECISION_WEEKS = 4;

export const rivalsState = (view: Pick<SimView, 'state'>): RivalsState => view.state.slice<RivalsState>(SLICE);
export const rivalInfo = (id: RivalId): RivalDefinition => RIVALS.find((r) => r.id === id) as RivalDefinition;
export const livingRivals = (view: Pick<SimView, 'state'>): readonly Rival[] => rivalsState(view).rivals.filter((r) => r.closedWeek === null);
export const isShaky = (rival: Rival): boolean => rival.closedWeek === null && rival.strength < SHAKY;

// --- Ціни ---------------------------------------------------------------------------

/** Ставка за вкладами відносно ринку, з акцією включно. */
export const offerRatio = (rival: Rival): number => rival.depositRatio + (rival.promo > 0 ? PROMO_BONUS : 0);
export const rivalDepositRate = (view: Pick<SimView, 'macro'>, rival: Rival): number => view.macro.depositRate * offerRatio(rival);
export const rivalLoanRate = (view: Pick<SimView, 'macro'>, rival: Rival): number => Math.max(0.03, view.macro.retailLoanRate + rival.loanMarkup);

// --- Тиск на гравця -------------------------------------------------------------------

const trustPull = (trust: number): number => Math.pow(clamp(trust, 0.02, 1) / 0.6, 1.4);

function rawPressure(view: Pick<SimView, 'state' | 'macro'>, kind: 'deposits' | 'loans' | 'clients'): number {
  const { rivals, rest } = rivalsState(view);
  return rivals.reduce((total, r) => {
    if (r.closedWeek !== null) return total;
    const price =
      kind === 'deposits' ? Math.pow(offerRatio(r), DEPOSIT_PULL)
      : kind === 'loans' ? Math.pow(view.macro.retailLoanRate / rivalLoanRate(view, r), LOAN_PULL)
      : 1;
    return total + rivalInfo(r.id).weight * r.reach * trustPull(r.trust) * price;
  }, rest);
}

/** Наскільки пропозиція сусідів сильніша, ніж на старті: 1 — так само. */
export const pressure = (view: Pick<SimView, 'state' | 'macro'>, kind: 'deposits' | 'loans' | 'clients'): number =>
  view.state.hasSlice(SLICE) ? rawPressure(view, kind) / rivalsState(view).base[kind] : 1;

const density = (rivals: readonly Rival[], region: RegionId): number =>
  6 + rivals.reduce((total, r) => total + (r.closedWeek === null ? r.branches[region] : 0), 0);

/** Наскільки в області вільніше, ніж на старті: понад 1 — сусіди пішли. */
export function elbowRoom(view: Pick<SimView, 'state'>, region: RegionId): number {
  if (!view.state.hasSlice(SLICE)) return 1;
  const { rivals, base } = rivalsState(view);
  return clamp(Math.sqrt(base.regions[region] / density(rivals, region)), 0.75, 1.3);
}

// --- Місце на ринку ---------------------------------------------------------------------

/** Кошти населення в банку гравця, млн грн. */
export function householdFunds(view: Pick<SimView, 'journal' | 'macro'>): number {
  const { journal, macro } = view;
  return (
    toMln(journal.balance(ACC.currentAccountsRetail)) +
    toMln(journal.balance(ACC.termDepositsRetail)) +
    toMln(journal.balance(ACC.termDepositsRetail, 'USD')) * macro.fx.USD
  );
}

export interface MarketRank {
  readonly place: number;
  readonly of: number;
  /** Найближчий, кого ще треба наздогнати. */
  readonly ahead: Rival | null;
}

export function marketRank(view: Pick<SimView, 'journal' | 'macro' | 'state'>): MarketRank {
  const own = householdFunds(view);
  const living = livingRivals(view);
  const bigger = living.filter((r) => r.deposits > own).sort((a, b) => a.deposits - b.deposits);
  return { place: bigger.length + 1, of: living.length + 1, ahead: bigger[0] ?? null };
}

/** «3-тє місце»: порядкові числівники мають різні закінчення. */
export function placeText(place: number): string {
  const [tens, units] = [place % 100, place % 10];
  const ending = tens > 10 && tens < 20 ? 'те' : units === 1 ? 'ше' : units === 2 ? 'ге' : units === 3 ? 'тє' : units === 7 || units === 8 ? 'ме' : 'те';
  return `${place}-${ending} місце`;
}

/** Найзадиркуватіший із живих: від нього чекають неприємностей найперше. */
export const boldest = (view: Pick<SimView, 'state'>): RivalDefinition | undefined =>
  livingRivals(view).map((r) => rivalInfo(r.id)).sort((a, b) => b.temper - a.temper)[0];

// --- Переманювання ------------------------------------------------------------------------

export interface CampaignPlan {
  readonly people: number;
  readonly cost: Money;
}

/** Кого вдасться переманити й скільки це коштує: від банку, що хитається, йдуть охочіше. */
export function campaignPlan(view: Pick<SimView, 'state' | 'macro'>, rival: Rival): CampaignPlan {
  const appeal = clamp(1 + (view.state.reputation - rival.trust) * 2 + clamp((SHAKY - rival.strength) * 6, 0, 1.5), 0.25, 3);
  // Більше людей, ніж здатні прийняти ваші відділення, не прийде.
  const reach = 1_500 + depositsState(view).clients * 0.06;
  const people = Math.round(Math.min(reach, rival.clients * 0.012) * appeal);
  const each = isShaky(rival) ? 550 : 950;
  return { people, cost: atPrices(view, money(200_000 + people * each)) };
}

// --- Модуль ----------------------------------------------------------------------------------

const noBranches = (): Record<RegionId, number> => ({ kyiv: 0, west: 0, south: 0, center: 0, north: 0, east: 0 });

export function createRivals(): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network'],
    setup(ctx: SimContext) {
      const { year } = ctx.date;
      const present = RIVALS.filter((r) => (r.from ?? 0) <= year && year <= (r.until ?? Infinity));
      const state = ctx.state.registerSlice<RivalsState>(SLICE, {
        rivals: present.map((d) => ({
          id: d.id,
          deposits: d.deposits * ctx.macro.marketSize,
          clients: d.clients,
          depositRatio: d.depositRatio,
          loanMarkup: d.loanMarkup,
          trust: d.trust,
          // Наскільки сусід міцний насправді, щоразу інакше.
          strength: clamp(d.strength + (d.risk > 0.3 ? ctx.rng.uniform(-0.1, 0.1) : 0), 0.05, 1),
          luck: ctx.rng.uniform(0.2, 1.4),
          reach: 1,
          branches: { ...noBranches(), ...d.branches },
          promo: 0,
          grudge: 0,
          closedWeek: null,
          yours: false,
        })),
        rest: 1 - present.reduce((total, d) => total + d.weight, 0),
        base: { deposits: 1, loans: 1, clients: 1, regions: noBranches() },
        bestPlace: Infinity,
        campaignFrom: 0,
        lastCase: 0,
      });
      for (const kind of ['deposits', 'loans', 'clients'] as const) state.base[kind] = rawPressure(ctx, kind);
      for (const { id } of REGIONS) state.base.regions[id] = density(state.rivals, id);

      const target = (id: string): Rival | undefined => state.rivals.find((r) => r.id === id);
      ctx.registerCommand({
        type: 'rivals.campaign',
        area: 'network',
        check: (params) => {
          const rival = target(textParam(params, 'id'));
          if (!rival) return 'Такого банку немає';
          if (rival.closedWeek !== null) return 'Цей банк уже закрито';
          if (ctx.week < state.campaignFrom) return `Наступна кампанія — за ${state.campaignFrom - ctx.week} тиж.`;
          const { cost } = campaignPlan(ctx, rival);
          return spendable(ctx).minor < cost.minor ? `Бракує вільних коштів: потрібно ${describeMoney(cost)}` : null;
        },
        run: (params) => {
          const rival = target(textParam(params, 'id'));
          if (rival) campaign(ctx, state, rival);
        },
      });

      let size = ctx.macro.marketSize;
      ctx.bus.on(CoreEvents.weekBegin, () => {
        const growth = ctx.macro.marketSize / size;
        size = ctx.macro.marketSize;
        if (!Number.isFinite(state.bestPlace)) state.bestPlace = marketRank(ctx).place;
        moveMoney(ctx, state, growth);
        state.rivals.forEach((rival, index) => {
          if (rival.closedWeek !== null) return;
          live(ctx, rival);
          if (rival.strength <= 0.02 && rival.id !== 'kasa') return collapse(ctx, state, rival);
          if (ctx.week > 2 && (ctx.week + index) % DECISION_WEEKS === 0) decide(ctx, state, rival);
        });
        celebrate(ctx, state);
      }, { priority: PRIORITY.market + 10 });

      ctx.bus.on<BankAcquiredEvent>(BankEvents.bankAcquired, ({ id }) => {
        const rival = target(id);
        if (!rival) return;
        rival.closedWeek = ctx.week;
        rival.yours = true;
        rival.promo = 0;
        // Нових клієнтів він більше не шукає: більшість із них розберуть усі потроху.
        state.rest += rivalInfo(rival.id).weight * 0.7;
        rival.branches = noBranches();
      });

      ctx.bus.on<BranchesLostEvent>(BankEvents.branchesLost, ({ region, share }) => {
        for (const rival of state.rivals) {
          const id = region as RegionId;
          rival.branches[id] -= Math.round(rival.branches[id] * share);
        }
      });
    },
  };
}

/** Тиждень суперника: ризик і щедрість з'їдають міцність, спокій її повертає. */
function live(ctx: SimContext, rival: Rival): void {
  const d = rivalInfo(rival.id);
  const { stress } = ctx.macro;
  const burden = d.risk * rival.luck * Math.pow(stress, 1.5) * 0.02 + Math.max(0, offerRatio(rival) - 1) * d.risk * 0.012;
  const repair = 0.0026 * (1 - stress) + (d.risk < 0.3 ? 0.006 : 0);
  rival.strength = clamp(rival.strength + (repair - burden) * ctx.rng.lognormalFactor(0.35), 0, d.strength + 0.05);
  const trust = d.trust * (0.55 + 0.45 * Math.min(1, rival.strength / d.strength));
  rival.trust += (trust - rival.trust) * 0.04;
  if (rival.id === 'pixel') rival.reach = Math.min(2.6, rival.reach * 1.004);
  if (rival.grudge > 0) rival.grudge -= 1;
  if (rival.promo > 0) rival.promo -= 1;
}

/** Гроші й люди перетікають туди, де вигідніше й спокійніше. */
function moveMoney(ctx: SimContext, state: RivalsState, growth: number): void {
  const living = state.rivals.filter((r) => r.closedWeek === null);
  const appeal = (r: Rival): number => DEPOSIT_PULL * Math.log(offerRatio(r)) + 1.4 * Math.log(r.trust / 0.6);
  const mean = living.reduce((total, r) => total + appeal(r), 0) / Math.max(1, living.length);
  const own = householdFunds(ctx);
  const { rates } = depositsState(ctx);
  const ours = DEPOSIT_PULL * Math.log(Math.max(0.05, rates.UAH / ctx.macro.depositRate)) + 1.4 * Math.log(Math.max(0.05, ctx.state.reputation) / 0.6);
  for (const r of living) {
    const drift = clamp((appeal(r) - mean) * 0.004, -0.01, 0.01);
    const fear = ctx.macro.stress * (1 - r.trust) * 0.008;
    const lost = Math.max(0, ours - appeal(r)) * clamp(own / r.deposits, 0, 1) * 0.004;
    const novelty = r.id === 'pixel' ? 0.008 : 0;
    r.deposits *= growth * (1 + drift + novelty - fear - lost);
    r.clients *= 1 + drift * 0.6 + novelty - fear * 0.4 - lost * 0.6;
  }
}

/** Наскільки гравець помітний для суперника: 0 — не бачить, 1 — рівний або той, хто щойно образив. */
const notice = (ctx: SimContext, rival: Rival): number =>
  rival.grudge > 0 ? 1 : clamp((householdFunds(ctx) / rival.deposits) * 1.4 - 0.1, 0, 1);

/** Раз на місяць суперник переглядає ціни й, буває, робить хід. */
function decide(ctx: SimContext, state: RivalsState, rival: Rival): void {
  const d = rivalInfo(rival.id);
  const { macro } = ctx;
  const seen = notice(ctx, rival) * d.temper;
  const ourRatio = depositsState(ctx).rates.UAH / Math.max(0.002, macro.depositRate);
  // Хто тоне, той переплачує: щедра ставка слабкого банку — погана ознака.
  const need = clamp(SHAKY - rival.strength, 0, SHAKY) * d.risk * 0.7;
  const answer = clamp(ourRatio - rival.depositRatio, 0, 0.3) * seen * 0.7;
  rival.depositRatio = clamp(rival.depositRatio + (d.depositRatio + need + answer - rival.depositRatio) * 0.5 + ctx.rng.uniform(-0.015, 0.015), 0.55, 1.45);
  const cheaper = clamp(rival.loanMarkup - lendingState(ctx).markup, 0, 0.08) * seen * 0.7;
  const caution = macro.stress * 0.04;
  rival.loanMarkup += (d.loanMarkup + caution - cheaper - rival.loanMarkup) * 0.5 + ctx.rng.uniform(-0.004, 0.004);

  if (rival.grudge > 0 && rival.promo === 0 && ctx.rng.chance(d.temper * 0.6)) return promote(ctx, state, rival, true);
  if (rival.promo > 0 || macro.stress > 0.6) return;
  if (d.temper >= 0.5 && ctx.rng.chance(0.09 * d.temper)) return promote(ctx, state, rival, false);
  if (rival.id !== 'pixel' && rival.strength > 0.45 && ctx.rng.chance(0.03 + d.temper * 0.09)) expand(ctx, state, rival);
}

/** Відділення відкривають там, де людей багато, а банків мало, — або просто навпроти кривдника. */
function expand(ctx: SimContext, state: RivalsState, rival: Rival): void {
  const site = [...REGIONS]
    .filter((r) => rival.branches[r.id] > 0 || ctx.rng.chance(0.3))
    .map((r) => ({ region: r, score: (r.weight / density(state.rivals, r.id)) * ctx.rng.uniform(0.7, 1.3) }))
    .sort((a, b) => b.score - a.score)[0];
  if (!site) return;
  rival.branches[site.region.id] += 1;
  rival.reach *= 1.015;
  ctx.log(`${rivalInfo(rival.id).title} відкриває відділення: ${site.region.title}`, 'info');
}

function promote(ctx: SimContext, state: RivalsState, rival: Rival, revenge: boolean): void {
  const { title } = rivalInfo(rival.id);
  rival.promo = PROMO_WEEKS;
  if (revenge) rival.grudge = 0;
  const theirs = rivalDepositRate(ctx, rival);
  ctx.log(`${title} ${revenge ? 'відповідає на ваш випад' : 'починає акцію'}: вклади під ${describePercent(theirs)}`, 'info');
  const { rates } = depositsState(ctx);
  // Турбуємо лише тоді, коли є про що думати: сусід платить помітно більше.
  if (theirs < rates.UAH * 1.05 || ctx.week - state.lastCase < 10 || ctx.week < 5) return;
  state.lastCase = ctx.week;
  const cost = atPrices(ctx, mln(Math.round((0.3 + toMln(ctx.equity()) * 0.0015) * 10) / 10));
  const { reputation } = ctx.state;
  /** Кому повірять люди: 0..1. */
  const odds = clamp(0.5 + (reputation - rival.trust) * 3, 0.1, 0.95);
  const lcr = ctx.ratios().lcr;
  ctx.openCase(
    {
      kind: 'rival-promo',
      area: 'retail',
      actor: rival.id,
      from: `${title}, рекламний щит`,
      title: `${title} обіцяє вкладникам ${describePercent(theirs)}`,
      body: `${revenge ? 'Там не забули, як ви переманювали їхніх клієнтів. ' : ''}Реклама висить просто навпроти вашого відділення. Люди телефонують і питають, чи дасте ви стільки ж.`,
      facts: [
        ['Платять вони', describePercent(theirs)],
        ['Платите ви', describePercent(rates.UAH)],
        ['Довіряють їм', `${Math.round(rival.trust * 100)} зі 100`],
        ['Довіряють вам', `${Math.round(reputation * 100)} зі 100`],
      ],
      options: [
        { id: 'match', label: 'Дати стільки ж', hint: `Ваша ставка стане ${describePercent(theirs)} і так триматиметься, доки не зміните.` },
        { id: 'remind', label: 'Нагадати, хто надійніший', hint: `Реклама за ${describeMoney(cost)}. Чим більше вам довіряють проти них, тим певніше спрацює.` },
        { id: 'hold', label: 'Не зважати', hint: 'Безкоштовно. Поки триває акція, нових вкладів буде менше.' },
      ],
      deadline: 2,
      fallback: 'hold',
      advice:
        lcr < 1.3 ? { option: 'match', text: 'Грошей у нас обмаль, вкладників втрачати не можна.' }
        : odds > 0.6 && ctx.incomeOver(24).netProfit.minor > cost.minor * 2 ? { option: 'remind', text: 'Нам довіряють більше. Скажімо це вголос.' }
        : { option: 'hold', text: 'Грошей вистачає. Нехай переплачують вони.' },
    },
    (option) => {
      if (option === 'match') return ctx.emit<RateMatchEvent>({ type: BankEvents.rateMatch, ratio: clamp(theirs / Math.max(0.002, ctx.macro.depositRate), 0, 2) });
      if (option !== 'remind') return;
      payCost(ctx, 'Реклама надійності банку', ACC.marketingCost, cost);
      if (ctx.rng.chance(odds)) {
        rival.promo = Math.min(rival.promo, 2);
        rival.trust = Math.max(0.05, rival.trust - 0.04);
        ctx.state.adjustReputation(0.015);
        ctx.log(`Вкладники повірили вам, а не рекламі. ${title} згортає акцію`, 'success');
      } else {
        ctx.state.adjustReputation(-0.01);
        ctx.log(`Реклама не переконала: люди пішли туди, де платять більше`, 'warning');
      }
    },
  );
}

function campaign(ctx: SimContext, state: RivalsState, rival: Rival): void {
  const { people, cost } = campaignPlan(ctx, rival);
  const { title, temper } = rivalInfo(rival.id);
  const deposits = people / Math.max(1, rival.clients);
  payCost(ctx, `Кампанія проти конкурента: ${title}`, ACC.marketingCost, cost);
  rival.clients -= people;
  rival.deposits *= 1 - deposits;
  rival.strength = Math.max(0.03, rival.strength - deposits * 1.5);
  // Велетень комариного укусу не помітить, забіяка запам'ятає.
  if (temper >= 0.25) rival.grudge = 16;
  state.campaignFrom = ctx.week + CAMPAIGN_PAUSE;
  ctx.emit<ClientsGainedEvent>({ type: BankEvents.clientsGained, count: people, payroll: false });
  ctx.log(`До вас перейшли ${people.toLocaleString('uk-UA')} клієнтів: ${title} їх не втримав`, 'success');
}

/** НБУ закриває суперника: частина його людей і відділень може стати вашою. */
function collapse(ctx: SimContext, state: RivalsState, rival: Rival): void {
  const { title, weight } = rivalInfo(rival.id);
  rival.closedWeek = ctx.week;
  rival.promo = 0;
  state.rest += weight * 0.5;
  ctx.log(`НБУ визнав неплатоспроможним: ${title}`, 'warning');
  ctx.emit<PanicShockEvent>({ type: BankEvents.panicShock, delta: 0.05 });

  const people = Math.round(Math.min(rival.clients * 0.06, 1_500 + branchCount(ctx) * 260) * ctx.rng.uniform(0.8, 1.3));
  const cost = atPrices(ctx, mln(Math.round((0.6 + toMln(ctx.equity()) * 0.002) * 10) / 10));
  const [region] = [...REGIONS].sort((a, b) => rival.branches[b.id] - rival.branches[a.id]);
  const offices = region ? Math.min(3, rival.branches[region.id]) : 0;
  // Готове приміщення з касою вдвічі дешевше за нове.
  const price = atPrices(ctx, mln((branchType('universal')?.cost ?? 0) * 0.5 * offices));
  const both = { ...cost, minor: cost.minor + price.minor };
  const affordable = offices > 0 && spendable(ctx).minor > both.minor * 2;
  for (const id of Object.keys(rival.branches) as RegionId[]) rival.branches[id] = 0;

  ctx.openCase(
    {
      kind: 'rival-collapse',
      area: 'network',
      actor: rival.id,
      from: 'Фонд гарантування вкладів',
      title: `${title} закрито. Хто прийме його людей?`,
      body: 'Гроші вкладникам дає Фонд, від вас — каси й люди. Хто отримає виплату у вас, часто залишає її тут же. Приміщення Фонд продає за пів ціни.',
      facts: [['Очікується людей', people.toLocaleString('uk-UA')], ...(offices > 0 && region ? [['Відділення на продаж', `${offices}, ${region.title}`] as const] : [])],
      options: [
        ...(affordable ? [{ id: 'takeover', label: 'Забрати й людей, і відділення', hint: `${describeMoney(both)}. Відділення запрацюють відразу, далі їх треба утримувати.` }] : []),
        { id: 'join', label: 'Лише виплачувати', hint: `Організація коштує ${describeMoney(cost)}.` },
        { id: 'skip', label: 'Не втручатись', hint: 'Людей розберуть інші банки.' },
      ],
      deadline: 2,
      fallback: 'skip',
      advice:
        affordable && ctx.ratios().h2 > 0.16 ? { option: 'takeover', text: 'Готові відділення за пів ціни трапляються раз на кілька років.' }
        : { option: 'join', text: 'Клієнти, що самі приходять до каси, — рідкість у такі часи.' },
    },
    (option) => {
      if (option === 'skip') return;
      payCost(ctx, `Виплати вкладникам: ${title}`, ACC.occupancyCost, cost);
      ctx.emit<ClientsGainedEvent>({ type: BankEvents.clientsGained, count: people, payroll: false });
      ctx.state.adjustReputation(0.02);
      if (option === 'takeover' && region) {
        ctx.emit<BranchesGainedEvent>({ type: BankEvents.branchesGained, region: region.id, branch: 'universal', count: offices, price });
      }
    },
  );
}

/** Обігнати сусіда — подія: її бачать і вкладники, і рада. */
function celebrate(ctx: SimContext, state: RivalsState): void {
  const { place } = marketRank(ctx);
  if (place >= state.bestPlace) return;
  const passed = state.rivals.filter((r) => r.closedWeek === null && r.deposits < householdFunds(ctx)).sort((a, b) => b.deposits - a.deposits)[0];
  state.bestPlace = place;
  if (!passed || state.rivals.some((r) => r.closedWeek === ctx.week)) return;
  ctx.log(`Ви обійшли банк «${rivalInfo(passed.id).title}»: тепер ${placeText(place)} за грошима людей`, 'success');
  ctx.emit<ConfidenceEvent>({ type: BankEvents.confidence, delta: 2 });
}
