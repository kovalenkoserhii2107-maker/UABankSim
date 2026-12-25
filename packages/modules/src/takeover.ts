/**
 * Купівля слабкого банку цілком: з вкладниками, відділеннями й чужими помилками.
 *
 * Продається той, хто хитається. Його борги перед людьми стають вашими, а
 * кредити — теж вашими, разом із мертвими. Скільки їх насправді, власник не
 * скаже: це покаже лише перевірка. Різницю між обіцяним і справжнім закриває
 * ваш капітал, тому купівля — це ставка, а не подарунок.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  RATIO_LIMITS,
  RISK_WEIGHTS,
  add,
  credit,
  debit,
  describeMoney,
  describePercent,
  max,
  mln,
  subtract,
  textParam,
  toMln,
  zero,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { boardState, injectionLimit } from './board.ts';
import { bookAllowance } from './lending.ts';
import { REGIONS, WITHOUT_HUB, branchType, networkState, type RegionId } from './network.ts';
import { SHAKY, isShaky, rivalDepositRate, rivalInfo, rivalLoanRate, rivalsState, type Rival, type RivalId } from './rivals.ts';
import { BankEvents, atPrices, clamp, payCost, raiseCash, spendable, type BankAcquiredEvent, type ClientsGainedEvent, type ConfidenceEvent, type PanicShockEvent } from './shared.ts';

/** Скільки людей лишається з банком, коли його продають. */
const LOYAL = 0.93;
/** Кредити населенню, частка від залучених вкладів. */
const LOAN_SHARE = 0.45;
/** Частка строкових вкладів у доларах. */
const USD_SHARE = 0.12;
/** Власний капітал слабкого банку за його звітом, частка кредитів. */
const BOOK_EQUITY = 0.08;
/** Скільки гравень просять за одного клієнта, у цінах 2021 року. */
const PRICE_PER_CLIENT = 250;
/** Нижче цієї міцності до угоди долучається Фонд гарантування. */
const FUND_FROM = 0.2;
/** Яку частку мертвих кредитів Фонд забере щонайбільше. */
const FUND_SHARE = 0.7;
export const AUDIT_WEEKS = 2;
/** Нижча довіра ради — і угоду навіть не розглядатимуть. */
export const DEAL_CONFIDENCE = 45;
/** Запас над мінімумом Н2, без якого НБУ не погодить купівлю. */
export const DEAL_H2 = RATIO_LIMITS.h2Min + 0.005;
/** Коли після купівлі доводиться вирішувати, як об'єднувати системи. */
const MERGER_CASE_WEEKS = 3;
const GRADUAL_WEEKS = 24;
const NIGHT_RISK = 0.35;

export interface Deal {
  readonly id: RivalId;
  readonly week: number;
  readonly price: Money;
  /** Скільки власного капіталу забрала угода. */
  readonly burden: Money;
  readonly clients: number;
  /** Кошти вкладників, млн грн. */
  readonly deposits: number;
  /** Кредити разом і з них мертві, млн грн. */
  readonly loans: number;
  readonly bad: number;
  readonly branches: number;
}

export interface TakeoverState {
  /** Тиждень, коли перевірка дасть відповідь. */
  readonly audits: Partial<Record<RivalId, number>>;
  /** Перевірка, результат якої ще не приносили. */
  pending: RivalId | null;
  /** Два банки ще живуть окремо: щомісяця за це платять. */
  merger: { readonly id: RivalId; readonly since: number; until: number | null; readonly clients: number; readonly monthly: Money } | null;
  readonly deals: Deal[];
  /** Про кого вже повідомили, що він шукає покупця. */
  readonly offered: RivalId[];
}

const SLICE = 'takeover';
export const takeoverState = (view: Pick<SimView, 'state'>): TakeoverState => view.state.slice<TakeoverState>(SLICE);

export const isAudited = (view: Pick<SimView, 'state' | 'week'>, id: RivalId): boolean => {
  const { audits, pending } = takeoverState(view);
  return audits[id] !== undefined && pending !== id;
};

