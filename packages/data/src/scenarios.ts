/**
 * Сценарії старту.
 *
 * Сценарій — це конфігурація: стартовий баланс, дата входу в історію, цілі ради
 * і повноваження гравця. Механіка в усіх одна.
 */

import {
  ACC,
  Simulation,
  credit,
  debit,
  mln,
  money,
  type Area,
  type LoggedCommand,
  type MacroProvider,
  type SimContext,
  type SimModule,
} from '@uabanksim/core';
import {
  createAccounting,
  createAcquiring,
  createBoard,
  createCareer,
  createCorporate,
  createDeposits,
  createDeputies,
  createLending,
  createNetwork,
  createProjects,
  createRegulator,
  createRivals,
  createSecured,
  createShocks,
  createTerm,
  createTakeover,
  createTreasury,
  tradeUsd,
  type BoardConfig,
  type DepositsConfig,
  type LendingConfig,
  type NetworkConfig,
  type ProjectId,
} from '@uabanksim/modules';
import { HistoricalMacroProvider, headlinesAt } from './macro-provider.ts';

export type ScenarioId = 'sandbox' | 'crisis-2022' | 'crisis-2014' | 'career';

export interface ScenarioDefinition {
  readonly id: ScenarioId;
  readonly title: string;
  readonly difficulty: 'легко' | 'середньо' | 'важко';
  readonly summary: string;
  /** Що на вас чекає — брифінг першого дня. */
  readonly briefing: readonly string[];
  readonly startYear: number;
  readonly startMonth: number;
  readonly weeks: number;
  readonly bankName: string;
  readonly reputation: number;
  readonly awareness: number;
  /** Млн грн. */
  readonly opening: {
    readonly shareCapital: number;
    /** Накопичений збиток попередників. */
    readonly accumulatedLoss?: number;
    readonly fixedAssets: number;
    /** Яку частку потрібного резерву вже сформовано. */
    readonly allowanceShare?: number;
  };
  readonly deposits: DepositsConfig;
  readonly lending: LendingConfig;
  readonly network: NetworkConfig;
  readonly board: BoardConfig;
  readonly treasuryBuffer: number;
  readonly projects?: readonly ProjectId[];
  readonly granted?: readonly Area[];
  readonly career?: true;
}

