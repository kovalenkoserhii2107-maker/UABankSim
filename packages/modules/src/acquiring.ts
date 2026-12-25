/**
 * Еквайринг: термінали в магазинах.
 *
 * Магазин віддає частку кожної покупки, та більшість із неї йде далі: банкові,
 * чия картка в покупця (інтерчейндж), платіжній системі й процесингу. Банкові з
 * терміналом лишаються соті частки відсотка. Дві речі роблять із них гроші:
 * власний процесинг і власні клієнти — коли платять вашою карткою у вашому
 * терміналі, ділитись ні з ким.
 */

import {
  ACC,
  CoreEvents,
  WEEKS_IN_MONTH,
  WEEKS_IN_YEAR,
  credit,
  debit,
  describeMoney,
  mln,
  money,
  numberParam,
  scale,
  toMln,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { trustFactor } from './demand.ts';
import { depositsState } from './deposits.ts';
import { businessPoints } from './network.ts';
import { hasProject } from './projects.ts';
import { complianceProfile } from './regulator.ts';
import { BankEvents, atPrices, clamp, payCost, spendable, type ClientsGainedEvent, type PanicShockEvent } from './shared.ts';

/** Мережа магазинів із власним договором. */
export interface Chain {
  readonly id: number;
  readonly name: string;
  readonly terminals: number;
  /** Комісія за договором; змінити її можна лише на переговорах. */
  fee: number;
  /** Тижнів до кінця договору. */
  left: number;
}

/** Рух грошей за останній місяць, грн. */
export interface AcquiringMonth {
  readonly turnover: number;
  readonly fees: number;
  readonly rent: number;
  readonly interchange: number;
  readonly scheme: number;
  readonly processing: number;
  readonly upkeep: number;
  readonly team: number;
}

export interface AcquiringState {
  launched: boolean;
  /** Чи ставимо нові термінали. */
  growing: boolean;
  /** Надбавка до ринкової комісії. */
  markup: number;
  /** Місячна оренда термінала в цінах 2021 року, грн. */
  rent: number;
  /** Термінали в малих магазинах. */
  shops: number;
  /** Повернені термінали на складі. */
  spare: number;
  chains: Chain[];
  /** Чотири останні тижні. */
  readonly weeks: AcquiringMonth[];
  readonly recentNames: string[];
  nextId: number;
}

const SLICE = 'acquiring';

/** Частка комісії, що йде Visa й Mastercard. */
export const SCHEME_FEE = 0.003;
/** Що ринок лишає собі понад платежі іншим, на малих магазинах. */
const MARKET_MARGIN = 0.0065;
/** Місячний оборот термінала, грн у цінах 2021 року. */
const SHOP_TURNOVER = 110_000;
const CHAIN_TURNOVER = 400_000;
const TERMINAL_USD = 250;
/** Зв'язок, стрічка й заміна зламаних, грн на місяць у цінах 2021 року. */
const UPKEEP = 95;
/** Яка частка тижневої виручки чекає на рахунку. */
const SETTLED = 0.5;
export const USUAL_RENT = 150;
/** Сертифікація й інтеграція, млн грн у цінах 2021 року. */
const LAUNCH = 2;
/** Команда, грн на місяць у цінах 2021 року. */
const TEAM = 70_000;
export const CONTRACT_WEEKS = WEEKS_IN_YEAR;

const CHAINS = [
  'Супермаркети «Сусіди Маркет»', 'Аптеки «Доброго здоров’я»', 'АЗС «Магістраль»', 'Кав’ярні «Друга чашка»', 'Будмаркети «Дім і сад»',
  'Кінотеатри «Ракурс»', 'Піцерії «Тітка Клара»', 'Електроніка «Вольтик»', 'Дитячі крамниці «Жирафа»', 'Книгарні «Розворот»', 'Взуття «Крок»', 'Косметика «Мальва»',
] as const;

export const acquiringState = (view: Pick<SimView, 'state'>): AcquiringState => view.state.slice<AcquiringState>(SLICE);
export const chainTerminals = (view: Pick<SimView, 'state'>): number => acquiringState(view).chains.reduce((a, c) => a + c.terminals, 0);
export const terminalCount = (view: Pick<SimView, 'state'>): number => acquiringState(view).shops + chainTerminals(view);

type View = Pick<SimView, 'state' | 'macro'>;

// --- Ціна однієї покупки ---------------------------------------------------------------

/** Частка покупок у ваших терміналах, за які платять вашою ж карткою. */
export function ownCards(view: View): number {
  const { clients } = depositsState(view);
  return clients / (clients + 2_000_000);
}

export const processingFee = (view: View): number => (hasProject(view, 'processing') ? 0.0005 : 0.0022);
/** Що банк віддає з кожної гривні, якщо картка чужа. */
export const foreignCardCost = (view: View): number => view.macro.interchange + SCHEME_FEE + processingFee(view);
/** Те саме в середньому: зі своїх карток інтерчейндж і платіжна система нічого не беруть. */
export const averageCost = (view: View): number => (view.macro.interchange + SCHEME_FEE) * (1 - ownCards(view)) + processingFee(view);
export const marketFee = (view: View): number => view.macro.interchange + SCHEME_FEE + MARKET_MARGIN;
export const shopFee = (view: View, markup = acquiringState(view).markup): number => Math.max(0.004, marketFee(view) + markup);

/** Скільки покупок доходить до термінала: звичка платити карткою, криза, зв'язок без світла. */
const activity = ({ macro }: View): number => macro.cashless * macro.marketSize * (1 - macro.stress * 0.2) * (1 - macro.blackout * 0.35);
/** Дешева оренда приваблює й тих, хто майже не торгує. */
const liveliness = (rent: number): number => clamp(0.86 + (rent / USUAL_RENT) * 0.14, 0.86, 1.15);

export const terminalPrice = (view: View): number => TERMINAL_USD * view.macro.fx.USD;
export const launchAcquiringCost = (view: View): Money => atPrices(view, mln(LAUNCH));

// --- Магазини ------------------------------------------------------------------------------

export interface ShopOffer {
  readonly fee: number;
  /** Скільки малих магазинів погодиться на такі умови. */
  readonly shops: number;
  /** Що лишає один термінал за місяць, грн. */
  readonly monthly: number;
  /** Виручка, що лежить на рахунку однієї крамниці, грн. */
  readonly balance: number;
  /** За скільки місяців окупиться термінал; `null` — ніколи. */
  readonly payback: number | null;
}

/** Крамниці, до яких дотягуються менеджери відділень і чиї власники вже знають банк. */
const merchantReach = (view: View): number => businessPoints(view) * 420 + depositsState(view).clients * 0.007;

export function shopOffer(view: View, markup: number, rent: number): ShopOffer {
  const fee = shopFee(view, markup);
  const reach = merchantReach(view);
  const price = Math.pow(marketFee(view) / fee, 2.2) * Math.exp((USUAL_RENT - rent) / 420);
  const shops = Math.round(reach * trustFactor(view) * complianceProfile(view).inflow * view.macro.cashless * price);
  const turnover = SHOP_TURNOVER * liveliness(rent) * activity(view);
  const monthly = turnover * (fee - averageCost(view)) + (rent - UPKEEP) * view.macro.marketSize;
  return { fee, shops, monthly, balance: (turnover / WEEKS_IN_MONTH) * SETTLED, payback: monthly > 0 ? terminalPrice(view) / monthly : null };
}

// --- Мережі --------------------------------------------------------------------------------

export const chainTurnover = (view: View, terminals: number): number => terminals * CHAIN_TURNOVER * activity(view);
/** Заробіток на мережі за місяць, грн. */
export const chainProfit = (view: View, chain: Pick<Chain, 'terminals' | 'fee'>): number =>
  chainTurnover(view, chain.terminals) * (chain.fee - averageCost(view)) - chain.terminals * UPKEEP * view.macro.marketSize;

/** Гроші, що магазини лишають на рахунках до розрахунків із постачальниками, млн грн. */
export function merchantBalances(view: View): number {
  if (!view.state.hasSlice(SLICE)) return 0;
  const { shops, rent } = acquiringState(view);
  const monthly = shops * SHOP_TURNOVER * liveliness(rent) * activity(view) + chainTurnover(view, chainTerminals(view)) * 0.4;
  return (monthly / WEEKS_IN_MONTH / 1e6) * SETTLED;
}

// --- Підсумок ------------------------------------------------------------------------------

export function lastMonth(view: Pick<SimView, 'state'>): AcquiringMonth & { readonly profit: number } {
  const total = (key: keyof AcquiringMonth): number => acquiringState(view).weeks.reduce((a, w) => a + w[key], 0);
  const month = {
    turnover: total('turnover'), fees: total('fees'), rent: total('rent'), interchange: total('interchange'),
    scheme: total('scheme'), processing: total('processing'), upkeep: total('upkeep'), team: total('team'),
  };
  return { ...month, profit: month.fees + month.rent - month.interchange - month.scheme - month.processing - month.upkeep - month.team };
}

// --- Модуль --------------------------------------------------------------------------------

export function createAcquiring(): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network', 'projects', 'deposits', 'regulator'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<AcquiringState>(SLICE, {
        launched: false, growing: false, markup: 0, rent: USUAL_RENT, shops: 0, spare: 0, chains: [], weeks: [], recentNames: [], nextId: 1,
      });

      ctx.registerCommand({
        type: 'acquiring.launch',
        area: 'corporate',
        check: () => {
          if (state.launched) return 'Термінали вже працюють';
          const cost = launchAcquiringCost(ctx);
          return spendable(ctx).minor < cost.minor ? `Бракує вільних коштів: потрібно ${describeMoney(cost)}` : null;
        },
        run: () => {
          payCost(ctx, 'Запуск еквайрингу: сертифікація в платіжних системах', ACC.itCost, launchAcquiringCost(ctx));
          state.launched = true;
          state.growing = true;
          ctx.log('Ваші термінали з’являться в магазинах уже цього тижня', 'success');
        },
      });
      ctx.registerCommand({
        type: 'acquiring.grow',
        area: 'corporate',
        check: () => (state.launched ? null : 'Спершу запустіть еквайринг'),
        run: (params) => void (state.growing = params['on'] === true),
      });
      ctx.registerCommand({ type: 'acquiring.markup', area: 'corporate', run: (params) => void (state.markup = numberParam(params, 'value', -0.01, 0.015)) });
      ctx.registerCommand({ type: 'acquiring.rent', area: 'corporate', run: (params) => void (state.rent = numberParam(params, 'value', 0, 500)) });

      ctx.bus.on(CoreEvents.weekMain, () => {
        if (!state.launched) return;
        placeTerminals(ctx, state);
        serve(ctx, state);
        for (const chain of state.chains) chain.left -= 1;
        const due = state.chains.find((c) => c.left <= 0);
        if (due) renew(ctx, state, due);
        else if (ctx.rng.chance(clamp(0.02 + businessPoints(ctx) * 0.008, 0, 0.09) * (1 - ctx.macro.stress * 0.7))) tender(ctx, state);
        trouble(ctx, state);
      });
    },
  };
}