// --- Що всередині -----------------------------------------------------------------

/** Частка мертвих кредитів, якою вона є. Невдачливіший банк роздав їх більше. */
function badShare(rival: Rival, luck: number): number {
  const { risk } = rivalInfo(rival.id);
  return clamp(0.1 + risk * 0.12 + (SHAKY - rival.strength) * 0.35 + (luck - 0.8) * 0.2, 0.06, 0.6);
}

/** Що видно ззовні: від найкращого до найгіршого. */
const rumour = (rival: Rival): readonly [number, number] => [badShare(rival, 0.2), badShare(rival, 1.4)];

/**
 * Банк на межі для Фонду дорожчий за знижку: виплачувати всім вкладникам
 * довелося б йому. Тому що гірші справи, то більше мертвих кредитів він забере
 * собі. Чекати вигідно — але можна й не дочекатись.
 */
const fundRelief = (rival: Rival): number => clamp((FUND_FROM - rival.strength) / (FUND_FROM - 0.02), 0, 1) * FUND_SHARE;

interface Outcome {
  /** Частка мертвих серед усіх його кредитів. */
  readonly badShare: number;
  /** Кредити, які перейдуть до вас, і мертві серед них, млн грн. */
  readonly loans: number;
  readonly npl: number;
  /** Скільки капіталу забере угода. */
  readonly burden: Money;
  readonly h2: number;
  /** Капітал, якого бракує до дозволу НБУ. */
  readonly shortage: Money;
}

export interface TakeoverPlan {
  readonly audited: boolean;
  readonly clients: number;
  readonly deposits: number;
  readonly price: Money;
  /** Яку частку мертвих кредитів забере Фонд. */
  readonly relief: number;
  /** Скільки відділень стане вашими, за областями. */
  readonly branches: Readonly<Record<RegionId, number>>;
  readonly offices: number;
  /** Найкращий і найгірший випадки; після перевірки — однакові. */
  readonly best: Outcome;
  readonly worst: Outcome;
  readonly auditCost: Money;
  readonly monthly: Money;
}

const loanPd = (rival: Rival): number => 0.09 + rivalInfo(rival.id).risk * 0.06;

function contents(view: SimView, rival: Rival, share: number) {
  const deposits = rival.deposits * LOYAL;
  const clients = Math.round(rival.clients * LOYAL);
  const book = deposits * LOAN_SHARE;
  const npl = book * share * (1 - fundRelief(rival));
  const performing = book * (1 - share);
  const current = Math.min(deposits * 0.4, clients * 0.0065 * view.macro.marketSize);
  const usd = (deposits - current) * USD_SHARE;
  const { branches: own } = networkState(view);
  // Без дирекції область стільки точок не витримає: зайві приміщення не беремо.
  const branches = Object.fromEntries(REGIONS.map(({ id }) => {
    const mine = own[id];
    const room = mine.hub > 0 ? Infinity : Math.max(0, WITHOUT_HUB - mine.full - mine.universal - mine.kiosk);
    return [id, Math.min(rival.branches[id], room)];
  })) as Record<RegionId, number>;
  const offices = Object.values(branches).reduce((a, b) => a + b, 0);
  return {
    clients, deposits, branches, offices, current, performing, npl,
    loans: performing + npl,
    termUah: deposits - current - usd,
    termUsd: usd / view.macro.fx.USD,
    property: atPrices(view, mln((branchType('universal')?.cost ?? 0) * 0.5 * offices)),
    equity: mln(book * BOOK_EQUITY),
    allowance: bookAllowance(view, performing, npl, loanPd(rival)),
  };
}

