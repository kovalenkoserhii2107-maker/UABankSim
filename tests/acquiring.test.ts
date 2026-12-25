import { ACC, ALL_AREAS, toMln, type Simulation } from '@uabanksim/core';
import { createSimulation, replayGame, saveGame, type ScenarioId } from '@uabanksim/data';
import {
  acquiringState,
  averageCost,
  chainTerminals,
  delegateEverything,
  depositsState,
  foreignCardCost,
  lastMonth,
  merchantBalances,
  ownCards,
  shopFee,
  shopOffer,
  targetBusinessBalances,
} from '@uabanksim/modules';
import { describe, expect, it } from 'vitest';
import { ledgerGap } from './helpers.ts';

/** Банк, де все веде команда, крім бізнесу: його справи вирішуємо за порадою. */
function merchantBank(id: ScenarioId, seed: number, weeks: number, launch = true, answer?: (kind: string) => string | undefined): Simulation {
  const sim = createSimulation(id, { seed });
  for (const area of ALL_AREAS) if (area !== 'corporate') sim.dispatch({ type: 'area.delegate', params: { area, on: true } });
  if (launch) expect(sim.dispatch({ type: 'acquiring.launch', params: {} }).ok).toBe(true);
  while (sim.state.isAlive && sim.ticks < weeks) {
    for (const c of [...sim.openCases]) {
      if (c.area === 'corporate') sim.dispatch({ type: 'case.resolve', params: { id: c.id, option: answer?.(c.kind) ?? c.advice?.option ?? c.fallback } });
    }
    sim.tick();
  }
  return sim;
}

describe('еквайринг', () => {
  it('показаний місяць дорівнює проводкам, а баланс сходиться щотижня', () => {
    const sim = merchantBank('crisis-2022', 7, 40);
    expect(chainTerminals(sim)).toBeGreaterThan(0);
    const paid = sim.journal.balance(ACC.cardFeesPaid).minor;
    for (let i = 0; i < 4; i += 1) {
      sim.tick();
      expect(ledgerGap(sim)).toBe(0);
    }
    const month = lastMonth(sim);
    // Чотири тижні округлюються до копійки кожен окремо.
    expect(Math.abs(sim.journal.balance(ACC.cardFeesPaid).minor - paid - (month.interchange + month.scheme) * 100)).toBeLessThan(10);
    expect(sim.incomeOver(4).feeExpense.minor).toBe(sim.journal.balance(ACC.cardFeesPaid).minor - paid);
    expect(month.fees).toBeGreaterThan(month.interchange + month.scheme);
  });

  it('своя картка дешевша за чужу, а власний процесинг — за найманий', () => {
    const sim = createSimulation('crisis-2022', { seed: 3 });
    expect(averageCost(sim)).toBeLessThan(foreignCardCost(sim));
    const before = ownCards(sim);
    depositsState(sim).clients *= 3;
    expect(ownCards(sim)).toBeGreaterThan(before * 2);
  });

  it('дешевша комісія приводить більше крамниць, але кожна лишає менше', () => {
    const sim = createSimulation('crisis-2022', { seed: 3 });
    const [cheap, usual, dear] = [-0.003, 0, 0.004].map((m) => shopOffer(sim, m, 150));
    if (!cheap || !usual || !dear) throw new Error('немає варіантів');
    expect(cheap.shops).toBeGreaterThan(usual.shops);
    expect(usual.shops).toBeGreaterThan(dear.shops);
    expect(cheap.monthly).toBeLessThan(usual.monthly);
    expect(usual.monthly).toBeLessThan(dear.monthly);
    expect(shopOffer(sim, 0, 0).shops).toBeGreaterThan(usual.shops);
  });

  it('виручка крамниць лишається на рахунках бізнесу', () => {
    const [without, withTills] = [merchantBank('crisis-2022', 11, 44, false), merchantBank('crisis-2022', 11, 44)];
    expect(merchantBalances(without)).toBe(0);
    expect(merchantBalances(withTills)).toBeGreaterThan(20);
    expect(targetBusinessBalances(withTills)).toBeGreaterThan(targetBusinessBalances(without));
    expect(toMln(withTills.journal.balance(ACC.currentAccountsCorporate))).toBeGreaterThan(toMln(without.journal.balance(ACC.currentAccountsCorporate)));
  });

  it('інтерчейндж падає — крамниці платять менше, а договір мережі чекає на поновлення', () => {
    const sim = merchantBank('crisis-2022', 7, 24, true, (kind) => (kind === 'chain-tender' ? 'sharp' : undefined));
    const [chain] = acquiringState(sim).chains;
    if (!chain) throw new Error('жодна мережа не прийшла');
    const { fee } = chain;
    const [was, now] = [sim.macro.interchange, shopFee(sim)];
    while (sim.macro.interchange === was && chain.left > 1) sim.tick();
    expect(sim.macro.interchange).toBeLessThan(was);
    expect(shopFee(sim)).toBeLessThan(now);
    expect(chain.fee).toBe(fee);
  });

  it('пауза зупиняє купівлю, а збережена гра повторюється до копійки', () => {
    const sim = merchantBank('sandbox', 5, 30);
    const { shops } = acquiringState(sim);
    expect(shops).toBeGreaterThan(0);
    sim.dispatch({ type: 'acquiring.grow', params: { on: false } });
    delegateEverything(sim);
    sim.dispatch({ type: 'area.delegate', params: { area: 'corporate', on: false } });
    for (let i = 0; i < 12; i += 1) sim.tick();
    expect(acquiringState(sim).shops).toBeLessThanOrEqual(shops);
    const again = replayGame(saveGame('sandbox', 5, sim));
    expect(again.equity().minor).toBe(sim.equity().minor);
    expect(acquiringState(again)).toEqual(acquiringState(sim));
  });
});
