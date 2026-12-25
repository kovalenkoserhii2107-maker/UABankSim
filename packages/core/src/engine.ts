/**
 * Рушій симуляції.
 *
 * Такт (тиждень) виконується строго фазами:
 *
 *   1. макро і `week-begin`  — ринок, регулятор, прострочені справи;
 *   2. `week-main`           — бізнес: продажі, видачі, зняття;
 *   3. `week-accrual`        — відсотки;
 *   4. `month-end`           — зарплати, резерви, податок (раз на 4 тижні);
 *   5. `week-treasury`       — казначейство закриває розрив за підсумками всього;
 *   6. `week-end`, `quarter-end`, `year-end` — нормативи, борд, закриття року.
 *
 * Місяць закривається до казначейства навмисно: зарплата й податки — такий самий
 * платіж, як і зняття вкладу, і гроші на них треба знайти того ж тижня.
 */

import type { CaseResolution, CaseSpec, OpenCase } from './cases.ts';
import type { Area, Command, CommandResult, CommandSpec, LoggedCommand } from './commands.ts';
import { EventBus, type SimEvent } from './events/bus.ts';
import { CoreEvents, type MacroState, type MacroUpdatedEvent, type PeriodEvent, type WeekEvent } from './events/types.ts';
import { ACC } from './ledger/accounts.ts';
import { Journal, credit, debit } from './ledger/journal.ts';
import {
  buildBalanceSheet,
  buildIncomeStatement,
  buildPrudentialRatios,
  flowsBetween,
  type BalanceSheet,
  type FxRates,
  type IncomeStatement,
  type PnlFlows,
  type PrudentialRatios,
} from './ledger/reports.ts';
import { convert, max, sum, zero, type Currency, type Money } from './money.ts';
import type { LogRecord, RatioContribution, SimContext, SimModule, SimView } from './module.ts';
import { SimulationState, type SimulationStateInit } from './state.ts';
import { GameCalendar, type GameDate } from './time/calendar.ts';
import { Rng } from './util/rng.ts';

export interface MacroProvider {
  at(week: number, calendar: GameCalendar): MacroState;
}

export interface SimulationOptions {
  readonly seed: number;
  readonly startYear: number;
  readonly startMonth?: number;
  readonly macro: MacroProvider;
  readonly state: SimulationStateInit;
  readonly modules: readonly SimModule[];
  readonly logLimit?: number;
}

/** Тип команди, якою вирішуються справи. */
export const RESOLVE_CASE = 'case.resolve';
/** Доручити напрям заступнику або забрати його назад. */
export const DELEGATE = 'area.delegate';

interface PendingCase {
  readonly view: OpenCase;
  readonly resolve: CaseResolution;
}

export class Simulation implements SimView {
  readonly bus = new EventBus();
  readonly journal = new Journal();
  readonly calendar: GameCalendar;
  readonly state: SimulationState;

  readonly #macroProvider: MacroProvider;
  readonly #modules: readonly SimModule[];
  readonly #seed: number;
  readonly #logLimit: number;
  readonly #logs: LogRecord[] = [];
  readonly #ratioContributors: (() => RatioContribution)[] = [];
  readonly #commands = new Map<string, CommandSpec>();
  readonly #commandLog: LoggedCommand[] = [];
  readonly #cases: PendingCase[] = [];
  #nextCaseId = 1;
  /** Обороти P&L на кінець кожного зіграного тижня; індекс 0 — старт гри. */
  readonly #flowHistory: PnlFlows[] = [];
  #yearStartTick = 0;
  /** Скільки тижнів уже відіграно. */
  #ticks = 0;
  #macro: MacroState;
  /** Глибина: команди, породжені самою симуляцією, у журнал не потрапляють. */
  #running = false;
  /** Команда виконується всередині іншої: гравець віддав лише зовнішню. */
  #nested = false;