function askingPrice(view: SimView, rival: Rival): Money {
  const [low, high] = rumour(rival);
  const full = rival.clients * LOYAL * PRICE_PER_CLIENT * (0.4 + (Math.min(rival.strength, SHAKY) / SHAKY) * 0.6);
  // Знахідки перевірки — аргумент для торгу.
  const excess = isAudited(view, rival.id) ? badShare(rival, rival.luck) - (low + high) / 2 : 0;
  return mln(Math.round((full / 1e6) * view.macro.marketSize * clamp(1 - excess * 4, 0.3, 1) * 10) / 10);
}

function outcome(view: SimView, rival: Rival, share: number, price: Money): Outcome {
  const c = contents(view, rival, share);
  const burden = subtract(add(price, c.allowance), c.equity);
  const ratios = view.ratios();
  const capital = ratios.regulatoryCapital.minor - burden.minor;
  const added =
    c.loans * (RISK_WEIGHTS[ACC.loansRetailCash] ?? 1) + c.termUsd * view.macro.fx.USD * (RISK_WEIGHTS[ACC.nostroBanks] ?? 0) + toMln(c.property) - toMln(c.allowance);
  const risk = ratios.riskWeightedAssets.minor + mln(added).minor;
  return {
    badShare: share,
    loans: c.loans,
    npl: c.npl,
    burden,
    h2: capital / risk,
    shortage: max(zero(), { currency: 'UAH', minor: Math.ceil(risk * DEAL_H2 - capital) }),
  };
}

export function takeoverPlan(view: SimView, rival: Rival): TakeoverPlan {
  const audited = isAudited(view, rival.id);
  const truth = badShare(rival, rival.luck);
  const [low, high] = audited ? [truth, truth] : rumour(rival);
  const price = askingPrice(view, rival);
  const { clients, deposits, branches, offices } = contents(view, rival, truth);
  return {
    audited, clients, deposits, price, branches, offices,
    relief: fundRelief(rival),
    best: outcome(view, rival, low, price),
    worst: outcome(view, rival, high, price),
    auditCost: atPrices(view, mln(Math.round((1 + (rival.deposits / view.macro.marketSize) * 0.0004) * 10) / 10)),
    monthly: mln(Math.round(deposits * 0.0012 * 10) / 10),
  };
}

/** Чому цей банк узагалі не продається — або продається. */
export function saleRefusal(view: SimView, rival: Rival): string | null {
  if (rival.closedWeek !== null) return 'Цей банк уже закрито';
  if (rival.id === 'kasa') return 'Державний банк не продається';
  if (!isShaky(rival)) return 'Власник не продає: справи йдуть непогано';
  if (takeoverState(view).merger) return 'Спершу завершіть об’єднання з попереднім банком';
  if (boardState(view).confidence < DEAL_CONFIDENCE) return `Рада не дозволить: її довіра до вас нижча за ${DEAL_CONFIDENCE}`;
  return null;
}

/** Чому угоду не можна закрити просто зараз. */
export function takeoverRefusal(view: SimView, rival: Rival): string | null {
  const closed = saleRefusal(view, rival);
  if (closed) return closed;
  if (takeoverState(view).pending === rival.id) return 'Перевірка ще триває';
  if (view.state.regulatorAttention > 70) return 'НБУ не погодить: до вашого банку забагато питань';
  const { price, worst, audited } = takeoverPlan(view, rival);
  if (worst.shortage.minor > 0) {
    return `Бракує капіталу: ${describeMoney(worst.shortage)}${audited ? '' : ' на найгірший випадок'}. Інакше НБУ не погодить`;
  }
  return spendable(view).minor < price.minor ? `Бракує вільних коштів: потрібно ${describeMoney(price)}` : null;
}

/** Чи варта угода того: капітал витримає, а діра не з'їсть років роботи. */
export function worthBuying(view: SimView, rival: Rival): boolean {
  const { worst, best } = takeoverPlan(view, rival);
  const burden = (worst.burden.minor + best.burden.minor) / 2;
  return view.macro.stress < 0.5 && worst.h2 > 0.13 && burden < view.equity().minor * 0.4;
}

// --- Модуль -------------------------------------------------------------------------