/** Спершу роздаємо термінали зі складу, потім купуємо нові. Скільки вдалось — стільки й ставимо. */
function supply(ctx: SimContext, state: AcquiringState, wanted: number): number {
  const reused = Math.min(state.spare, wanted);
  const affordable = Math.floor((toMln(spendable(ctx)) * 1e6 * 0.05) / terminalPrice(ctx));
  const bought = Math.min(wanted - reused, affordable);
  if (bought > 0) {
    const cost = money(bought * terminalPrice(ctx));
    payCost(ctx, 'Купівля терміналів', ACC.fixedAssets, cost);
  }
  state.spare -= reused;
  return reused + bought;
}

function placeTerminals(ctx: SimContext, state: AcquiringState): void {
  const { shops: target } = shopOffer(ctx, state.markup, state.rent);
  // Частина крамниць закривається щотижня, у кризу — більше.
  const closed = Math.round(state.shops * (0.003 + ctx.macro.stress * 0.005));
  const leaving = Math.round(Math.max(0, state.shops - closed - target) * 0.05);
  state.shops -= closed + leaving;
  state.spare += closed + leaving;
  if (!state.growing) return;
  const willing = Math.round(Math.max(0, target - state.shops) * 0.06 * ctx.rng.lognormalFactor(0.25));
  const placed = supply(ctx, state, willing);
  state.shops += placed;
  // Власник крамниці зазвичай заводить і картку.
  if (placed > 0) ctx.emit<ClientsGainedEvent>({ type: BankEvents.clientsGained, count: placed, payroll: false });
}

