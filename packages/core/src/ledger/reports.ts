/**
 * Звітність: баланс, фінансовий результат, нормативи НБУ.
 *
 * Жодна цифра тут не зберігається окремо — усе виводиться з Головної книги.
 * Якщо механіка не сформувала проводку, у звіті її не буде: гра не може
 * "намалювати" показник.
 */

import { add, fromMinor, max, ratio, scale, subtract, sum, zero, type Currency, type Money } from '../money.ts';
import { ACC, CHART_OF_ACCOUNTS } from './accounts.ts';
import type { Journal } from './journal.ts';

/** Скільки гривень за одиницю валюти. */
export type FxRates = ReadonlyMap<Currency, number>;

export const UAH_ONLY: FxRates = new Map<Currency, number>([['UAH', 1]]);

// --- Баланс -----------------------------------------------------------------

export interface BalanceSheet {
  readonly assetLines: ReadonlyMap<string, Money>;
  readonly liabilityLines: ReadonlyMap<string, Money>;
  readonly equityLines: ReadonlyMap<string, Money>;
  readonly totalAssets: Money;
  readonly totalLiabilities: Money;
  /** Капітал, включно з незакритим результатом поточного року. */
  readonly totalEquity: Money;
}

export function buildBalanceSheet(journal: Journal, rates: FxRates = UAH_ONLY): BalanceSheet {
  const lines = { asset: new Map<string, Money>(), liability: new Map<string, Money>(), equity: new Map<string, Money>() };
  let result = 0;
  for (const def of CHART_OF_ACCOUNTS) {
    const balance = journal.balanceIn(def.code, 'UAH', rates);
    if (balance.minor === 0) continue;
    const signed = def.contra ? -balance.minor : balance.minor;
    if (def.kind === 'income') result += signed;
    else if (def.kind === 'expense') result -= signed;
    else {
      const target = lines[def.kind];
      target.set(def.reportLine, add(target.get(def.reportLine) ?? zero(), fromMinor(signed, 'UAH')));
    }
  }
  // Результат року ще лежить на рахунках 6/7 класу, але це вже капітал банку.
  if (result !== 0) lines.equity.set('resultOfPeriod', fromMinor(result, 'UAH'));
  // Після переоцінки обидві ноги валютної позиції гасять одна одну.
  if (lines.asset.get('fxPosition')?.minor === 0) lines.asset.delete('fxPosition');
  return {
    assetLines: lines.asset,
    liabilityLines: lines.liability,
    equityLines: lines.equity,
    totalAssets: sum([...lines.asset.values()]),
    totalLiabilities: sum([...lines.liability.values()]),
    totalEquity: sum([...lines.equity.values()]),
  };
}

// --- Фінансовий результат ---------------------------------------------------

/** Обороти за статтями доходів і витрат (`Journal.flows()` або різниця двох). */
export type PnlFlows = ReadonlyMap<string, number>;

export interface IncomeStatement {
  readonly weeks: number;
  readonly interestIncome: Money;
  readonly interestExpense: Money;
  readonly netInterestIncome: Money;
  readonly feeIncome: Money;
  /** Комісії, віддані іншим банкам і платіжним системам. */
  readonly feeExpense: Money;
  readonly netFeeIncome: Money;
  readonly tradingResult: Money;
  readonly operatingIncome: Money;
  readonly staffCost: Money;
  readonly occupancyCost: Money;
  readonly itCost: Money;
  readonly marketingCost: Money;
  readonly cashLogisticsCost: Money;
  readonly depreciation: Money;
  readonly totalOperatingCost: Money;
  /** Відрахування в резерви мінус їх розформування. */
  readonly provisionCharge: Money;
  readonly penalties: Money;
  readonly otherLoss: Money;
  readonly profitBeforeTax: Money;
  readonly tax: Money;
  readonly netProfit: Money;
  /** Витрати до доходів. Нескінченність, якщо доходу немає. */
  readonly costIncomeRatio: number;
}

export function flowsBetween(from: PnlFlows, to: PnlFlows): PnlFlows {
  const result = new Map<string, number>();
  for (const [line, value] of to) result.set(line, value - (from.get(line) ?? 0));
  return result;
}

