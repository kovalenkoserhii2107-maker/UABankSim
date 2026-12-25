import { describe, expect, it } from 'vitest';
import { ACC, toMln, type Simulation } from '@uabanksim/core';
import { SteadyMacroProvider, createSimulation } from '@uabanksim/data';
import { lendingState } from '@uabanksim/modules';
import { act, own, play } from './helpers.ts';

const average = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

describe('економіка', () => {
  const steady = { macro: new SteadyMacroProvider({}) };

  it('фактичні дефолти відповідають заявленій імовірності', () => {
    const sim = createSimulation('sandbox', { seed: 8, ...steady });
    act(sim, 'area.delegate', { area: 'network', on: true });
    let expected = 0;
    let defaulted = 0;
    let before = new Map(lendingState(sim).cohorts.map((c) => [c, c.stage3.minor]));
    for (let i = 0; i < 150 && sim.state.isAlive; i += 1) {
      const stress = sim.macro.stress;
      const mature = lendingState(sim).cohorts.filter((c) => c.age > 14);
      expected += mature.reduce((total, c) => total + (c.stage1.minor * c.pd * (1 + stress * 2) * 1.15) / 48, 0);
      sim.tick();
      for (const c of mature) defaulted += Math.max(0, c.stage3.minor - (before.get(c) ?? 0) * (1 - 0.0035));
      before = new Map(lendingState(sim).cohorts.map((c) => [c, c.stage3.minor]));
    }
    expect(defaulted / expected).toBeGreaterThan(0.8);
    expect(defaulted / expected).toBeLessThan(1.2);
  });

  it('м’який скоринг дає більше кредитів і вищу прострочку', () => {
    const run = (value: number): Simulation => play('sandbox', own('retail', (sim) => void act(sim, 'lending.cutoff', { value })), { seed: 3, weeks: 72 });
    const [soft, strict] = [run(0.35), run(0.8)];
    expect(toMln(soft.ratios().grossLoans)).toBeGreaterThan(toMln(strict.ratios().grossLoans) * 1.5);
    expect(soft.ratios().nplRatio).toBeGreaterThan(strict.ratios().nplRatio);
  });

  it('вища ставка приносить більше вкладів', () => {
    const run = (factor: number): number => {
      const sim = play('sandbox', own('retail', (s) => void act(s, 'deposits.rate', { currency: 'UAH', rate: s.macro.depositRate * factor })), { seed: 3, weeks: 40 });
      return toMln(sim.journal.balance(ACC.termDepositsRetail));
    };
    expect(run(1.2)).toBeGreaterThan(run(1) * 1.2);
    expect(run(1)).toBeGreaterThan(run(0.7) * 1.2);
  });

  it('найкращий поріг скорингу лежить посередині, а не на краю', () => {
    const run = (value: number): number =>
      average([1, 2].map((seed) => toMln(play('sandbox', own('retail', (sim) => void act(sim, 'lending.cutoff', { value })), { seed }).equity())));
    const [low, middle, high] = [run(0.2), run(0.65), run(0.95)];
    expect(middle).toBeGreaterThan(low);
    expect(middle).toBeGreaterThan(high);
  });
});
