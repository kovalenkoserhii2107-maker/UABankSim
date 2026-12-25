/**
 * Корпоративний бізнес: кредитний комітет, розрахункові рахунки, зарплатні
 * проєкти.
 *
 * Протилежність роздробу: тут кожен клієнт має ім'я, а кожне рішення — підпис
 * голови правління. Маржа низька, суми великі, і один дефолт може зіпсувати рік.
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
  describePercent,
  max,
  min,
  mln,
  money,
  ratio,
  scale,
  subtract,
  sum,
  toMln,
  weeklyInterest,
  zero,
  type Currency,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { merchantBalances } from './acquiring.ts';
import { businessPoints } from './network.ts';
import { complianceProfile } from './regulator.ts';
import { boldest } from './rivals.ts';
import { stressMultiplier } from './lending.ts';
import { BankEvents, clamp, payCost, writeOff, type ClientsGainedEvent, type ConfidenceEvent } from './shared.ts';

export type Rating = 'A' | 'B' | 'C' | 'D';

/** Імовірність дефолту за рік і надбавка до ринкової ставки. */
export const RATINGS: Readonly<Record<Rating, { readonly pd: number; readonly spread: number; readonly note: string }>> = {
  A: { pd: 0.006, spread: -0.015, note: 'дуже надійний' },
  B: { pd: 0.022, spread: 0, note: 'надійний' },
  C: { pd: 0.06, spread: 0.03, note: 'помірний ризик' },
  D: { pd: 0.16, spread: 0.07, note: 'високий ризик' },
};
const ORDER: readonly Rating[] = ['A', 'B', 'C', 'D'];

export interface CorporateLoan {
  readonly id: number;
  readonly name: string;
  readonly sector: string;
  readonly currency: Exclude<Currency, 'EUR'>;
  readonly granted: Money;
  readonly rating: Rating;
  pd: number;
  rate: number;
  /** Частка боргу, покрита заставою. */
  readonly collateral: number;
  principal: Money;
  accrued: Money;
  left: number;
  stage: 1 | 2 | 3;
  restructured: boolean;
  /** Скільки тижнів триває стягнення застави. */
  recovering: number;
  /** Відклали рішення про дефолт — чекаємо на справу. */
  pending: boolean;
}

export interface CorporateState {
  loans: CorporateLoan[];
  nextId: number;
  /** Щоб та сама компанія не прийшла двічі поспіль. */
  readonly recentNames: string[];
}

interface Applicant {
  readonly name: string;
  readonly sector: string;
  readonly exporter: boolean;
  readonly amount: Money;
  readonly shown: Rating;
  readonly actual: Rating;
  readonly collateral: number;
  readonly weeks: number;
  readonly rate: number;
  readonly currency: CorporateLoan['currency'];
}

/** Вигадані компанії. */
const COMPANIES: readonly (readonly [name: string, sector: string, exporter?: 'export'])[] = [
  ['Агрохолдинг «Степовий лан»', 'зерно', 'export'], ['Елеватор «Золота Балка»', 'зберігання зерна'],
  ['ОЕЗ «Соняшна олія»', 'олія на експорт', 'export'], ['Птахофабрика «Гайдамацька»', 'птахівництво'],
  ['Цукровий завод «Крутоярський»', 'цукор'], ['Молокозавод «Вранішнє»', 'молочна продукція'],
  ['Завод «Дніпропрокат»', 'металопрокат', 'export'], ['«Карпатський меблевий комбінат»', 'меблі', 'export'],
  ['Мережа «Сусіди Маркет»', 'продуктовий рітейл'], ['Аптеки «Доброго здоров’я»', 'фармрітейл'],
  ['Девелопер «Новий Квартал»', 'житлове будівництво'], ['«Бетон-Моноліт»', 'будматеріали'],
  ['Логістика «Чумацький шлях»', 'перевезення'], ['«Поліський ліс»', 'деревообробка', 'export'],
  ['ІТ-компанія «Криниця Софт»', 'розробка ПЗ', 'export'], ['Готелі «Прикарпаття»', 'туризм'],
  ['АЗС «Магістраль»', 'пальне'], ['«Вінтехмаш»', 'машинобудування'],
  ['Броварня «Стара Застава»', 'напої'], ['«ТеплоКомунЕнерго»', 'теплопостачання'],
  ['Текстиль «Ткаля»', 'пошиття одягу', 'export'], ['«Южний термінал»', 'портова логістика', 'export'],
  ['Клініки «Родинний лікар»', 'медицина'], ['Паркан-Сервіс', 'металоконструкції'],
];