  constructor(options: SimulationOptions) {
    this.calendar = new GameCalendar(options.startYear, options.startMonth ?? 1);
    this.state = new SimulationState(options.state);
    this.#macroProvider = options.macro;
    this.#modules = options.modules;
    this.#seed = options.seed;
    this.#logLimit = options.logLimit ?? 400;
    this.#macro = options.macro.at(0, this.calendar);
    this.#assertDependencies();

    this.#registerCoreCommands();
    this.#running = true;
    for (const module of this.#modules) module.setup(this.#contextFor(module));
    this.#running = false;
    this.#flowHistory.push(this.journal.flows());
  }

  // --- Читання ------------------------------------------------------------

  /** Поточний тиждень: до першого такту — нульовий. */
  get week(): number {
    return Math.max(0, this.#ticks - (this.#running ? 0 : 1));
  }

  get ticks(): number {
    return this.#ticks;
  }

  get date(): GameDate {
    return this.calendar.dateAt(this.week);
  }

  get macro(): MacroState {
    return this.#macro;
  }

  get fxRates(): FxRates {
    return new Map<Currency, number>([['UAH', 1], ['USD', this.#macro.fx.USD], ['EUR', this.#macro.fx.EUR]]);
  }

  get logs(): readonly LogRecord[] {
    return this.#logs;
  }

  get commandLog(): readonly LoggedCommand[] {
    return this.#commandLog;
  }

  get openCases(): readonly OpenCase[] {
    return this.#cases.map((c) => c.view);
  }

  balanceSheet(): BalanceSheet {
    return buildBalanceSheet(this.journal, this.fxRates);
  }

  equity(): Money {
    return this.balanceSheet().totalEquity;
  }

  incomeOver(weeks: number): IncomeStatement {
    return this.#incomeSince(Math.max(0, this.#flowHistory.length - 1 - weeks));
  }

  incomeToDate(): IncomeStatement {
    return this.#incomeSince(this.#yearStartTick);
  }

  /** Поточні обороти проти знімка: під час такту враховує вже проведене. */
  #incomeSince(tick: number): IncomeStatement {
    const from = this.#flowHistory[tick] ?? new Map<string, number>();
    return buildIncomeStatement(flowsBetween(from, this.journal.flows()), Math.max(0, this.#ticks - tick));
  }

  ratios(): PrudentialRatios {
    const parts = this.#ratioContributors.map((contributor) => contributor());
    const total = (key: keyof RatioContribution): Money => sum(parts.map((p) => p[key] ?? zero()));
    return buildPrudentialRatios(
      this.journal,
      {
        nonPerformingLoans: total('nonPerformingLoans'),
        stressedOutflow: total('stressedOutflow'),
        requiredAllowance: total('requiredAllowance'),
        largestExposure: parts.reduce((top, p) => max(top, p.largestExposure ?? zero()), zero()),
      },
      this.fxRates,
    );
  }

  // --- Команди ------------------------------------------------------------

  /** Чому команду зараз не можна виконати; `null` — можна. */
  whyNot(command: Command): string | null {
    if (!this.state.isAlive) return 'Гру завершено';
    const spec = this.#commands.get(command.type);
    if (!spec) return `Невідома команда "${command.type}"`;
    if (!this.#running && !this.#nested) {
      const area = this.#areaOf(command, spec);
      if (!this.state.granted.has(area)) return 'Це поза вашими повноваженнями';
      if (this.state.delegated.has(area) && command.type !== DELEGATE) return 'Напрям доручено заступнику';
    }
    return spec.check?.(command.params) ?? null;
  }

  /** Справа належить до свого напряму, а не до команди, якою її закривають. */
  #areaOf(command: Command, spec: CommandSpec): Area {
    if (command.type === DELEGATE) return command.params['area'] as Area;
    if (command.type !== RESOLVE_CASE) return spec.area;
    return this.#cases.find((c) => c.view.id === command.params['id'])?.view.area ?? spec.area;
  }

  dispatch(command: Command): CommandResult {
    const error = this.whyNot(command);
    if (error !== null) return { ok: false, error };
    const outer = !this.#nested;
    this.#nested = true;
    try {
      (this.#commands.get(command.type) as CommandSpec).run(command.params);
    } finally {
      if (outer) this.#nested = false;
    }
    if (outer && !this.#running) this.#commandLog.push({ ...command, tick: this.#ticks });
    return { ok: true };
  }

  // --- Час ----------------------------------------------------------------

  tick(): void {
    if (!this.state.isAlive) throw new Error('Симуляцію завершено');
    this.#running = true;
    try {
      this.#runWeek(this.#ticks);
    } finally {
      this.#ticks += 1;
      this.#running = false;
      this.#flowHistory.push(this.journal.flows());
    }
  }

  /** Прокручує до `count` тижнів; зупиняється, якщо гру завершено. */
  run(count: number): void {
    for (let i = 0; i < count && this.state.isAlive; i += 1) this.tick();
  }

  #runWeek(week: number): void {
    const date = this.calendar.dateAt(week);
    const previous = this.#macro;
    this.#macro = this.#macroProvider.at(week, this.calendar);
    const macroEvent: MacroUpdatedEvent = { type: CoreEvents.macroUpdated, date, macro: this.#macro, previous };
    this.bus.emit(macroEvent);
    this.#expireCases(week);

    const phase = (type: (WeekEvent | PeriodEvent)['type']): void => {
      if (this.state.isAlive) this.bus.emit({ type, date } as WeekEvent | PeriodEvent);
    };
    phase(CoreEvents.weekBegin);
    phase(CoreEvents.weekMain);
    phase(CoreEvents.weekAccrual);
    if (this.calendar.isMonthEnd(week)) phase(CoreEvents.monthEnd);
    phase(CoreEvents.weekTreasury);
    phase(CoreEvents.weekEnd);
    if (this.calendar.isQuarterEnd(week)) phase(CoreEvents.quarterEnd);
    if (this.calendar.isYearEnd(week)) {
      phase(CoreEvents.yearEnd);
      this.#closeFinancialYear(week);
    }
  }

  /** Доходи й витрати згортаються на 5040, минулий результат — на 5030. */
  #closeFinancialYear(week: number): void {
    const previous = this.journal.balance(ACC.currentYearResult);
    if (previous.minor !== 0) {
      const amount = { ...previous, minor: Math.abs(previous.minor) };
      const sides = [debit(ACC.currentYearResult, amount), credit(ACC.retainedEarnings, amount)];
      this.journal.post({
        week,
        source: 'ledger',
        narrative: 'Перенесення результату на рахунок минулих років',
        postings:
          previous.minor > 0
            ? sides
            : [debit(ACC.retainedEarnings, amount), credit(ACC.currentYearResult, amount)],
      });
    }
    const closing = this.journal.closeIncomeAndExpense(week);
    if (closing) this.journal.post(closing);
    this.#yearStartTick = week + 1;
  }

  // --- Справи -------------------------------------------------------------

  #registerCoreCommands(): void {
    const find = (id: unknown): PendingCase | undefined => this.#cases.find((c) => c.view.id === id);
    this.#commands.set(RESOLVE_CASE, {
      type: RESOLVE_CASE,
      area: 'board',
      check: ({ id, option }) => {
        const pending = find(id);
        if (!pending) return 'Цю справу вже закрито';
        return pending.view.options.some((o) => o.id === option) ? null : 'Такого варіанта немає';
      },
      run: ({ id, option }) => this.#settle(find(id) as PendingCase, String(option), 'decision'),
    });
    this.#commands.set(DELEGATE, {
      type: DELEGATE,
      area: 'board',
      run: ({ area, on }) => {
        if (on === true) this.state.delegated.add(area as Area);
        else this.state.delegated.delete(area as Area);
      },
    });
  }

  #settle(pending: PendingCase, option: string, how: 'decision' | 'timeout'): void {
    this.#cases.splice(this.#cases.indexOf(pending), 1);
    pending.resolve(option, how);
  }

