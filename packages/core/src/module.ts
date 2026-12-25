/**
 * Контракт модуля.
 *
 * Ядро вміє рахувати час, вести Головну книгу, розносити події, приймати команди
 * й відкривати справи. Усе інше — модулі. Правила для кожного:
 *
 *   1. Гроші рухаються лише через `ctx.post(...)`.
 *   2. Модуль змінює тільки власний зріз стану. Чужий — читає через експортовані
 *      чисті функції, а вплинути на сусіда може подією або командою.
 *   3. Випадковість — тільки з `ctx.rng`, інакше збереження не відтвориться.
 */

import type { CaseResolution, CaseSpec, OpenCase } from './cases.ts';
import type { Command, CommandResult, CommandSpec } from './commands.ts';
import type { EventBus, SimEvent } from './events/bus.ts';
import type { MacroState } from './events/types.ts';
import type { Journal, JournalEntry, Posting } from './ledger/journal.ts';
import type { IncomeStatement, PrudentialRatios } from './ledger/reports.ts';
import type { Currency, Money } from './money.ts';
import type { GameOutcome, SimulationState } from './state.ts';
import type { GameCalendar, GameDate } from './time/calendar.ts';
import type { Rng } from './util/rng.ts';

/** Внесок модуля у нормативи: те, чого не видно із сальдо рахунків. */
export interface RatioContribution {
  readonly nonPerformingLoans?: Money;
  /** Очікуваний відплив коштів за 30 днів у стресі — знаменник LCR. */
  readonly stressedOutflow?: Money;
  /** Найбільша заборгованість одного контрагента — чисельник Н7. */
  readonly largestExposure?: Money;
  /** Скільки резерву вимагає модель очікуваних збитків. */
  readonly requiredAllowance?: Money;
}

export type LogSeverity = 'info' | 'warning' | 'critical' | 'success';

export interface LogRecord {
  readonly week: number;
  readonly source: string;
  readonly severity: LogSeverity;
  readonly message: string;
}

/** Читання показників банку. Нічого не змінює. */
export interface SimView {
  readonly journal: Journal;
  readonly calendar: GameCalendar;
  readonly state: SimulationState;
  readonly week: number;
  readonly date: GameDate;
  readonly macro: MacroState;
  ratios(): PrudentialRatios;
  /** Фінрезультат за останні `weeks` тижнів. */
  incomeOver(weeks: number): IncomeStatement;
  /** Фінрезультат з початку фінансового року. */
  incomeToDate(): IncomeStatement;
  /** Капітал банку, включно з незакритим результатом періоду. */
  equity(): Money;
}

export interface SimContext extends SimView {
  readonly bus: EventBus;
  readonly rng: Rng;
  /** Проводка від імені модуля. Нульові рядки відкидаються; порожня не проводиться. */
  post(narrative: string, ...postings: readonly Posting[]): JournalEntry | null;
  /**
   * Дохід або витрата у валюті: валютна нога йде через позицію 3800, гривнева —
   * через 3801, а результат завжди визнається в гривні за курсом дня.
   */
  postFxResult(
    narrative: string,
    options: {
      readonly currency: Exclude<Currency, 'UAH'>;
      readonly amount: Money;
      readonly account: string;
      readonly resultAccount: string;
      readonly kind: 'income' | 'expense';
    },
  ): void;
  emit<E extends SimEvent>(event: E): void;
  log(message: string, severity?: LogSeverity): void;
  contributeToRatios(contribution: () => RatioContribution): void;
  registerCommand(spec: CommandSpec): void;
  dispatch(command: Command): CommandResult;
  openCase(spec: CaseSpec, resolve: CaseResolution): void;
  /** Питання відпало саме: справа зникає без рішення й без запису в стрічці. */
  withdrawCases(kind: string, actor: string): void;
  readonly openCases: readonly OpenCase[];
  gameOver(outcome: Omit<GameOutcome, 'week'>): void;
}

export interface SimModule {
  /** Ідентифікатор: джерело проводок і потік випадковості. */
  readonly id: string;
  readonly dependsOn?: readonly string[];
  /** Підписки, команди, стартовий стан. Викликається один раз до першого такту. */
  setup(ctx: SimContext): void;
}