const SLICE = 'corporate';
const RECOVERY_WEEKS = 32;

export const corporateState = (view: Pick<SimView, 'state'>): CorporateState => view.state.slice<CorporateState>(SLICE);

export const inUah = (view: Pick<SimView, 'macro'>, amount: Money): Money =>
  amount.currency === 'UAH' ? amount : convert(amount, 'UAH', view.macro.fx[amount.currency]);

export const corporatePortfolio = (view: Pick<SimView, 'state' | 'macro'>): Money =>
  sum(corporateState(view).loans.map((l) => inUah(view, l.principal)));

/** Резерв, якого вимагає модель, за одним кредитом. */
export function loanAllowance(loan: CorporateLoan, stress: number): number {
  const unsecured = 1 - loan.collateral * 0.8;
  if (loan.stage === 3) return unsecured;
  const pd = Math.min(1, loan.pd * stressMultiplier(stress));
  return loan.stage === 2 ? Math.max(0.2, pd) * unsecured + 0.05 : pd * unsecured;
}

/** Залишки на рахунках бізнесу, до яких прямує банк, млн грн. */
export function targetBusinessBalances(view: Pick<SimView, 'state' | 'macro'>): number {
  const { state, macro } = view;
  const trust = clamp(state.reputation / 0.6, 0.1, 1.4);
  const base = businessPoints(view) * 32 * macro.marketSize * trust * (1 - macro.stress * 0.35);
  const borrowers = corporateState(view).loans.filter((l) => l.stage === 1).map((l) => toMln(inUah(view, l.granted)) * 0.12);
  return base * complianceProfile(view).inflow + borrowers.reduce((a, b) => a + b, 0) + merchantBalances(view);
}

/** Комісія за обслуговування бізнесу, частка залишків на місяць. */
export const businessFeeRate = (view: Pick<SimView, 'state'>): number => 0.008 * complianceProfile(view).fees;

export function createCorporate(): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network', 'regulator'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<CorporateState>(SLICE, { loans: [], nextId: 1, recentNames: [] });

      ctx.bus.on(CoreEvents.weekMain, () => {
        repay(ctx, state);
        watchDefaults(ctx, state);
        recover(ctx, state);
        moveBalances(ctx);
        meetClients(ctx, state);
      });

      ctx.bus.on(CoreEvents.weekAccrual, () => {
        for (const loan of state.loans) {
          if (loan.stage === 3) continue;
          const interest = weeklyInterest(loan.principal, loan.rate);
          loan.accrued = add(loan.accrued, interest);
          recognise(ctx, 'Нарахування відсотків за кредитами бізнесу', loan.currency, interest, ACC.accruedCorporateInterest);
        }
      }, { priority: PRIORITY.accrual });

      ctx.bus.on(CoreEvents.monthEnd, () => {
        for (const loan of state.loans) {
          const account = loan.currency === 'UAH' ? ACC.nostroNbu : ACC.nostroBanks;
          ctx.post(`Сплата відсотків: ${loan.name}`, debit(account, loan.accrued), credit(ACC.accruedCorporateInterest, loan.accrued));
          loan.accrued = zero(loan.currency);
        }
        const fees = scale(ctx.journal.balance(ACC.currentAccountsCorporate), businessFeeRate(ctx));
        ctx.post('Комісії за обслуговування бізнесу', debit(ACC.nostroNbu, fees), credit(ACC.feeIncomeRko, fees));
      }, { priority: PRIORITY.accrual });

      ctx.bus.on(BankEvents.directedLoan, () => directedLoan(ctx, state));

      ctx.contributeToRatios(() => {
        const debts = state.loans.map((l) => inUah(ctx, l.principal));
        return {
          nonPerformingLoans: sum(debts.filter((_, i) => state.loans[i]?.stage === 3)),
          largestExposure: debts.reduce((top, d) => max(top, d), zero()),
          requiredAllowance: sum(state.loans.map((l) => scale(inUah(ctx, l.principal), loanAllowance(l, ctx.macro.stress)))),
          stressedOutflow: scale(ctx.journal.balance(ACC.currentAccountsCorporate), 0.5),
        };
      });
    },
  };
}