/** Тиждень покупок: комісія магазинів і все, що з неї треба віддати. */
function serve(ctx: SimContext, state: AcquiringState): void {
  const { macro } = ctx;
  const share = (1 / WEEKS_IN_MONTH) * ctx.rng.lognormalFactor(0.04);
  const small = state.shops * SHOP_TURNOVER * liveliness(state.rent) * activity(ctx) * share;
  const chains = state.chains.map((c) => chainTurnover(ctx, c.terminals) * share);
  const turnover = small + chains.reduce((a, b) => a + b, 0);
  const foreign = turnover * (1 - ownCards(ctx));
  const count = terminalCount(ctx);
  const week: AcquiringMonth = {
    turnover,
    fees: small * shopFee(ctx) + chains.reduce((a, t, i) => a + t * (state.chains[i]?.fee ?? 0), 0),
    rent: (state.shops * state.rent * macro.marketSize) / WEEKS_IN_MONTH,
    interchange: foreign * macro.interchange,
    scheme: foreign * SCHEME_FEE,
    processing: turnover * processingFee(ctx),
    upkeep: (count * UPKEEP * macro.marketSize) / WEEKS_IN_MONTH,
    team: (TEAM * macro.marketSize) / WEEKS_IN_MONTH,
  };
  const book = (narrative: string, amount: number, income: boolean, account: string): void => {
    const sum = money(amount);
    ctx.post(narrative, ...(income ? [debit(ACC.nostroNbu, sum), credit(account, sum)] : [debit(account, sum), credit(ACC.nostroNbu, sum)]));
  };
  book('Комісія магазинів за оплату карткою', week.fees, true, ACC.feeIncomeCards);
  book('Оренда терміналів', week.rent, true, ACC.feeIncomeCards);
  book('Інтерчейндж банкам покупців', week.interchange, false, ACC.cardFeesPaid);
  book('Комісія платіжних систем', week.scheme, false, ACC.cardFeesPaid);
  book('Процесинг оплат у магазинах', week.processing, false, ACC.itCost);
  book('Зв’язок і обслуговування терміналів', week.upkeep, false, ACC.itCost);
  book('Команда еквайрингу', week.team, false, ACC.staffCost);
  state.weeks.push(week);
  if (state.weeks.length > WEEKS_IN_MONTH) state.weeks.shift();
}

