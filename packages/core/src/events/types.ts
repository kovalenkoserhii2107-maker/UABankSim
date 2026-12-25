/**
 * Каталог подій ядра.
 *
 * Тут описані лише ті події, які породжує сам рушій (фази такту, закриття
 * періодів, дії регулятора). Продуктові модулі оголошують власні події у своїх
 * пакетах і публікують їх у ту саму шину — ядро про них не знає і знати не має.
 */

import type { GameDate } from '../time/calendar.ts';
import type { SimEvent } from './bus.ts';

/** Імена подій ядра. Використовуйте константи, а не рядкові літерали. */
export const CoreEvents = {
  weekBegin: 'core:week-begin',
  weekMain: 'core:week-main',
  weekAccrual: 'core:week-accrual',
  weekTreasury: 'core:week-treasury',
  weekEnd: 'core:week-end',
  monthEnd: 'core:month-end',
  quarterEnd: 'core:quarter-end',
  yearEnd: 'core:year-end',
  macroUpdated: 'core:macro-updated',
} as const;

export interface WeekEvent extends SimEvent {
  readonly type:
    | typeof CoreEvents.weekBegin
    | typeof CoreEvents.weekMain
    | typeof CoreEvents.weekAccrual
    | typeof CoreEvents.weekTreasury
    | typeof CoreEvents.weekEnd;
  readonly date: GameDate;
}

export interface PeriodEvent extends SimEvent {
  readonly type: typeof CoreEvents.monthEnd | typeof CoreEvents.quarterEnd | typeof CoreEvents.yearEnd;
  readonly date: GameDate;
}

/** Макроекономіка тижня — ринок, у якому працює банк. Усі ставки — частки одиниці. */
export interface MacroState {
  /** Облікова ставка НБУ. */
  readonly keyRate: number;
  /** Річна інфляція. */
  readonly inflation: number;
  /** Офіційний курс, гривень за одиницю валюти. */
  readonly fx: Readonly<Record<'USD' | 'EUR', number>>;
  /** Середня ринкова ставка за гривневими строковими вкладами населення. */
  readonly depositRate: number;
  /** Те саме для вкладів у доларах. */
  readonly depositRateUsd: number;
  /** Середня ринкова ставка за кредитами готівкою. */
  readonly retailLoanRate: number;
  /** Середня ставка за кредитами бізнесу. */
  readonly corporateLoanRate: number;
  /** Скільки приносить долар на коррахунку в іноземному банку. */
  readonly nostroRateUsd: number;
  readonly certificateRate: number;
  readonly bondYield: number;
  /** Норматив обов'язкових резервів за гривневими коштами на вимогу. */
  readonly reserveRequirement: number;
  /** Те саме за коштами в іноземній валюті. */
  readonly reserveRequirementFx: number;
  readonly profitTaxRate: number;
  /** 0 — спокійний ринок, 1 — гострий етап кризи. */
  readonly stress: number;
  /** Частка часу без електрики, 0..1. */
  readonly blackout: number;
  /** Номінальний розмір ринку відносно 2021 року. */
  readonly marketSize: number;
  /** Частка кожної покупки, яку банк магазину віддає банкові покупця. */
  readonly interchange: number;
  /** Звичка платити карткою в магазині відносно 2021 року. */
  readonly cashless: number;
  /** НБУ тимчасово не карає за порушення нормативів (воєнний стан). */
  readonly forbearance: boolean;
}

export interface MacroUpdatedEvent extends SimEvent {
  readonly type: typeof CoreEvents.macroUpdated;
  readonly date: GameDate;
  readonly macro: MacroState;
  readonly previous: MacroState;
}