function recognise(ctx: SimContext, narrative: string, currency: CorporateLoan['currency'], amount: Money, account: string): void {
  if (amount.minor <= 0) return;
  if (currency === 'UAH') ctx.post(narrative, debit(account, amount), credit(ACC.interestIncomeCorporate, amount));
  else ctx.postFxResult(narrative, { currency, amount, account, resultAccount: ACC.interestIncomeCorporate, kind: 'income' });
}

const settle = (loan: Pick<CorporateLoan, 'currency'>): string => (loan.currency === 'UAH' ? ACC.nostroNbu : ACC.nostroBanks);

function repay(ctx: SimContext, state: CorporateState): void {
  for (const loan of state.loans) {
    if (loan.stage === 3) continue;
    const amount = scale(loan.principal, 1 / Math.max(1, loan.left));
    loan.left = Math.max(1, loan.left - 1);
    loan.principal = subtract(loan.principal, amount);
    ctx.post(`Погашення кредиту: ${loan.name}`, debit(settle(loan), amount), credit(ACC.loansCorporate, amount));
  }
  state.loans = state.loans.filter((l) => l.principal.minor > 0);
}

/** Раз на тиждень доля кожного позичальника вирішується окремо. */
function watchDefaults(ctx: SimContext, state: CorporateState): void {
  for (const loan of state.loans) {
    if (loan.stage === 3 || loan.pending) continue;
    if (!ctx.rng.chance((loan.pd / WEEKS_IN_YEAR) * stressMultiplier(ctx.macro.stress))) continue;
    if (loan.restructured) {
      declareDefault(ctx, loan);
      continue;
    }
    loan.pending = true;
    loan.stage = 2;
    const debt = inUah(ctx, loan.principal);
    ctx.openCase(
      {
        kind: 'restructuring',
        area: 'corporate',
        from: 'Департамент проблемних активів',
        title: `${loan.name} не може платити за графіком`,
        body:
          'Власник просить розтягнути кредит на пів року й знизити ставку на 3 п.п. ' +
          'Можна дати час і сподіватись, а можна одразу стягувати заставу — тоді борг стане проблемним сьогодні.',
        facts: [
          ['Борг', describeMoney(debt)],
          ['Застава покриває', `${Math.round(loan.collateral * 100)}% боргу`],
          ['Частка від капіталу банку', `${Math.round(ratio(debt, ctx.equity()) * 100)}%`],
        ],
        options: [
          { id: 'restructure', label: 'Реструктуризувати', hint: 'Борг лишається живим, резерв зросте. Другої відстрочки вже не буде.' },
          { id: 'foreclose', label: 'Стягувати заставу', hint: 'Збиток видно одразу, частину грошей повернемо за 8 місяців.' },
        ],
        deadline: 2,
        fallback: 'foreclose',
        advice:
          loan.collateral < 0.8
            ? { option: 'restructure', text: 'Застава слабка: живий боржник поверне більше, ніж суд.' }
            : { option: 'foreclose', text: 'Застава добра. Краще забрати її, поки є що забирати.' },
      },
      (option) => {
        loan.pending = false;
        if (option !== 'restructure') return declareDefault(ctx, loan);
        loan.restructured = true;
        loan.left += WEEKS_IN_YEAR / 2;
        loan.rate = Math.max(0.01, loan.rate - 0.03);
        loan.pd = Math.max(0.12, loan.pd * 2);
        ctx.log(`${loan.name}: кредит реструктуризовано`, 'info');
      },
    );
  }
}

function declareDefault(ctx: SimContext, loan: CorporateLoan): void {
  loan.stage = 3;
  loan.pending = false;
  ctx.log(`Дефолт: ${loan.name}, борг ${describeMoney(inUah(ctx, loan.principal))}`, 'critical');
}

