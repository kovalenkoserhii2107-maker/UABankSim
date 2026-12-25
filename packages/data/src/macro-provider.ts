/**
 * Макроекономіка тижня за історичними рядами.
 *
 * Ринкові ставки, яких НБУ не встановлює, виводяться з облікової. Банки
 * переглядають їх із запізненням, тому тут беруть середню облікову ставку за
 * останні місяці: навесні 2022-го ринок ще жив за старими цінами, а після
 * червневого стрибка підтягувався до них до зими.
 */

import { WEEKS_IN_MONTH, type GameCalendar, type MacroProvider, type MacroState } from '@uabanksim/core';
import * as series from './series.ts';
import type { IsoDate, Point, Step } from './series.ts';

/** Дата як дріб року. Ігровий тиждень — чверть місяця. */
function instant(year: number, month: number, fraction: number): number {
  return year * 12 + (month - 1) + fraction;
}

function parse(date: IsoDate): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  // День 24 лютого має потрапити в четвертий тиждень, тож рахуємо за довжиною місяця.
  return instant(year, month, (day - 1) / new Date(Date.UTC(year, month, 0)).getUTCDate());
}

function stepAt(rows: readonly Step[], at: number): number {
  let value = (rows[0] as Step).value;
  for (const row of rows) {
    if (parse(row.from) > at) break;
    value = row.value;
  }
  return value;
}

function pointAt(rows: readonly Point[], at: number): number {
  let low = rows[0] as Point;
  for (const high of rows) {
    const to = parse(high.from);
    if (to > at) {
      if (high.jump || high === low) return low.value;
      const from = parse(low.from);
      return low.value + ((high.value - low.value) * (at - from)) / (to - from);
    }
    low = high;
  }
  return low.value;
}

/** Рішення діє з тижня, у якому його ухвалено: беремо кінець тижня. */
const endOfWeek = (week: number, calendar: GameCalendar): number => {
  const date = calendar.dateAt(week);
  return instant(date.year, date.month, date.weekOfMonth / WEEKS_IN_MONTH - 0.001);
};

const LAG_MONTHS = 6;

export class HistoricalMacroProvider implements MacroProvider {
  at(week: number, calendar: GameCalendar): MacroState {
    const now = endOfWeek(week, calendar);
    const percent = (rows: readonly Step[]): number => stepAt(rows, now) / 100;

    const keyRate = percent(series.KEY_RATE);
    let lagged = 0;
    for (let i = 0; i < LAG_MONTHS; i += 1) lagged += stepAt(series.KEY_RATE, now - i) / 100 / LAG_MONTHS;

    const stress = pointAt(series.STRESS, now);
    const usd = pointAt(series.USD, now);
    return {
      keyRate,
      inflation: pointAt(series.INFLATION, now) / 100,
      fx: { USD: usd, EUR: usd * pointAt(series.EUR_USD, now) },
      // У кризу банки доплачують за пасив, але все одно лишаються нижче облікової.
      depositRate: 0.015 + lagged * 0.65 + stress * 0.025,
      depositRateUsd: pointAt(series.DEPOSIT_USD, now) / 100,
      nostroRateUsd: pointAt(series.NOSTRO_USD, now) / 100,
      retailLoanRate: 0.24 + lagged * 0.9 + stress * 0.05,
      corporateLoanRate: 0.05 + lagged * 0.85 + stress * 0.02,
      certificateRate: Math.max(0.01, keyRate - 0.015),
      bondYield: 0.015 + lagged * 0.9 + stress * 0.01,
      reserveRequirement: percent(series.RESERVE_UAH),
      reserveRequirementFx: percent(series.RESERVE_FX),
      profitTaxRate: percent(series.PROFIT_TAX),
      stress,
      blackout: pointAt(series.BLACKOUT, now),
      marketSize: pointAt(series.MARKET_SIZE, now),
      interchange: percent(series.INTERCHANGE),
      cashless: pointAt(series.CASHLESS, now),
      forbearance: now >= parse(series.FORBEARANCE.from) && now < parse(series.FORBEARANCE.to),
    };
  }
}

/** Новини, що припадають саме на цей ігровий тиждень. */
export function headlinesAt(week: number, calendar: GameCalendar): readonly string[] {
  const end = endOfWeek(week, calendar);
  const start = week === 0 ? end - 1 / WEEKS_IN_MONTH : endOfWeek(week - 1, calendar);
  return series.HEADLINES.filter(({ on }) => parse(on) > start && parse(on) <= end).map((h) => h.text);
}

/** Незмінний ринок — для тестів. */
export class SteadyMacroProvider implements MacroProvider {
  readonly #macro: MacroState;

  constructor(overrides: Partial<MacroState> = {}) {
    this.#macro = {
      keyRate: 0.13,
      inflation: 0.08,
      fx: { USD: 27, EUR: 31 },
      depositRate: 0.1,
      depositRateUsd: 0.02,
      nostroRateUsd: 0.015,
      retailLoanRate: 0.36,
      corporateLoanRate: 0.16,
      certificateRate: 0.115,
      bondYield: 0.135,
      reserveRequirement: 0.05,
      reserveRequirementFx: 0.1,
      profitTaxRate: 0.18,
      stress: 0.1,
      blackout: 0,
      marketSize: 1,
      interchange: 0.012,
      cashless: 1,
      forbearance: false,
      ...overrides,
    };
  }

  at(): MacroState {
    return this.#macro;
  }
}