export function buildIncomeStatement(flows: PnlFlows, weeks: number): IncomeStatement {
  const at = (line: string): Money => fromMinor(flows.get(line) ?? 0, 'UAH');
  const netInterestIncome = subtract(at('interestIncome'), at('interestExpense'));
  const netFeeIncome = subtract(at('feeIncome'), at('feeExpense'));
  const operatingIncome = sum([netInterestIncome, netFeeIncome, at('tradingResult')]);
  const totalOperatingCost = sum(
    ['staffCost', 'occupancyCost', 'itCost', 'marketingCost', 'cashLogisticsCost', 'depreciation'].map(at),
  );
  const provisionCharge = subtract(at('provisionCharge'), at('provisionRelease'));
  const profitBeforeTax = subtract(
    operatingIncome,
    sum([totalOperatingCost, provisionCharge, at('penalties'), at('otherLoss')]),
  );
  return {
    weeks,
    interestIncome: at('interestIncome'),
    interestExpense: at('interestExpense'),
    netInterestIncome,
    feeIncome: at('feeIncome'),
    feeExpense: at('feeExpense'),
    netFeeIncome,
    tradingResult: at('tradingResult'),
    operatingIncome,
    staffCost: at('staffCost'),
    occupancyCost: at('occupancyCost'),
    itCost: at('itCost'),
    marketingCost: at('marketingCost'),
    cashLogisticsCost: at('cashLogisticsCost'),
    depreciation: at('depreciation'),
    totalOperatingCost,
    provisionCharge,
    penalties: at('penalties'),
    otherLoss: at('otherLoss'),
    profitBeforeTax,
    tax: at('incomeTax'),
    netProfit: subtract(profitBeforeTax, at('incomeTax')),
    costIncomeRatio:
      operatingIncome.minor > 0 ? totalOperatingCost.minor / operatingIncome.minor : Number.POSITIVE_INFINITY,
  };
}

// --- Нормативи --------------------------------------------------------------

/**
 * Спрощені вимоги НБУ. Реальні інструкції складніші й змінювались; тут — ті, що
 * створюють для гравця різні обмеження, без дублювання.
 */
export const RATIO_LIMITS = {
  /** Н1 — мінімальний регулятивний капітал, млн грн. */
  h1MinCapitalMln: 200,
  /** Н2 — капітал до активів, зважених на ризик. */
  h2Min: 0.1,
  /**
   * Нижче третини мінімального Н2 банк визнають неплатоспроможним
   * (ст. 76 Закону "Про банки і банківську діяльність").
   */
  h2Insolvent: 0.1 / 3,
  /** Н7 — найбільший борг одного контрагента до капіталу. */
  h7Max: 0.25,
  /** LCR — ліквідні активи до відпливу коштів за 30 днів стресу. */
  lcrMin: 1,
  /** Ліміт відкритої валютної позиції до капіталу, в обидва боки. */
  fxPositionMax: 0.1,
} as const;

/** Ваги ризику. Незабезпечена роздрібка важча за корпоратив під заставу. */
export const RISK_WEIGHTS: Readonly<Record<string, number>> = {
  [ACC.cashInTransit]: 0.2,
  [ACC.nostroBanks]: 0.2,
  [ACC.interbankPlaced]: 0.2,
  [ACC.loansCorporate]: 1,
  [ACC.loansRetailCash]: 1.25,
  [ACC.loansRetailCards]: 1.25,
  // Застава полегшує вагу: квартира надійніша за машину, машина — за обіцянку.
  [ACC.loansRetailCars]: 0.9,
  [ACC.loansRetailHomes]: 0.5,
  [ACC.fixedAssets]: 1,
};

export interface RatioInputs {
  readonly nonPerformingLoans: Money;
  readonly stressedOutflow: Money;
  readonly largestExposure: Money;
  readonly requiredAllowance: Money;
}

export type RatioCode = 'H1' | 'H2' | 'H7' | 'LCR' | 'FX';

export interface RatioBreach {
  readonly code: RatioCode;
  readonly message: string;
}

export interface PrudentialRatios {
  readonly regulatoryCapital: Money;
  readonly riskWeightedAssets: Money;
  readonly h2: number;
  readonly h7: number;
  readonly lcr: number;
  readonly liquidAssets: Money;
  readonly stressedOutflow: Money;
  /** Відкрита валютна позиція в гривні: плюс — довга, мінус — коротка. */
  readonly fxPosition: Money;
  /** Та сама позиція до капіталу. */
  readonly fxPositionRatio: number;
  readonly grossLoans: Money;
  readonly nonPerformingLoans: Money;
  readonly nplRatio: number;
  readonly allowance: Money;
  /** Скільки резерву вимагає модель — різниця з фактичним і є "дірою". */
  readonly requiredAllowance: Money;
  readonly breaches: readonly RatioBreach[];
}

