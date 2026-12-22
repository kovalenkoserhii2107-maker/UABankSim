import { describe, expect, it } from 'vitest';
import { ACC, RESOLVE_CASE, toMln, type Simulation } from '@uabanksim/core';
import { SteadyMacroProvider, createSimulation, replayGame, saveGame } from '@uabanksim/data';
import { advise, boardState, depositsState, lendingState, usdPosition } from '@uabanksim/modules';
import { SCENARIO_IDS, act, agreeable, deputies, nobody, own, play } from './helpers.ts';

const fingerprint = (sim: Simulation): string =>
  JSON.stringify([sim.ticks, sim.equity().minor, depositsState(sim).clients, boardState(sim).confidence, sim.logs.length, sim.openCases.length]);

const SEEDS = [11, 12, 13, 14];
const average = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

describe('детермінізм і збереження', () => {
  it.each(SCENARIO_IDS)('%s: те саме зерно дає ту саму гру', (id) => {
    expect(fingerprint(play(id, deputies, { seed: 9 }))).toBe(fingerprint(play(id, deputies, { seed: 9 })));
  });

  it('збереження відтворює гру до копійки, і далі вона йде так само', () => {
    const lead = (sim: Simulation): void => {
      act(sim, 'lending.cutoff', { value: 0.5 + (sim.ticks % 7) / 40 });
      act(sim, 'treasury.bonds', { share: (sim.ticks % 5) / 10 });
      const open = sim.openCases[0];
      if (open) act(sim, RESOLVE_CASE, { id: open.id, option: open.options[0]?.id ?? open.fallback });
    };
    const original = play('sandbox', lead, { seed: 77, weeks: 60 });
    // Через JSON — саме так збереження лежить у браузері.
    const restored = replayGame(JSON.parse(JSON.stringify(saveGame('sandbox', 77, original))));
    expect(fingerprint(restored)).toBe(fingerprint(original));
    original.run(20);
    restored.run(20);
    expect(fingerprint(restored)).toBe(fingerprint(original));
  });

  it('збереження іншої версії не відкривається мовчки', () => {
    const saved = saveGame('sandbox', 1, createSimulation('sandbox', { seed: 1 }));
    expect(() => replayGame({ ...saved, version: 1 })).toThrow(/іншій версії/);
  });
});

describe('рішення', () => {
  it('у кар’єрі чужі напрями недоступні', () => {
    const sim = createSimulation('career', { seed: 1 });
    expect(act(sim, 'treasury.bonds', { share: 0.5 })).not.toBeNull();
    expect(act(sim, 'lending.cutoff', { value: 0.4 })).toBeNull();
    expect(lendingState(sim).cutoff).toBe(0.4);
  });

  it('заступники ніколи не лишають справ простроченими', () => {
    play('sandbox', deputies, { seed: 4, each: (sim) => expect(sim.openCases.filter((c) => c.expiresWeek < sim.week)).toEqual([]) });
  });

  it('видавати стільки доларів, скільки немає, не можна', () => {
    const sim = createSimulation('sandbox', { seed: 1 });
    expect(act(sim, 'treasury.fx', { usd: -9000 })).toMatch(/немає/);
    expect(act(sim, 'treasury.fx', { usd: 9000 })).toMatch(/щонайбільше/);
  });

  it('у 2014-й банк входить із короткою валютною позицією', () => {
    const sim = createSimulation('crisis-2014', { seed: 1 });
    expect(toMln(usdPosition(sim))).toBeCloseTo(-28, 5);
    expect(sim.ratios().breaches.map((b) => b.code)).toContain('FX');
  });
});

describe('простота', () => {
  it('ставка, прив’язана до ринку, рухається за ним сама, а задана вручну — ні', () => {
    const sim = createSimulation('crisis-2014', { seed: 1 });
    act(sim, 'deposits.follow', { currency: 'UAH', ratio: 1.1 });
    act(sim, 'deposits.rate', { currency: 'USD', rate: 0.05 });
    const before = depositsState(sim).rates.UAH;
    sim.run(40);
    expect(depositsState(sim).rates.UAH).toBeCloseTo(sim.macro.depositRate * 1.1, 10);
    expect(depositsState(sim).rates.UAH).not.toBe(before);
    expect(depositsState(sim).rates.USD).toBe(0.05);
  });

  it('виконана порада зникає зі списку', () => {
    const sim = createSimulation('crisis-2014', { seed: 1 });
    for (const advice of advise(sim).filter((a) => a.id !== 'fx')) {
      expect(act(sim, advice.command.type, advice.command.params)).toBeNull();
      expect(advise(sim).map((a) => a.id)).not.toContain(advice.id);
    }
  });

  it('порадник мовчить про напрями, які веде заступник', () => {
    const sim = play('crisis-2022', deputies, { seed: 1, weeks: 30 });
    expect(advise(sim)).toEqual([]);
  });
});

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

describe('складність', () => {
  it.each(SCENARIO_IDS)('%s: обережні заступники доводять банк до кінця', (id) => {
    const finished = SEEDS.filter((seed) => play(id, deputies, { seed }).state.outcome?.kind === 'finish');
    expect(finished.length).toBeGreaterThanOrEqual(3);
  });

  it.each(SCENARIO_IDS)('%s: хто слухає порадника, той банк не втратить', (id) => {
    const finished = SEEDS.filter((seed) => play(id, agreeable, { seed }).state.outcome?.kind === 'finish');
    expect(finished.length).toBeGreaterThanOrEqual(3);
  });

  it.each(SCENARIO_IDS)('%s: бездіяльність закінчується поразкою', (id) => {
    const lost = SEEDS.filter((seed) => play(id, nobody, { seed }).state.outcome?.kind === 'defeat');
    expect(lost.length).toBeGreaterThanOrEqual(3);
  });
});
