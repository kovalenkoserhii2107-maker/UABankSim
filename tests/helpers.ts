import { ACC, RESOLVE_CASE, type Area, type CommandParams, type Simulation } from '@uabanksim/core';
import { createSimulation, type GameOptions, type ScenarioId } from '@uabanksim/data';
import { advise, corporateState, delegateEverything, lendingState, securedState } from '@uabanksim/modules';

export const SCENARIO_IDS: readonly ScenarioId[] = ['sandbox', 'crisis-2022', 'crisis-2014', 'career'];

export type Policy = (sim: Simulation) => void;

export const deputies: Policy = (sim) => delegateEverything(sim);
/** Гравець, який натиснув «далі» й пішов. */
export const nobody: Policy = () => undefined;

/** Гравець, який лише погоджується: з порадником і з фахівцями у справах. */
export const agreeable: Policy = (sim) => {
  for (const advice of advise(sim)) {
    const refusal = act(sim, advice.command.type, advice.command.params);
    // Попередня порада могла витратити гроші, на які розраховувала ця.
    if (refusal !== null && !/Бракує|щонайбільше|Без дирекції/.test(refusal)) throw new Error(`Порада «${advice.id}» неможлива: ${refusal}`);
  }
  for (const open of sim.openCases) {
    if (!sim.state.isDeputised(open.area)) act(sim, RESOLVE_CASE, { id: open.id, option: open.advice?.option ?? open.fallback });
  }
};

export const act = (sim: Simulation, type: string, params: CommandParams = {}): string | null => {
  const result = sim.dispatch({ type, params });
  return result.ok ? null : result.error;
};

/** Гравець веде один напрям сам, решту — заступники. */
export const own = (area: Area, lead: Policy): Policy => (sim) => {
  for (const other of ['retail', 'corporate', 'treasury', 'network', 'risk', 'board'] as const) {
    if (other !== area && !sim.state.isDeputised(other)) act(sim, 'area.delegate', { area: other, on: true });
  }
  for (const open of sim.openCases) {
    if (open.area === area) act(sim, RESOLVE_CASE, { id: open.id, option: open.advice?.option ?? open.fallback });
  }
  lead(sim);
};

export function play(id: ScenarioId, policy: Policy, options: GameOptions & { weeks?: number; each?: Policy } = {}): Simulation {
  const sim = createSimulation(id, options);
  for (let i = 0; i < (options.weeks ?? Infinity) && sim.state.isAlive; i += 1) {
    policy(sim);
    sim.tick();
    options.each?.(sim);
  }
  return sim;
}

/** Різниця між Головною книгою та портфелями модулів, у копійках. */
export function ledgerGap(sim: Simulation): number {
  const retail = [ACC.loansRetailCash, ACC.loansRetailCards, ACC.loansRetailCars, ACC.loansRetailHomes].reduce((total, code) => total + sim.journal.balance(code).minor, 0);
  const cohorts = [...lendingState(sim).cohorts, ...securedState(sim).cohorts].reduce((total, c) => total + c.stage1.minor + c.stage2.minor + c.stage3.minor, 0);
  const loans = corporateState(sim).loans;
  const named = (['UAH', 'USD'] as const).map((currency) =>
    Math.abs(
      sim.journal.balance(ACC.loansCorporate, currency).minor -
        loans.filter((l) => l.currency === currency).reduce((total, l) => total + l.principal.minor, 0),
    ),
  );
  return Math.abs(retail - cohorts) + named.reduce((a, b) => a + b, 0);
}