export function createTakeover(): SimModule {
  return {
    id: SLICE,
    dependsOn: ['rivals', 'network', 'deposits', 'lending', 'board'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<TakeoverState>(SLICE, { audits: {}, pending: null, merger: null, deals: [], offered: [] });
      const target = (id: string): Rival | undefined => rivalsState(ctx).rivals.find((r) => r.id === id);

      ctx.registerCommand({
        type: 'rivals.audit',
        area: 'board',
        check: (params) => {
          const rival = target(textParam(params, 'id'));
          if (!rival) return 'Такого банку немає';
          if (state.pending) return state.pending === rival.id ? 'Перевірка ще триває' : 'Аудитори зайняті іншим банком';
          if (isAudited(ctx, rival.id)) return 'Цей банк уже перевірили';
          const refusal = saleRefusal(ctx, rival);
          if (refusal) return refusal;
          const { auditCost } = takeoverPlan(ctx, rival);
          return spendable(ctx).minor < auditCost.minor ? `Бракує вільних коштів: потрібно ${describeMoney(auditCost)}` : null;
        },
        run: (params) => {
          const rival = target(textParam(params, 'id'));
          if (!rival) return;
          payCost(ctx, `Перевірка банку: ${rivalInfo(rival.id).title}`, ACC.otherLoss, takeoverPlan(ctx, rival).auditCost);
          state.audits[rival.id] = ctx.week + AUDIT_WEEKS;
          state.pending = rival.id;
        },
      });

      ctx.registerCommand({
        type: 'rivals.buy',
        area: 'board',
        check: (params) => {
          const rival = target(textParam(params, 'id'));
          return rival ? takeoverRefusal(ctx, rival) : 'Такого банку немає';
        },
        run: (params) => {
          const rival = target(textParam(params, 'id'));
          if (rival) acquire(ctx, state, rival);
        },
      });

      ctx.bus.on(CoreEvents.weekBegin, () => {
        if (state.pending && ctx.week >= (state.audits[state.pending] ?? 0)) {
          const rival = target(state.pending);
          state.pending = null;
          if (rival) present(ctx, state, rival);
        }
        for (const rival of rivalsState(ctx).rivals) {
          if (rival.closedWeek !== null || rival.id === 'kasa' || !isShaky(rival) || state.offered.includes(rival.id)) continue;
          state.offered.push(rival.id);
          ctx.log(`${rivalInfo(rival.id).title} хитається: власник тихо шукає покупця`, 'info');
        }
        for (const open of ctx.openCases) {
          if (open.kind === 'takeover' && open.actor && target(open.actor)?.closedWeek !== null) ctx.withdrawCases('takeover', open.actor);
        }
        const { merger } = state;
        if (!merger) return;
        if (merger.until === null && ctx.week === merger.since + MERGER_CASE_WEEKS) unite(ctx, state);
        if (merger.until !== null && ctx.week >= merger.until) {
          state.merger = null;
          ctx.log(`${rivalInfo(merger.id).title}: об’єднання завершено, тепер це один банк`, 'success');
        }
      }, { priority: PRIORITY.market + 20 });

      ctx.bus.on(CoreEvents.monthEnd, () => {
        if (state.merger) payCost(ctx, 'Утримання двох систем до об’єднання', ACC.itCost, state.merger.monthly);
      }, { priority: PRIORITY.accrual });
    },
  };
}