// --- Мережі: тендер і поновлення -------------------------------------------------------------

const describeFee = (fee: number): string => `${(fee * 100).toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const perMonth = (hryvnias: number): string => `${hryvnias < 0 ? 'мінус ' : ''}${describeMoney(money(Math.abs(hryvnias)))} за місяць`;

function tender(ctx: SimContext, state: AcquiringState): void {
  const busy = new Set([...state.recentNames, ...state.chains.map((c) => c.name)]);
  const free = CHAINS.filter((name) => !busy.has(name));
  if (free.length === 0 || ctx.openCases.some((c) => c.kind === 'chain-tender')) return;
  const name = ctx.rng.pick(free);
  state.recentNames.push(name);
  if (state.recentNames.length > 4) state.recentNames.shift();

  const reach = merchantReach(ctx);
  const terminals = Math.round(clamp(reach * ctx.rng.uniform(0.1, 0.3), 25, 1500) / 5) * 5;
  const base = foreignCardCost(ctx);
  const [sharp, fair] = [base + 0.0008, base + 0.0032];
  const needed = Math.max(0, terminals - state.spare);
  const equipment = money(needed * terminalPrice(ctx));
  const profit = (fee: number): number => chainProfit(ctx, { terminals, fee });
  const trust = clamp(ctx.state.reputation / 0.6, 0.3, 1.25);
  const chance = { sharp: clamp(0.8 * trust, 0, 0.95), fair: clamp(0.42 * trust, 0, 0.7) };
  const affordable = equipment.minor < spendable(ctx).minor * 0.1;
  const earns = (fee: number): boolean => profit(fee) * 18 > toMln(equipment) * 1e6;

  ctx.openCase(
    {
      kind: 'chain-tender',
      area: 'corporate',
      from: name,
      title: `${name}: потрібен банк для кас`,
      body: 'Мережа ставить термінали одного банку на рік. Торгуються за соті частки відсотка, бо за місяць через каси проходять мільйони.',
      facts: [
        ['Термінали', String(terminals)],
        ['Оборот', perMonth(chainTurnover(ctx, terminals))],
        ['Обладнання', describeMoney(equipment)],
        ['Ваші витрати', describeFee(averageCost(ctx))],
      ],
      options: [
        { id: 'sharp', label: `Запропонувати ${describeFee(sharp)}`, hint: `Шанс ${Math.round(chance.sharp * 100)}%. Лишиться ${perMonth(profit(sharp))}.` },
        { id: 'fair', label: `Запропонувати ${describeFee(fair)}`, hint: `Шанс ${Math.round(chance.fair * 100)}%. Лишиться ${perMonth(profit(fair))}.` },
        { id: 'pass', label: 'Не брати участі', hint: 'Обладнання купувати не доведеться.' },
      ],
      deadline: 2,
      fallback: 'pass',
      advice: !affordable
        ? { option: 'pass', text: 'Обладнання з’їсть надто багато вільних грошей.' }
        : earns(sharp)
          ? { option: 'sharp', text: 'Навіть за такої ціни каси окупляться, а виручка мережі лежатиме в нас.' }
          : earns(fair)
            ? { option: 'fair', text: 'Дешевше нам не вигідно. Не погодяться — не шкода.' }
            : { option: 'pass', text: 'На цих касах ми працювали б задарма.' },
    },
    (option) => {
      if (option !== 'sharp' && option !== 'fair') return;
      if (!ctx.rng.chance(chance[option])) return ctx.log(`${name}: обрали інший банк`, 'info');
      if (spendable(ctx).minor < equipment.minor) return ctx.log(`${name}: на термінали забракло грошей`, 'warning');
      state.spare = Math.max(0, state.spare - (terminals - needed));
      payCost(ctx, 'Купівля терміналів', ACC.fixedAssets, equipment);
      state.chains.push({ id: state.nextId++, name, terminals, fee: option === 'sharp' ? sharp : fair, left: CONTRACT_WEEKS });
      ctx.log(`${name}: тепер на касах ваші термінали`, 'success');
    },
  );
}

function leave(ctx: SimContext, state: AcquiringState, chain: Chain, reason: string): void {
  state.chains = state.chains.filter((c) => c !== chain);
  state.spare += chain.terminals;
  ctx.log(`${chain.name}: ${reason}`, 'warning');
}

function renew(ctx: SimContext, state: AcquiringState, chain: Chain): void {
  chain.left = CONTRACT_WEEKS;
  const base = foreignCardCost(ctx);
  const lower = Math.min(chain.fee, base + 0.0006);
  // Що далі ціна від ринкової, то охочіше йдуть.
  const stays = clamp(0.75 - (chain.fee - lower) * 90, 0.1, 0.75);
  const now = chainProfit(ctx, chain);
  const then = chainProfit(ctx, { ...chain, fee: lower });
  ctx.openCase(
    {
      kind: 'chain-renewal',
      area: 'corporate',
      from: chain.name,
      title: `${chain.name}: рік минув, просять дешевше`,
      body: 'Договір закінчується. На столі в директора мережі вже лежить пропозиція іншого банку.',
      facts: [
        ['Платять вам', describeFee(chain.fee)],
        ['Просять', describeFee(lower)],
        ['Ваші витрати', describeFee(averageCost(ctx))],
      ],
      options: [
        { id: 'cut', label: `Погодитись на ${describeFee(lower)}`, hint: `Лишиться ${perMonth(then)} замість ${perMonth(now)}.` },
        { id: 'hold', label: 'Лишити стару ціну', hint: `Шанс, що залишаться, ${Math.round(stays * 100)}%. Підуть — термінали повернуться на склад.` },
      ],
      deadline: 2,
      fallback: 'hold',
      advice: then > now * stays ? { option: 'cut', text: 'Краще менше, ніж порожні каси.' } : { option: 'hold', text: 'За таку ціну хай шукають іншого.' },
    },
    (option) => {
      if (option === 'cut') chain.fee = lower;
      else if (!ctx.rng.chance(stays)) leave(ctx, state, chain, 'пішли до іншого банку');
    },
  );
}

// --- Неприємності ------------------------------------------------------------------------------

function trouble(ctx: SimContext, state: AcquiringState): void {
  const size = clamp(state.shops / 900, 0, 1);
  const inflow = complianceProfile(ctx).inflow;
  if (ctx.rng.chance(0.012 * size * (inflow > 1 ? 3 : inflow < 1 ? 0 : 1))) return miscoding(ctx);
  if (ctx.rng.chance(0.011 * size)) chargeback(ctx);
}

/** Сума, помітна для банку такого розміру. */
const sizable = (ctx: SimContext, base: number, share: number): Money => atPrices(ctx, mln(Math.round((base + toMln(ctx.equity()) * share) * 10) / 10));

function miscoding(ctx: SimContext): void {
  const income = sizable(ctx, 0.5, 0.003);
  ctx.openCase(
    {
      kind: 'miscoding',
      area: 'risk',
      from: 'Фінмоніторинг',
      title: 'Квітковий кіоск продає троянди опівночі, по сорок тисяч',
      body: 'Чеки йдуть щохвилини, середня сума — як за весільний букет. Схоже, під вивіскою квітів хтось приймає ставки для нелегального казино.',
      facts: [['Комісія, якщо мовчати', describeMoney(income)], ['Увага НБУ', `${Math.round(ctx.state.regulatorAttention)} зі 100`]],
      options: [
        { id: 'cut', label: 'Відключити й повідомити НБУ', hint: 'Мінус один клієнт, плюс спокійний сон.' },
        { id: 'look', label: 'Троянди як троянди', hint: `${describeMoney(income)} комісії зараз. НБУ такі схеми шукає навмисно.` },
      ],
      deadline: 1,
      fallback: 'look',
      advice: { option: 'cut', text: 'За такі квіти банки прощались із ліцензією.' },
    },
    (option) => {
      if (option === 'cut') return ctx.state.adjustRegulatorAttention(-4);
      ctx.post('Комісія квіткового кіоску', debit(ACC.nostroNbu, income), credit(ACC.feeIncomeCards, income));
      ctx.state.adjustRegulatorAttention(26);
      if (!ctx.rng.chance(0.4)) return;
      ctx.state.adjustReputation(-0.04);
      ctx.log('Журналісти показали, чиї термінали приймали ставки для казино', 'critical');
    },
  );
}

function chargeback(ctx: SimContext): void {
  const debt = sizable(ctx, 0.4, 0.002);
  ctx.openCase(
    {
      kind: 'chargeback',
      area: 'corporate',
      from: 'Відділ повернень',
      title: 'Турагенція зібрала гроші на відпустки й зникла',
      body: 'Люди платили картками через ваш термінал. Тепер їхні банки вимагають гроші назад, а за правилами платіжних систем відповідає той, чий термінал.',
      facts: [['Вимагають повернути', describeMoney(debt)]],
      options: [
        { id: 'pay', label: 'Повернути одразу', hint: `${describeMoney(debt)}, і про вас скажуть добре слово.` },
        { id: 'fight', label: 'Оскаржити', hint: 'Приблизно в чотирьох випадках із десяти платити не доведеться. Інакше — у півтора раза більше.' },
      ],
      deadline: 2,
      fallback: 'pay',
      advice: { option: 'pay', text: 'Сперечатися дорожче, ніж заплатити: люди лишились без відпустки.' },
    },
    (option) => {
      if (option === 'fight') {
        ctx.state.adjustReputation(-0.015);
        if (ctx.rng.chance(0.4)) return ctx.log('Повернення за турагенцію оскаржено', 'success');
        return payCost(ctx, 'Повернення покупцям і штраф платіжної системи', ACC.otherLoss, scale(debt, 1.5));
      }
      payCost(ctx, 'Повернення покупцям за зниклу турагенцію', ACC.otherLoss, debt);
      ctx.state.adjustReputation(0.008);
      ctx.emit<PanicShockEvent>({ type: BankEvents.panicShock, delta: -0.02 });
    },
  );
}