export function buildPrudentialRatios(journal: Journal, inputs: RatioInputs, rates: FxRates): PrudentialRatios {
  const at = (code: string): Money => journal.balanceIn(code, 'UAH', rates);
  const capital = buildBalanceSheet(journal, rates).totalEquity;
  const allowance = at(ACC.loanLossAllowance);

  // Резерв і знос зменшують ризикову базу: зважуємо чисту вартість.
  const weighted = sum(Object.entries(RISK_WEIGHTS).map(([code, weight]) => scale(at(code), weight)));
  const riskWeightedAssets = max(zero(), subtract(weighted, add(allowance, at(ACC.accumulatedDepreciation))));

  const grossLoans = sum([at(ACC.loansRetailCash), at(ACC.loansRetailCards), at(ACC.loansRetailCars), at(ACC.loansRetailHomes), at(ACC.loansCorporate)]);
  const liquidAssets = sum([
    at(ACC.cashVault),
    at(ACC.nostroNbu),
    at(ACC.nostroBanks),
    at(ACC.nbuCertificates),
    // ОВДП можна закласти або продати, але зі знижкою.
    scale(at(ACC.governmentBonds), 0.9),
  ]);

  // Довга позиція в доларі — кредитове сальдо 3800, тобто від'ємне для активу.
  const fxPosition = sum(
    (['USD', 'EUR'] as const).map((currency) => {
      const position = journal.balance(ACC.fxPosition, currency);
      return fromMinor(Math.round(-position.minor * (rates.get(currency) ?? 0)), 'UAH');
    }),
  );

  const infinite = Number.POSITIVE_INFINITY;
  const positive = capital.minor > 0;
  const h2 = riskWeightedAssets.minor > 0 ? ratio(capital, riskWeightedAssets) : positive ? infinite : -infinite;
  const h7 = positive ? ratio(inputs.largestExposure, capital) : infinite;
  const lcr = inputs.stressedOutflow.minor > 0 ? ratio(liquidAssets, inputs.stressedOutflow) : infinite;
  const fxPositionRatio = positive ? ratio(fxPosition, capital) : fxPosition.minor === 0 ? 0 : infinite;

  const breaches: RatioBreach[] = [];
  if (capital.minor < RATIO_LIMITS.h1MinCapitalMln * 1e8) {
    breaches.push({ code: 'H1', message: `Капітал нижчий за ${RATIO_LIMITS.h1MinCapitalMln} млн ₴` });
  }
  if (h2 < RATIO_LIMITS.h2Min) breaches.push({ code: 'H2', message: 'Капіталу замало для взятих ризиків (Н2)' });
  if (h7 > RATIO_LIMITS.h7Max) breaches.push({ code: 'H7', message: 'Завеликий ризик на одного позичальника (Н7)' });
  if (lcr < RATIO_LIMITS.lcrMin) breaches.push({ code: 'LCR', message: 'Замало ліквідних активів (LCR)' });
  if (Math.abs(fxPositionRatio) > RATIO_LIMITS.fxPositionMax) {
    breaches.push({ code: 'FX', message: 'Перевищено ліміт відкритої валютної позиції' });
  }

  return {
    regulatoryCapital: capital,
    riskWeightedAssets,
    h2,
    h7,
    lcr,
    liquidAssets,
    stressedOutflow: inputs.stressedOutflow,
    fxPosition,
    fxPositionRatio,
    grossLoans,
    nonPerformingLoans: inputs.nonPerformingLoans,
    nplRatio: ratio(inputs.nonPerformingLoans, grossLoans),
    allowance,
    requiredAllowance: inputs.requiredAllowance,
    breaches,
  };
}

/** Назви статей живуть поруч із їх визначенням — консоль і веб не розходяться. */
export const REPORT_LINE_TITLES: Readonly<Record<string, string>> = {
  cash: 'Готівка в касах',
  nostroNbu: 'Коррахунок в НБУ',
  mandatoryReserves: 'Обов’язкові резерви',
  securities: 'Депсертифікати НБУ та ОВДП',
  nostroBanks: 'Валюта на коррахунках у банках',
  interbankPlaced: 'Міжбанк розміщений',
  loansRetail: 'Кредити населенню',
  loansCorporate: 'Кредити бізнесу',
  loanLossAllowance: 'Резерв під знецінення кредитів',
  accruedIncome: 'Нараховані доходи',
  fixedAssets: 'Основні засоби',
  otherAssets: 'Інші активи',
  fxPosition: 'Валютна позиція',
  currentAccountsRetail: 'Поточні рахунки населення',
  termDepositsRetail: 'Строкові вклади населення',
  currentAccountsCorporate: 'Рахунки бізнесу',
  termDepositsCorporate: 'Строкові кошти бізнесу',
  interbankTaken: 'Міжбанк залучений',
  nbuRefinancing: 'Рефінансування НБУ',
  accruedExpense: 'Нараховані витрати',
  payroll: 'Заборгованість із зарплати',
  otherLiabilities: 'Затримані платежі та інше',
  shareCapital: 'Статутний капітал',
  retainedEarnings: 'Прибуток (збиток) минулих років',
  currentYearResult: 'Результат закритого року',
  resultOfPeriod: 'Результат поточного року',
};

export function reportLineTitle(line: string): string {
  return REPORT_LINE_TITLES[line] ?? line;
}