/** Застава продається частинами; що не повернулось наприкінці — списується. */
function recover(ctx: SimContext, state: CorporateState): void {
  for (const loan of state.loans) {
    if (loan.stage !== 3) continue;
    loan.recovering += 1;
    const amount = min(scale(loan.principal, (loan.collateral * 0.85) / Math.max(1, RECOVERY_WEEKS - loan.recovering + 1)), loan.principal);
    loan.principal = subtract(loan.principal, amount);
    ctx.post(`Продаж застави: ${loan.name}`, debit(settle(loan), amount), credit(ACC.loansCorporate, amount));
    if (loan.recovering < RECOVERY_WEEKS) continue;
    const rate = loan.currency === 'UAH' ? 1 : ctx.macro.fx[loan.currency];
    writeOff(ctx, `Списання боргу: ${loan.name}`, ACC.loansCorporate, loan.principal, rate);
    loan.principal = zero(loan.currency);
  }
  state.loans = state.loans.filter((l) => l.principal.minor > 0);
}

function moveBalances(ctx: SimContext): void {
  const balance = ctx.journal.balance(ACC.currentAccountsCorporate);
  const target = mln(targetBusinessBalances(ctx) * ctx.rng.lognormalFactor(0.08));
  const change = scale(subtract(target, balance), 0.1);
  if (change.minor > 0) {
    ctx.post('Надходження на рахунки бізнесу', debit(ACC.nostroNbu, change), credit(ACC.currentAccountsCorporate, change));
  } else {
    const out = scale(change, -1);
    ctx.post('Платежі з рахунків бізнесу', debit(ACC.currentAccountsCorporate, out), credit(ACC.nostroNbu, out));
  }
}

// --- Кредитний комітет --------------------------------------------------------

function meetClients(ctx: SimContext, state: CorporateState): void {
  const points = businessPoints(ctx);
  const interest = clamp(ctx.state.reputation / 0.6, 0.2, 1.3) * (1 - ctx.macro.stress * 0.5) * complianceProfile(ctx).inflow;
  if (ctx.rng.chance(clamp((0.05 + points * 0.045) * interest, 0, 0.45))) {
    creditCommittee(ctx, state, drawApplicant(ctx, state), false);
  }
  if (ctx.rng.chance(clamp((0.012 + points * 0.006) * interest, 0, 0.06))) payrollProject(ctx, state);
}

function pickCompany(ctx: SimContext, state: CorporateState): (typeof COMPANIES)[number] {
  const busy = new Set([...state.recentNames, ...state.loans.map((l) => l.name)]);
  const free = COMPANIES.filter(([name]) => !busy.has(name));
  const company = ctx.rng.pick(free.length > 0 ? free : COMPANIES);
  state.recentNames.push(company[0]);
  if (state.recentNames.length > 8) state.recentNames.shift();
  return company;
}

function drawApplicant(ctx: SimContext, state: CorporateState): Applicant {
  const [name, sector, trade] = pickCompany(ctx, state);
  // Скільки просять — залежить від розміру банку: до малого не йде гігант.
  const capital = Math.max(20, toMln(ctx.equity()));
  const wanted = clamp(capital * 0.09 * ctx.rng.lognormalFactor(0.65), 4, capital * 0.34);
  // Хороші клієнти йдуть до банків, яким довіряють.
  const quality = ctx.rng.next() + (0.55 - ctx.state.reputation) * 0.5;
  const actual: Rating = quality < 0.18 ? 'A' : quality < 0.58 ? 'B' : quality < 0.88 ? 'C' : 'D';
  // Фінзвітність прикрашають частіше, ніж псують.
  const roll = ctx.rng.next();
  const shift = roll < 0.66 ? 0 : roll < 0.92 ? -1 : 1;
  const shown = ORDER[clamp(ORDER.indexOf(actual) + shift, 0, 3)] as Rating;
  const exporter = trade === 'export' && ctx.rng.chance(0.5);
  const currency = exporter ? 'USD' : 'UAH';
  const base = exporter ? 0.055 + ctx.macro.depositRateUsd * 0.5 : ctx.macro.corporateLoanRate;
  return {
    name, sector, exporter, shown, actual, currency,
    amount: exporter
      ? money(Math.round((wanted / ctx.macro.fx.USD) * 10) / 10 * 1e6, 'USD')
      : mln(Math.round(wanted)),
    collateral: Math.round(ctx.rng.uniform(0.35, 1.1) * 20) / 20,
    weeks: ctx.rng.int(3, 9) * 12,
    rate: base + RATINGS[shown].spread * (exporter ? 0.6 : 1),
  };
}

