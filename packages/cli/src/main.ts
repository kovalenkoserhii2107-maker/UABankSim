#!/usr/bin/env node
/**
 * Консольний прогін сценаріїв: банком керують заступники.
 *
 *   npm run sim -- crisis-2022              один прогін із квартальною таблицею
 *   npm run sim -- crisis-2022 --seed 7
 *   npm run sim -- --seeds 10               підсумок усіх сценаріїв на 10 зернах
 */

import { parseArgs } from 'node:util';
import { toMln, type Simulation } from '@uabanksim/core';
import { SCENARIOS, createSimulation, listScenarios, type ScenarioId } from '@uabanksim/data';
import { boardState, delegateEverything, depositsState } from '@uabanksim/modules';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { seed: { type: 'string', default: '20220224' }, seeds: { type: 'string' } },
});

const percent = (value: number): string => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—');

function play(id: ScenarioId, seed: number, onQuarter: (sim: Simulation) => void = () => undefined): Simulation {
  const sim = createSimulation(id, { seed });
  while (sim.state.isAlive) {
    delegateEverything(sim);
    sim.tick();
    if (sim.ticks % 12 === 0) onQuarter(sim);
  }
  return sim;
}

function single(id: ScenarioId, seed: number): void {
  console.log(`${SCENARIOS[id].title} · зерно ${seed}\n`);
  const columns = ['Дата', 'Капітал', 'Прибуток кв.', 'Н2', 'LCR', 'NPL', 'Кредити', 'Клієнти', 'Рада'];
  const print = (cells: readonly string[]): void => console.log(cells.map((c, i) => c.padStart(i === 0 ? 8 : 13)).join(''));
  print(columns);
  const sim = play(id, seed, (s) => {
    const r = s.ratios();
    print([
      s.calendar.formatShort(s.week), toMln(s.equity()).toFixed(0), toMln(s.incomeOver(12).netProfit).toFixed(1),
      percent(r.h2), percent(r.lcr), percent(r.nplRatio), toMln(r.grossLoans).toFixed(0),
      depositsState(s).clients.toFixed(0), String(boardState(s).confidence),
    ]);
  });
  console.log(`\n${sim.state.outcome?.message ?? ''}`);
}

function survey(count: number): void {
  for (const { id, title } of listScenarios()) {
    const runs = Array.from({ length: count }, (_, i) => play(id, (i + 1) * 101));
    const survived = runs.filter((s) => s.state.outcome?.kind === 'finish').length;
    const equity = runs.map((s) => toMln(s.equity())).sort((a, b) => a - b);
    console.log(`${title}: вижило ${survived} з ${count}, капітал ${equity[0]?.toFixed(0)}–${equity[count - 1]?.toFixed(0)} млн грн`);
  }
}

const scenario = positionals[0] ?? 'crisis-2022';
if (values.seeds) survey(Math.max(1, Number(values.seeds) || 1));
else if (scenario in SCENARIOS) single(scenario as ScenarioId, Number(values.seed) || 1);
else {
  console.error(`Невідомий сценарій «${scenario}». Є такі: ${Object.keys(SCENARIOS).join(', ')}`);
  process.exitCode = 1;
}