/** Аудитори повертаються з цифрами — і з питанням. */
function present(ctx: SimContext, state: TakeoverState, rival: Rival): void {
  const { title } = rivalInfo(rival.id);
  if (rival.closedWeek !== null) return ctx.log(`Перевіряти вже нічого: ${title} закрито`, 'warning');
  const plan = takeoverPlan(ctx, rival);
  const { worst: found } = plan;
  const { limit, refusal: noMoney } = injectionLimit(ctx);
  const refusal = takeoverRefusal(ctx, rival);
  const ask = Math.ceil(toMln(found.shortage) * 1.02);
  // Акціонери закриють нестачу, якщо решта умов виконана.
  const fundable = refusal !== null && found.shortage.minor > 0 && saleRefusal(ctx, rival) === null && ctx.state.regulatorAttention <= 70 && !noMoney && mln(ask).minor <= limit.minor;
  const good = worthBuying(ctx, rival);
  const summary = `Капіталу піде ${describeMoney(found.burden)}`;
  ctx.openCase(
    {
      kind: 'takeover',
      area: 'board',
      actor: rival.id,
      from: 'Власник і ваші аудитори',
      title: `${title}: ${describePercent(found.badShare, 0)} кредитів мертві`,
      body: refusal && !fundable ? `Книги відкрито, цифри чесні. Та зараз не вийде. ${refusal}.` : 'Книги відкрито, цифри чесні. Купуєте разом з усім: людьми, відділеннями й боргами, які вже ніхто не поверне.',
      facts: [
        ['Клієнтів прийде', plan.clients.toLocaleString('uk-UA')],
        ['Їхніх грошей', describeMoney(mln(plan.deposits))],
        ['Кредитів перейде', describeMoney(mln(found.loans))],
        ['Із них мертвих', describeMoney(mln(found.npl))],
        ...(plan.relief > 0 ? [['Фонд забере собі', `${describePercent(plan.relief, 0)} мертвих`] as const] : []),
        ['Просять', describeMoney(plan.price)],
        ['Ваш Н2 після купівлі', describePercent(Math.max(0, found.h2))],
      ],
      options: [
        ...(refusal === null ? [{ id: 'buy', label: `Купити за ${describeMoney(plan.price)}`, hint: `${summary}. Люди, гроші й кредити — ваші від сьогодні.` }] : []),
        ...(fundable ? [{ id: 'fund', label: `Взяти ${describeMoney(mln(ask))} в акціонерів і купити`, hint: `${summary}. Довіра ради впаде на 14, і до наступного року грошей більше не дадуть.` }] : []),
        { id: 'later', label: 'Поки ні', hint: 'Цифри лишаться у вас. Купити можна й згодом, якщо банк доживе.' },
      ],
      deadline: 3,
      fallback: 'later',
      advice:
        refusal === null && good ? { option: 'buy', text: 'Капітал витримає. Стільки клієнтів самі ми збирали б роками.' }
        : { option: 'later', text: refusal !== null ? 'Зараз ця діра потягне на дно й нас.' : ctx.macro.stress >= 0.5 ? 'Капітал витримає, та надворі гроза: перестануть платити й ті, хто ще платить.' : 'Купити можемо, та діра завелика для нас. Я б зачекав кращої нагоди.' },
    },
    (option) => {
      if (option === 'later') return;
      if (option === 'fund') ctx.dispatch({ type: 'board.capital', params: { mln: ask } });
      const problem = takeoverRefusal(ctx, rival);
      if (problem) return ctx.log(`Угода зірвалась. ${problem}`, 'warning');
      acquire(ctx, state, rival);
    },
  );
}

