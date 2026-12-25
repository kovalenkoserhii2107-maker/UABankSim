import { describe, expect, it } from 'vitest';
import { ACC, toMln, type Simulation } from '@uabanksim/core';
import { SteadyMacroProvider, createSimulation, replayGame, saveGame } from '@uabanksim/data';
import {
  SECURED,
  bookPrice,
  crisisLoss,
  expectedSecured,
  programRate,
  saleOffer,
  securedMargin,
  securedNpl,
  securedPd,
  securedPortfolio,
  securedState,
  securedYield,
} from '@uabanksim/modules';
import { act, ledgerGap, own, play, type Policy } from './helpers.ts';

/** Гравець веде лише роздріб: починає обидва кредити й більше нічого не чіпає. */
const lend = (down: { car: number; home: number }, also: Policy = () => undefined): Policy =>
  own('retail', (sim) => {
    for (const product of ['car', 'home'] as const) {
      if (securedState(sim).offers[product].launched) continue;
      act(sim, 'secured.down', { product, value: down[product] });
      act(sim, 'secured.open', { product, on: true });
    }
    also(sim);
  });
const usual = { car: SECURED.car.down, home: SECURED.home.down };
const steady = (overrides = {}): { macro: SteadyMacroProvider } => ({ macro: new SteadyMacroProvider(overrides) });

describe('житло й авто', () => {
  it('кожен продукт сходиться зі своїм рахунком', () => {
    const sim = play('crisis-2022', lend(usual), { seed: 5, weeks: 90, each: (s) => void expect(ledgerGap(s)).toBeLessThanOrEqual(1) });
    expect(toMln(securedPortfolio(sim, 'car'))).toBeGreaterThan(20);
    expect(securedPortfolio(sim, 'car').minor).toBe(sim.journal.balance(ACC.loansRetailCars).minor);
    expect(securedPortfolio(sim, 'home').minor).toBe(sim.journal.balance(ACC.loansRetailHomes).minor);
  });

  it('малий внесок приносить більше кредитів, більше дефолтів і гірше переживає кризу', () => {
    const sim = createSimulation('sandbox', { seed: 1, ...steady() });
    for (const id of ['car', 'home'] as const) {
      expect(expectedSecured(sim, id, 0.1, 0).own).toBeGreaterThan(expectedSecured(sim, id, 0.45, 0).own * 1.5);
      expect(securedPd(sim, id, 0.1, 0)).toBeGreaterThan(securedPd(sim, id, 0.45, 0) * 3);
      expect(crisisLoss(id, 0.1)).toBeGreaterThan(crisisLoss(id, 0.45) * 1.8);
      expect(securedMargin(sim, id, SECURED[id].down, 0)).toBeGreaterThan(securedMargin(sim, id, 0.1, 0));
    }
  });

  it('фактична прострочка вища там, де внесок менший', () => {
    const share = (down: number): number => {
      const sim = play('sandbox', lend({ car: down, home: down }), { seed: 4, weeks: 120, ...steady() });
      return securedNpl(sim).minor / securedPortfolio(sim).minor;
    };
    expect(share(0.1)).toBeGreaterThan(share(0.45) * 2);
  });

  it('ставка в договорі застигає, а пільгова рухається за вкладами', () => {
    const sim = play('crisis-2022', lend(usual, (s) => void act(s, 'secured.program', { on: true })), { seed: 5, weeks: 60 });
    const homes = securedState(sim).cohorts.filter((c) => c.product === 'home');
    const old = homes.find((c) => !c.program && c.age > 40);
    const eased = homes.find((c) => c.program && c.age > 40);
    expect(old?.rate).toBeLessThan(sim.macro.depositRate + SECURED.home.spread);
    expect(eased?.rate).toBe(0.07);
    expect(securedYield(sim, 'home')).toBeGreaterThan(old?.rate ?? 1);
    expect(programRate(sim)).toBeGreaterThan(sim.macro.depositRate);
    // Старий дешевий договір купують зі знижкою, пільговий — майже за номіналом.
    if (old && eased) expect(bookPrice(sim, old)).toBeLessThan(bookPrice(sim, eased));
  });

  it('продаж портфеля сходиться з балансом і показує збиток від знижки', () => {
    const sim = play('sandbox', lend(usual), { seed: 6, weeks: 60, ...steady() });
    act(sim, 'area.delegate', { area: 'retail', on: false });
    const { debt, price } = saleOffer(sim, 'home');
    const [cash, equity] = [sim.journal.balance(ACC.nostroNbu).minor, sim.equity().minor];
    expect(act(sim, 'secured.sell', { product: 'home' })).toBeNull();
    expect(sim.journal.balance(ACC.nostroNbu).minor - cash).toBe(price.minor);
    expect(sim.equity().minor - equity).toBe(price.minor - debt.minor);
    expect(ledgerGap(sim)).toBeLessThanOrEqual(1);
    expect(act(sim, 'secured.sell', { product: 'home' })).toMatch(/замало/);
  });

  it('програма доступна лише тоді, коли вона існує, а гра повторюється до копійки', () => {
    const seed = 9;
    const early = createSimulation('sandbox', { seed });
    expect(act(early, 'secured.program', { on: true })).toMatch(/немає/);
    const late = createSimulation('crisis-2022', { seed });
    act(late, 'secured.open', { product: 'home', on: true });
    expect(act(late, 'secured.program', { on: true })).toBeNull();
    expect(expectedSecured(late, 'home', 0.3, 0).program).toBeGreaterThan(0);
    // Програма вимагає внеску від 15%.
    expect(expectedSecured(late, 'home', 0.1, 0).program).toBe(0);
    const sim: Simulation = play('crisis-2022', lend(usual), { seed, weeks: 30 });
    const again = replayGame(saveGame('crisis-2022', seed, sim));
    expect(again.equity().minor).toBe(sim.equity().minor);
    expect(securedPortfolio(again).minor).toBe(securedPortfolio(sim).minor);
  });
});