  #expireCases(week: number): void {
    for (const pending of this.#cases.filter((c) => c.view.expiresWeek <= week)) {
      this.#log(week, 'core', `Без вашого рішення: «${pending.view.title}»`, 'warning');
      this.#settle(pending, pending.view.fallback, 'timeout');
    }
  }

  #openCase(spec: CaseSpec, resolve: CaseResolution): void {
    for (const id of [spec.fallback, spec.advice?.option]) {
      if (id !== undefined && !spec.options.some((o) => o.id === id)) {
        throw new Error(`Справа "${spec.kind}": варіанта "${id}" немає серед доступних`);
      }
    }
    const week = this.#ticks;
    this.#cases.push({
      // Справа, відкрита на тижні w зі строком 1, має бути вирішена до початку w+1.
      view: { ...spec, id: this.#nextCaseId++, openedWeek: week, expiresWeek: week + Math.max(1, spec.deadline) },
      resolve,
    });
  }

  #withdrawCases(kind: string, actor: string): void {
    for (const pending of this.#cases.filter((c) => c.view.kind === kind && c.view.actor === actor)) {
      this.#cases.splice(this.#cases.indexOf(pending), 1);
    }
  }

  // --- Службове -----------------------------------------------------------

  #assertDependencies(): void {
    const ids = new Set(this.#modules.map((m) => m.id));
    if (ids.size !== this.#modules.length) throw new Error('Simulation: у сценарії є модулі з однаковим id');
    for (const module of this.#modules) {
      for (const dependency of module.dependsOn ?? []) {
        if (!ids.has(dependency)) {
          throw new Error(`Модуль "${module.id}" потребує "${dependency}", але його немає у сценарії`);
        }
      }
    }
  }

  #log(week: number, source: string, message: string, severity: LogRecord['severity']): void {
    this.#logs.push({ week, source, severity, message });
    if (this.#logs.length > this.#logLimit) this.#logs.splice(0, this.#logs.length - this.#logLimit);
  }

  #contextFor(module: SimModule): SimContext {
    // Гетери контексту мають бачити симуляцію, а не самі себе.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const sim = this;
    const post: SimContext['post'] = (narrative, ...postings) => {
      const meaningful = postings.filter((p) => p.amount.minor !== 0);
      if (meaningful.length === 0) return null;
      return sim.journal.post({ week: sim.week, narrative, source: module.id, postings: meaningful });
    };
    return {
      bus: sim.bus,
      journal: sim.journal,
      calendar: sim.calendar,
      state: sim.state,
      rng: Rng.forStream(sim.#seed, module.id),
      get week() {
        return sim.week;
      },
      get date() {
        return sim.date;
      },
      get macro() {
        return sim.#macro;
      },
      get openCases() {
        return sim.openCases;
      },
      ratios: () => sim.ratios(),
      incomeOver: (weeks) => sim.incomeOver(weeks),
      incomeToDate: () => sim.incomeToDate(),
      equity: () => sim.equity(),
      post,
      postFxResult(narrative, { currency, amount, account, resultAccount, kind }) {
        const uah = convert(amount, 'UAH', sim.#macro.fx[currency]);
        if (kind === 'income') {
          post(narrative, debit(account, amount), credit(ACC.fxPosition, amount));
          post(narrative, debit(ACC.fxPositionUah, uah), credit(resultAccount, uah));
        } else {
          post(narrative, debit(ACC.fxPosition, amount), credit(account, amount));
          post(narrative, debit(resultAccount, uah), credit(ACC.fxPositionUah, uah));
        }
      },
      emit: <E extends SimEvent>(event: E) => sim.bus.emit(event),
      log: (message, severity = 'info') => sim.#log(sim.week, module.id, message, severity),
      contributeToRatios: (contribution) => void sim.#ratioContributors.push(contribution),
      registerCommand(spec) {
        if (sim.#commands.has(spec.type)) throw new Error(`Команду "${spec.type}" вже зареєстровано`);
        sim.#commands.set(spec.type, spec);
      },
      dispatch: (command) => sim.dispatch(command),
      openCase: (spec, resolve) => sim.#openCase(spec, resolve),
      withdrawCases: (kind, actor) => sim.#withdrawCases(kind, actor),
      gameOver(outcome) {
        if (!sim.state.isAlive) return;
        sim.state.finish({ ...outcome, week: sim.week });
        sim.#log(sim.week, module.id, outcome.message, outcome.kind === 'defeat' ? 'critical' : 'success');
      },
    };
  }
}