/** Закриття угоди: чужий баланс стає вашим, стаття за статтею. */
function acquire(ctx: SimContext, state: TakeoverState, rival: Rival): void {
  const plan = takeoverPlan(ctx, rival);
  const share = badShare(rival, rival.luck);
  const [low, high] = rumour(rival);
  const { title } = rivalInfo(rival.id);
  const c = contents(ctx, rival, share);
  ctx.withdrawCases('takeover', rival.id);
  ctx.emit<BankAcquiredEvent>({
    type: BankEvents.bankAcquired,
    id: rival.id,
    clients: c.clients,
    deposits: { termUah: c.termUah, termUsd: c.termUsd, current: c.current, rate: rivalDepositRate(ctx, rival) },
    loans: { performing: c.performing, npl: c.npl, rate: rivalLoanRate(ctx, rival), pd: loanPd(rival) },
    branches: c.branches,
    property: c.property,
  });
  // Капітал продавця приходить грошима. Гудвіл НБУ капіталом не визнає, тому
  // все, що ми переплатили за справжні активи, одразу зменшує власний капітал.
  raiseCash(ctx, plan.price);
  const burden = subtract(add(plan.price, c.allowance), c.equity);
  ctx.post(
    `Купівля банку: ${title}`,
    debit(ACC.nostroNbu, c.equity),
    ...(burden.minor > 0 ? [debit(ACC.retainedEarnings, burden)] : [credit(ACC.retainedEarnings, { ...burden, minor: -burden.minor })]),
    credit(ACC.loanLossAllowance, c.allowance),
    credit(ACC.nostroNbu, plan.price),
  );
  state.deals.push({ id: rival.id, week: ctx.week, price: plan.price, burden, clients: c.clients, deposits: c.deposits, loans: c.loans, bad: c.npl, branches: c.offices });
  state.merger = { id: rival.id, since: ctx.week, until: null, clients: c.clients, monthly: plan.monthly };
  ctx.state.adjustReputation(0.01);
  ctx.state.adjustBrandAwareness(0.04);
  ctx.emit<ConfidenceEvent>({ type: BankEvents.confidence, delta: -4 });
  ctx.log(`${title} тепер ваш: ${c.clients.toLocaleString('uk-UA')} клієнтів і ${describeMoney(mln(c.deposits))} їхніх грошей`, 'success');
  if (!plan.audited && share > (low + high) / 2 + 0.02) {
    ctx.log(`Сюрприз у сейфі: мертвих кредитів ${describePercent(share, 0)}. Перевірка сказала б про це раніше`, 'critical');
  }
}

/** Дві програми, дві печатки, два відділи кадрів. Як зробити з них один банк? */
function unite(ctx: SimContext, state: TakeoverState): void {
  const { merger } = state;
  if (!merger) return;
  const { title } = rivalInfo(merger.id);
  const once = mln(Math.max(0.5, Math.round(toMln(merger.monthly) * 1.5 * 10) / 10));
  const lost = Math.round(merger.clients * 0.08);
  ctx.openCase(
    {
      kind: 'merger',
      area: 'board',
      from: 'IT-директор, дві чашки кави',
      title: `${title}: як переносимо рахунки?`,
      body: 'Поки що у нас дві програми, дві гарячі лінії й дві правди. Можна перенести всіх за одну ніч, а можна місяцями, відділення за відділенням.',
      facts: [
        ['Рахунків перенести', merger.clients.toLocaleString('uk-UA')],
        ['Дві системи коштують', `${describeMoney(merger.monthly)} на місяць`],
      ],
      options: [
        { id: 'gradual', label: 'Поступово', hint: `Пів року платимо за дві системи, разом ${describeMoney(mln(toMln(merger.monthly) * 6))}. Без пригод.` },
        { id: 'night', label: 'За одну ніч', hint: `${describeMoney(once)} — і все. Один шанс із трьох, що вранці картки не працюватимуть: втратимо до ${lost.toLocaleString('uk-UA')} клієнтів і довіру.` },
      ],
      deadline: 2,
      fallback: 'gradual',
      advice: { option: 'gradual', text: 'Довше, зате люди навіть не помітять.' },
    },
    (option) => {
      if (option !== 'night') return void (merger.until = ctx.week + GRADUAL_WEEKS);
      payCost(ctx, 'Перенесення рахунків за одну ніч', ACC.itCost, once);
      state.merger = null;
      if (!ctx.rng.chance(NIGHT_RISK)) return ctx.log('Ніч минула спокійно: всі рахунки на місці, банк один', 'success');
      ctx.emit<ClientsGainedEvent>({ type: BankEvents.clientsGained, count: -lost, payroll: false });
      ctx.emit<PanicShockEvent>({ type: BankEvents.panicShock, delta: 0.08 });
      ctx.state.adjustReputation(-0.06);
      ctx.log('Уранці картки не працювали. Черги, новини, вибачення', 'critical');
    },
  );
}