export const SCENARIOS: Readonly<Record<ScenarioId, ScenarioDefinition>> = {
  sandbox: {
    id: 'sandbox',
    title: 'Власна ліцензія',
    difficulty: 'легко',
    summary: 'Невеликий кептивний банк із чистим балансом і майже без клієнтів. Збудуйте з нього справжній.',
    briefing: [
      'У вас 420 млн ₴ капіталу і два відділення в Києві. Поки гроші лежать у депсертифікатах НБУ, вони годують офіс, але не більше.',
      'Щоб заробляти, потрібні кредити; щоб видавати кредити — охоплення: відділення, реклама, застосунок.',
      'Рада не питає про прибуток перший рік. Далі — питатиме щокварталу.',
    ],
    startYear: 2017,
    startMonth: 1,
    weeks: 192,
    bankName: 'Перший Столичний',
    reputation: 0.55,
    awareness: 0.12,
    opening: { shareCapital: 420, fixedAssets: 45 },
    deposits: { clients: 6_000, inherited: { termUah: 70, termUsd: 1, current: 35, rate: 0.13 } },
    lending: { cutoff: 0.55, inherited: { performing: 60, npl: 3, rate: 0.36, pd: 0.09 } },
    network: { branches: { kyiv: { full: 1, universal: 1 } }, headOfficePayroll: 2.6, headOfficeOther: 0.6, it: 0.7, marketing: 0.8 },
    board: {
      kpis: [
        { id: 'roe', target: 0.05, fromQuarter: 7 },
        { id: 'cir', target: 0.75, fromQuarter: 6 },
        { id: 'growth', target: 0.2, fromQuarter: 3 },
        { id: 'h2', target: 0.12 },
      ],
    },
    treasuryBuffer: 15,
  },

  'crisis-2022': {
    id: 'crisis-2022',
    title: 'Кризовий менеджер: 2022',
    difficulty: 'важко',
    summary: 'Вас покликали рятувати банк із чвертю мертвих кредитів. До 24 лютого лишилося п’ять місяців, і знаєте про це лише ви.',
    briefing: [
      'Кожен четвертий кредит не обслуговується, а резерву сформовано менш ніж дві третини від потрібного. Решта — ваш майбутній збиток.',
      'До лютого — двадцять тижнів. Час зібрати ліквідність, підчистити портфель і попросити капітал, поки акціонери ще відповідають на дзвінки.',
      'Після вторгнення НБУ майже рік не карає за нормативи. Це перепочинок, а не прощення: у лютому 2023-го рахунок виставлять.',
    ],
    startYear: 2021,
    startMonth: 10,
    weeks: 144,
    bankName: 'Індустріальний Кредит',
    reputation: 0.42,
    awareness: 0.34,
    opening: { shareCapital: 820, accumulatedLoss: 180, fixedAssets: 230, allowanceShare: 0.62 },
    deposits: { clients: 125_000, inherited: { termUah: 1_550, termUsd: 22, current: 780, rate: 0.095 } },
    lending: { cutoff: 0.5, inherited: { performing: 1_500, npl: 480, rate: 0.34, pd: 0.1 } },
    network: {
      branches: {
        kyiv: { hub: 1, full: 3, universal: 2 }, west: { full: 2, universal: 2 }, center: { full: 1, universal: 3 },
        south: { full: 1, universal: 3 }, east: { hub: 1, full: 2, universal: 4 }, north: { universal: 2 },
      },
      headOfficePayroll: 7, headOfficeOther: 1.6, it: 2.4, marketing: 2, staffQuality: 0.45,
    },
    board: {
      confidence: 65,
      kpis: [
        { id: 'h2', target: 0.1 },
        { id: 'lcr', target: 1 },
        { id: 'npl', target: 0.28, fromQuarter: 4 },
        { id: 'roe', target: -0.1, fromQuarter: 5, untilQuarter: 7 },
        { id: 'roe', target: 0.1, fromQuarter: 8 },
        { id: 'cir', target: 0.7, fromQuarter: 8 },
      ],
    },
    treasuryBuffer: 90,
    projects: ['bureau', 'app'],
  },

  'crisis-2014': {
    id: 'crisis-2014',
    title: 'Велике очищення: 2014',
    difficulty: 'важко',
    summary: 'Долар по вісім, вклади у валюті, кредити в гривні. За рік курс буде іншим — і половина банків зникне.',
    briefing: [
      'Банк набрав доларових вкладів, а долари продав і видав кредити в гривні. Коротка позиція — 28 млн доларів. За курсу 8 це дрібниця, за курсу 25 — вирок.',
      'Закрити позицію можна в казначействі, але не за день: ринок продає потроху, а в кризу — ще менше.',
      'Коли сусідні банки посиплються, їхні вкладники шукатимуть, кому ще можна вірити.',
    ],
    startYear: 2013,
    startMonth: 11,
    weeks: 144,
    bankName: 'Українська Кредитна Спілка',
    reputation: 0.5,
    awareness: 0.3,
    opening: { shareCapital: 620, accumulatedLoss: 40, fixedAssets: 110, allowanceShare: 0.85 },
    deposits: { clients: 90_000, inherited: { termUah: 620, termUsd: 34, current: 260, rate: 0.17 } },
    lending: { cutoff: 0.5, inherited: { performing: 1_050, npl: 110, rate: 0.38, pd: 0.09 } },
    network: {
      branches: {
        kyiv: { full: 3, universal: 1 }, west: { full: 1, universal: 2 }, center: { full: 1, universal: 2 },
        south: { full: 1, universal: 2 }, east: { full: 2, universal: 2 },
      },
      headOfficePayroll: 6.5, headOfficeOther: 1.8, it: 1.8, marketing: 2,
    },
    board: {
      confidence: 60,
      kpis: [
        { id: 'h2', target: 0.1 },
        { id: 'lcr', target: 1 },
        { id: 'npl', target: 0.25, fromQuarter: 3 },
        { id: 'roe', target: -0.25, fromQuarter: 1, untilQuarter: 4 },
        { id: 'roe', target: -0.05, fromQuarter: 5, untilQuarter: 7 },
        { id: 'roe', target: 0.08, fromQuarter: 8 },
        { id: 'cir', target: 0.7, fromQuarter: 8 },
      ],
    },
    treasuryBuffer: 30,
  },

  career: {
    id: 'career',
    title: 'Кар’єра: від роздрібу до голови',
    difficulty: 'середньо',
    summary: 'Ви керуєте лише вкладами й кредитами населенню. Решту ведуть колеги — доки рада не вирішить, що ви здатні на більше.',
    briefing: [
      'Ваші важелі — ставки за вкладами, ціна й скоринг кредитів. Мережу, казначейство й корпоративний бізнес ведуть інші.',
      'Рада дивиться на весь банк. Втримаєте її довіру — отримаєте новий напрям на вибір, а згодом і весь банк.',
      'У березні 2020-го прийде карантин. На якій посаді ви його зустрінете — залежить від вас.',
    ],
    startYear: 2019,
    startMonth: 1,
    weeks: 192,
    bankName: 'Дніпровська Гривня',
    reputation: 0.58,
    awareness: 0.36,
    opening: { shareCapital: 700, fixedAssets: 130 },
    deposits: { clients: 95_000, inherited: { termUah: 900, termUsd: 12, current: 520, rate: 0.14 } },
    lending: { cutoff: 0.55, inherited: { performing: 850, npl: 60, rate: 0.38, pd: 0.09 } },
    network: {
      branches: {
        kyiv: { hub: 1, full: 2, universal: 1 }, west: { full: 1, universal: 2 }, center: { full: 2, universal: 2 },
        south: { full: 1, universal: 2 }, east: { full: 1, universal: 2 },
      },
      headOfficePayroll: 5, headOfficeOther: 1.2, it: 2, marketing: 1.8,
    },
    board: {
      confidence: 50,
      kpis: [
        { id: 'roe', target: 0.12, fromQuarter: 2 },
        { id: 'cir', target: 0.65, fromQuarter: 2 },
        { id: 'h2', target: 0.12 },
        { id: 'npl', target: 0.12 },
      ],
    },
    treasuryBuffer: 40,
    projects: ['bureau'],
    granted: ['retail'],
    career: true,
  },
};

