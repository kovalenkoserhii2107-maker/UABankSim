/**
 * Сесія гри: симуляція, історія для графіків, автозбереження.
 *
 * Збереження — це зерно і список рішень. Гра відновлюється, проживаючи їх
 * наново, тому файл займає кілобайти і не може розійтися з правилами.
 */

import { ACC, add, convert, toMln, type JournalEntry, type LogRecord, type Simulation } from '@uabanksim/core';
import {
  SCENARIOS,
  createSimulation,
  replayGame,
  saveGame,
  type SavedGame,
  type ScenarioDefinition,
  type ScenarioId,
} from '@uabanksim/data';
import { boardState, delegateEverything, depositsState, valueCreated } from '@uabanksim/modules';

export interface Sample {
  readonly week: number;
  readonly equity: number;
  readonly profit: number;
  readonly deposits: number;
  readonly loans: number;
  readonly clients: number;
  readonly usd: number;
  readonly keyRate: number;
}

export interface Session {
  readonly sim: Simulation;
  readonly scenario: ScenarioDefinition;
  readonly seed: number;
  readonly history: Sample[];
  /** Останні проводки для вкладки «Звіти». */
  readonly entries: JournalEntry[];
  /** Новини останнього ходу. */
  fresh: readonly LogRecord[];
}

const STORAGE_KEY = 'uabanksim.v2';

export function clientFunds(sim: Simulation): number {
  const { journal, macro } = sim;
  const uah = [ACC.currentAccountsRetail, ACC.currentAccountsCorporate, ACC.termDepositsRetail].map((code) => journal.balance(code));
  const usd = convert(journal.balance(ACC.termDepositsRetail, 'USD'), 'UAH', macro.fx.USD);
  return toMln(uah.reduce(add, usd));
}

function sample(sim: Simulation): Sample {
  return {
    week: sim.ticks,
    equity: toMln(sim.equity()),
    profit: toMln(sim.incomeOver(4).netProfit),
    deposits: clientFunds(sim),
    loans: toMln(sim.ratios().grossLoans),
    clients: depositsState(sim).clients,
    usd: sim.macro.fx.USD,
    keyRate: sim.macro.keyRate,
  };
}

const ENTRIES_KEPT = 30;

function recordEntries(sim: Simulation): JournalEntry[] {
  const entries: JournalEntry[] = [];
  sim.journal.onPost((entry) => {
    entries.push(entry);
    if (entries.length > ENTRIES_KEPT) entries.shift();
  });
  return entries;
}

/** Випадкове зерно: єдине місце, де випадковість приходить іззовні симуляції. */
export const newSeed = (): number => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 1) % 1_000_000_000;

export function startSession(id: ScenarioId, seed = newSeed()): Session {
  const sim = createSimulation(id, { seed });
  return { sim, scenario: SCENARIOS[id], seed, history: [sample(sim)], entries: recordEntries(sim), fresh: [] };
}

export function restoreSession(saved: SavedGame): Session {
  const history: Sample[] = [];
  let entries: JournalEntry[] = [];
  const sim = replayGame(saved, (s) => {
    if (history.length === 0) entries = recordEntries(s);
    history.push(sample(s));
  });
  return { sim, scenario: SCENARIOS[saved.scenario], seed: saved.seed, history, entries, fresh: sim.logs.filter((l) => l.week >= sim.week - 1) };
}

export const snapshot = (session: Session): SavedGame => saveGame(session.scenario.id, session.seed, session.sim);

/** Проживає до `weeks` тижнів, але спиняється, щойно потрібна людина. */
export function advance(session: Session, weeks: number): void {
  const { sim, history } = session;
  const seen = new Set(sim.logs);
  const known = new Set(sim.openCases.map((c) => c.id));
  for (let i = 0; i < weeks && sim.state.isAlive; i += 1) {
    sim.tick();
    history.push(sample(sim));
    const news = sim.logs.filter((l) => !seen.has(l));
    const waiting = sim.openCases.some((c) => !known.has(c.id) && !sim.state.isDeputised(c.area));
    const expiring = sim.openCases.some((c) => !sim.state.isDeputised(c.area) && c.expiresWeek <= sim.ticks);
    if (waiting || expiring || news.some((l) => l.severity === 'critical')) break;
  }
  session.fresh = sim.logs.filter((l) => !seen.has(l));
}

// --- Збереження в браузері ------------------------------------------------------

export function readSave(): SavedGame | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === null ? null : (JSON.parse(raw) as SavedGame);
  } catch {
    // Приватне вікно або сховище заборонене — гра працює й без нього.
    return null;
  }
}

export function writeSave(session: Session): void {
  try {
    if (session.sim.state.isAlive) localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot(session)));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Див. readSave.
  }
}

export function dropSave(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Див. readSave.
  }
}

// --- Підсумок --------------------------------------------------------------------

export interface Verdict {
  readonly created: number;
  /** Скільки створили б заступники самі, за тих самих подій. */
  readonly deputies: number;
  readonly deputiesSurvived: boolean;
  readonly grade: string;
  readonly text: string;
}

export function verdict({ sim, scenario, seed }: Session): Verdict {
  const rival = createSimulation(scenario.id, { seed });
  while (rival.state.isAlive) {
    delegateEverything(rival);
    rival.tick();
  }
  const created = toMln(valueCreated(sim));
  const deputies = toMln(valueCreated(rival));
  const deputiesSurvived = rival.state.outcome?.kind === 'finish';
  const [grade, text] = judge(sim, created, deputies);
  return { created, deputies, deputiesSurvived, grade, text };
}

function judge(sim: Simulation, created: number, deputies: number): readonly [grade: string, text: string] {
  if (sim.state.outcome?.kind === 'defeat') return ['Банк втрачено', 'Рішення, що привели сюди, лежать у стрічці подій. Спробуйте ще раз: сценарій той самий, а ви вже інші.'];
  const margin = (created - deputies) / Math.max(50, Math.abs(deputies));
  const trusted = boardState(sim).confidence >= 60;
  if (margin > 0.25 && trusted) return ['Видатний голова правління', 'Ви створили помітно більше, ніж команда зробила б без вас, і рада це бачить.'];
  if (margin > 0) return ['Сильний керівник', 'Банк під вашим керівництвом заробив більше, ніж на автопілоті.'];
  if (margin > -0.3) return ['Надійний керівник', 'Банк цілий і працює. Команда без вас упоралась би трохи краще — є де шукати.'];
  return ['Банк вижив', 'Каденцію закінчено, та заступники самі створили б значно більше.'];
}