function creditCommittee(ctx: SimContext, state: CorporateState, a: Applicant, checked: boolean): void {
  const amount = inUah(ctx, a.amount);
  const share = ratio(amount, ctx.equity());
  const rating = checked ? a.actual : a.shown;
  const issue = (collateral: number): void => grant(ctx, state, a, collateral);
  const cost = mln(0.2 * ctx.macro.marketSize);
  const advice = adviseLoan(ctx, a, rating, share, checked);

  ctx.openCase(
    {
      kind: 'credit-committee',
      area: 'corporate',
      from: 'Кредитний комітет',
      title: `${a.name} просить ${describeMoney(a.amount)}`,
      body: checked
        ? `Аудитори перевірили звітність. Справжній рейтинг — ${rating}, ${RATINGS[rating].note}.`
        : `Галузь: ${a.sector}. ${a.exporter ? 'Виручка в доларах, тому й кредит просять у доларах. ' : ''}` +
          'Рейтинг пораховано за звітністю, яку подав сам клієнт.',
      facts: [
        ['Рейтинг', `${rating} — ${RATINGS[rating].note}`],
        ['Ставка', `${describePercent(a.rate)}${a.currency === 'USD' ? ' у доларах' : ''}`],
        ['Строк', `${a.weeks / 4} міс.`],
        ['Застава', `${Math.round(a.collateral * 100)}% суми`],
        ['Частка від капіталу', `${Math.round(share * 100)}% (межа Н7 — 25%)`],
      ],
      options: [
        { id: 'approve', label: 'Видати', hint: `Очікувані збитки за рік: ${describeMoney(scale(amount, RATINGS[rating].pd * (1 - a.collateral * 0.8)))}` },
        ...(a.collateral < 1 ? [{ id: 'secure', label: 'Лише з більшою заставою', hint: 'Застава зросте до 110%, але клієнт може піти.' }] : []),
        ...(checked ? [] : [{ id: 'audit', label: 'Перевірити звітність', hint: `Коштує ${describeMoney(cost)} і тиждень часу. Покаже справжній рейтинг.` }]),
        { id: 'reject', label: 'Відмовити', hint: 'Ні ризику, ні доходу.' },
      ],
      deadline: 2,
      fallback: 'reject',
      advice,
    },
    (option, how) => {
      if (option === 'approve') return issue(a.collateral);
      if (option === 'secure') {
        // Слабкому клієнту нікуди йти — тому згода теж є сигналом.
        const stays = ctx.rng.chance(a.actual === 'A' ? 0.35 : a.actual === 'B' ? 0.55 : 0.8);
        if (stays) return issue(1.1);
        return ctx.log(`${a.name}: умови не влаштували, кредит узяли в іншому банку`, 'info');
      }
      if (option === 'audit') {
        payCost(ctx, 'Перевірка звітності позичальника', ACC.occupancyCost, cost);
        return creditCommittee(ctx, state, a, true);
      }
      if (how === 'timeout') ctx.log(`${a.name}: не дочекались відповіді комітету`, 'info');
    },
  );
}

function adviseLoan(ctx: SimContext, a: Applicant, rating: Rating, share: number, checked: boolean): { option: string; text: string } {
  const ratios = ctx.ratios();
  if (share > 0.24) return { option: 'reject', text: 'Завелика сума для нашого капіталу: одна невдача — і Н7 з Н2 порушені.' };
  if (ratios.h2 < 0.13) return { option: 'reject', text: 'Капіталу обмаль. Кожен новий кредит тисне на Н2.' };
  if (ratios.lcr < 1.15) return { option: 'reject', text: 'Ліквідності впритул, зараз не час роздавати гроші.' };
  if (rating === 'D') return { option: 'reject', text: 'За такого ризику ставка не покриває втрат.' };
  if (!checked && share > 0.05) return { option: 'audit', text: 'Сума помітна. Перевірка дешевша за помилку.' };
  if (rating === 'C' && a.collateral < 0.7) return { option: 'secure', text: 'Клієнт середній — нехай додасть заставу.' };
  return { option: 'approve', text: 'Ризик і дохід збалансовані, можна видавати.' };
}