export const listScenarios = (): readonly ScenarioDefinition[] => Object.values(SCENARIOS);

/** Статутний капітал, основні засоби, старі збитки. Решту вносять самі модулі. */
function createFoundation(scenario: ScenarioDefinition): SimModule {
  return {
    id: 'foundation',
    setup(ctx: SimContext) {
      const { shareCapital, accumulatedLoss = 0, fixedAssets } = scenario.opening;
      ctx.post('Внесок акціонерів до статутного капіталу', debit(ACC.nostroNbu, mln(shareCapital)), credit(ACC.shareCapital, mln(shareCapital)));
      ctx.post('Збитки попередніх років', debit(ACC.retainedEarnings, mln(accumulatedLoss)), credit(ACC.nostroNbu, mln(accumulatedLoss)));
      ctx.post('Приміщення та обладнання', debit(ACC.fixedAssets, mln(fixedAssets)), credit(ACC.nostroNbu, mln(fixedAssets)));
    },
  };
}

/** У 2014-й банк заходить із проданими валютними вкладами. */
function createShortPosition(usdMln: number): SimModule {
  return {
    id: 'legacy-position',
    dependsOn: ['treasury'],
    setup: (ctx) => tradeUsd(ctx, money(-usdMln * 1e6, 'USD')),
  };
}

/** Порядок важливий: спершу мережа й регулятор, на яких тримаються інші. */
export function buildModules(scenario: ScenarioDefinition): SimModule[] {
  const modules: SimModule[] = [
    createFoundation(scenario),
    createNetwork(scenario.network),
    createProjects(scenario.projects),
    createRivals(),
    createRegulator(),
    createDeposits(scenario.deposits),
    createLending(scenario.lending),
    createSecured(),
    createCorporate(),
    createAcquiring(),
    createTreasury({ buffer: scenario.treasuryBuffer }),
    createAccounting({ openingAllowance: scenario.opening.allowanceShare ?? 1 }),
    createBoard(scenario.board),
    createTakeover(),
    createShocks({ headlines: (week, ctx) => headlinesAt(week, ctx.calendar) }),
    createDeputies(),
    createTerm(scenario.weeks),
  ];
  if (scenario.id === 'crisis-2014') modules.push(createShortPosition(28));
  if (scenario.career) modules.push(createCareer());
  return modules;
}

export interface GameOptions {
  readonly seed?: number;
  readonly macro?: MacroProvider;
}

export function createSimulation(id: ScenarioId, options: GameOptions = {}): Simulation {
  const scenario = SCENARIOS[id];
  if (!scenario) throw new Error(`Невідомий сценарій "${id}"`);
  return new Simulation({
    seed: options.seed ?? 20220224,
    startYear: scenario.startYear,
    startMonth: scenario.startMonth,
    macro: options.macro ?? new HistoricalMacroProvider(),
    state: {
      bankName: scenario.bankName,
      reputation: scenario.reputation,
      brandAwareness: scenario.awareness,
      ...(scenario.granted ? { granted: scenario.granted } : {}),
    },
    modules: buildModules(scenario),
  });
}

// --- Збереження ---------------------------------------------------------------

/**
 * Версія ігрової моделі. Збереження — це список рішень, і відтворити його можна
 * лише тими самими правилами: змінили економіку — підніміть номер.
 */
export const MODEL_VERSION = 6;

export interface SavedGame {
  readonly version: number;
  readonly scenario: ScenarioId;
  readonly seed: number;
  readonly ticks: number;
  readonly commands: readonly LoggedCommand[];
}

export const saveGame = (scenario: ScenarioId, seed: number, sim: Simulation): SavedGame => ({
  version: MODEL_VERSION,
  scenario,
  seed,
  ticks: sim.ticks,
  commands: sim.commandLog,
});

/**
 * Відтворює гру за списком рішень.
 * @param onTick викликається до першого такту і після кожного — інтерфейс так
 *   відновлює історію для графіків.
 */
export function replayGame(saved: SavedGame, onTick: (sim: Simulation) => void = () => undefined): Simulation {
  if (saved.version !== MODEL_VERSION) throw new Error('Збереження зроблено в іншій версії гри');
  const sim = createSimulation(saved.scenario, { seed: saved.seed });
  onTick(sim);
  let next = 0;
  for (;;) {
    for (; next < saved.commands.length && saved.commands[next]?.tick === sim.ticks; next += 1) {
      const command = saved.commands[next] as LoggedCommand;
      const result = sim.dispatch({ type: command.type, params: command.params });
      if (!result.ok) throw new Error(`Збереження пошкоджене: ${result.error}`);
    }
    if (sim.ticks >= saved.ticks || !sim.state.isAlive) return sim;
    sim.tick();
    onTick(sim);
  }
}
