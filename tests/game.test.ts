import { describe, expect, it } from 'vitest';
import { RESOLVE_CASE, toMln, type Simulation } from '@uabanksim/core';
import { createSimulation, replayGame, saveGame } from '@uabanksim/data';
import { advise, boardState, depositsState, lendingState, usdPosition } from '@uabanksim/modules';
import { SCENARIO_IDS, act, deputies, play } from './helpers.ts';

const fingerprint = (sim: Simulation): string =>
  JSON.stringify([sim.ticks, sim.equity().minor, depositsState(sim).clients, boardState(sim).confidence, sim.logs.length, sim.openCases.length]);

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