function grant(ctx: SimContext, state: CorporateState, a: Applicant, collateral: number): void {
  state.loans.push({
    id: state.nextId++,
    name: a.name,
    sector: a.sector,
    currency: a.currency,
    granted: a.amount,
    rating: a.shown,
    pd: RATINGS[a.actual].pd,
    rate: a.rate,
    collateral,
    principal: a.amount,
    accrued: zero(a.currency),
    left: a.weeks,
    stage: 1,
    restructured: false,
    recovering: 0,
    pending: false,
  });
  ctx.post(`Видача кредиту: ${a.name}`, debit(ACC.loansCorporate, a.amount), credit(settle(a), a.amount));
  ctx.log(`Видано ${describeMoney(a.amount)}: ${a.name}`, 'success');
}

/** "Свій" позичальник акціонера: гроші підуть, а повернення — як пощастить. */
function directedLoan(ctx: SimContext, state: CorporateState): void {
  const [name, sector] = pickCompany(ctx, state);
  const amount = mln(Math.round(clamp(toMln(ctx.equity()) * 0.12, 5, 400)));
  const confidence = (delta: number): void => ctx.emit<ConfidenceEvent>({ type: BankEvents.confidence, delta });
  ctx.openCase(
    {
      kind: 'directed-loan',
      area: 'corporate',
      from: 'Член наглядової ради, неофіційно',
      title: `«Допоможіть хорошій людині»: ${name}`,
      body: 'Прохання надійшло телефоном. Застави майже немає, звітність торішня, зате власник дружить із вашим акціонером.',
      facts: [['Сума', describeMoney(amount)], ['Ставка', 'на 4 п.п. нижча за ринок'], ['Застава', '15% суми']],
      options: [
        { id: 'grant', label: 'Видати', hint: 'Рада оцінить. НБУ таке теж помічає.' },
        { id: 'refuse', label: 'Відмовити', hint: 'Довіра ради просяде, зате спатимете спокійно.' },
      ],
      deadline: 2,
      fallback: 'refuse',
      advice: { option: 'refuse', text: 'Під такі кредити банки й закривали у 2014-му.' },
    },
    (option) => {
      if (option !== 'grant') return confidence(-7);
      confidence(10);
      ctx.state.adjustRegulatorAttention(14);
      grant(ctx, state, {
        name, sector, exporter: false, amount, shown: 'C', actual: 'D', collateral: 0.15, weeks: 72, currency: 'UAH',
        rate: Math.max(0.01, ctx.macro.corporateLoanRate - 0.04),
      }, 0.15);
      const loan = state.loans[state.loans.length - 1];
      if (loan) loan.pd = 0.4;
    },
  );
}

// --- Зарплатні проєкти ---------------------------------------------------------

function payrollProject(ctx: SimContext, state: CorporateState): void {
  const [name, sector] = pickCompany(ctx, state);
  const people = Math.round(300 * ctx.rng.lognormalFactor(0.9) * (1 + businessPoints(ctx) * 0.5)) + 100;
  const cost = money(people * 650 * ctx.macro.marketSize);
  ctx.openCase(
    {
      kind: 'payroll',
      area: 'corporate',
      from: 'Департамент корпоративних продажів',
      title: `${name} готова перевести зарплати до нас`,
      body:
        `Компанія (${sector}) обирає банк для зарплатного проєкту. Картки випускаємо коштом банку, ` +
        'зате отримуємо людей із підтвердженим доходом: їхні залишки безкоштовні, а кредити — найбезпечніші.',
      facts: [['Працівників', people.toLocaleString('uk-UA')], ['Випуск карток і банкомат', describeMoney(cost)]],
      options: [
        { id: 'accept', label: 'Взяти проєкт', hint: 'Клієнти прийдуть одразу.' },
        { id: 'decline', label: 'Відмовитись', hint: `Компанія піде до конкурента: ${boldest(ctx)?.title ?? 'охочих вистачає'}.` },
      ],
      deadline: 2,
      fallback: 'decline',
      advice: { option: 'accept', text: 'Окупиться менш ніж за рік навіть без кредитів.' },
    },
    (option) => {
      if (option !== 'accept') return;
      payCost(ctx, `Запуск зарплатного проєкту: ${name}`, ACC.itCost, cost);
      ctx.emit<ClientsGainedEvent>({ type: BankEvents.clientsGained, count: people, payroll: true });
      ctx.log(`Зарплатний проєкт: +${people.toLocaleString('uk-UA')} клієнтів`, 'success');
    },
  );
}
