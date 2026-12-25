import { describe, expect, it } from 'vitest';
import { ACC, RESOLVE_CASE, toMln, type Simulation } from '@uabanksim/core';
import { createSimulation, replayGame, saveGame } from '@uabanksim/data';
import {
  DEAL_H2,
  branchCount,
  depositsState,
  injectionLimit,
  isAudited,
  isShaky,
  livingRivals,
  retailNpl,
  retailPortfolio,
  rivalsState,
  takeoverPlan,
  takeoverRefusal,
  takeoverState,
  valueCreated,
  type Rival,
} from '@uabanksim/modules';
import { act, ledgerGap } from './helpers.ts';
import { depositsTotal } from './subledgers.ts';

/** Тиждень гри: усе ведуть заступники, крім ради. */
function week(sim: Simulation): void {
  for (const area of ['retail', 'corporate', 'treasury', 'network', 'risk'] as const) {
    if (!sim.state.isDeputised(area)) act(sim, 'area.delegate', { area, on: true });
  }
  for (const open of sim.openCases) if (open.area === 'board') act(sim, RESOLVE_CASE, { id: open.id, option: open.kind === 'takeover' ? 'later' : (open.advice?.option ?? open.fallback) });
  sim.tick();
}

interface Found {
  readonly sim: Simulation;
  readonly rival: Rival;
  readonly seed: number;
}

/** Доживає до тижня, коли угоду можна закрити. */
function ready(audit: boolean, seeds = [101, 202, 303, 404]): Found {
  for (const seed of seeds) {
    const sim = createSimulation('crisis-2014', { seed });
    while (sim.state.isAlive) {
      for (const rival of livingRivals(sim).filter((r) => r.id === 'chumak' && isShaky(r))) {
        if (audit && !isAudited(sim, rival.id)) act(sim, 'rivals.audit', { id: rival.id });
        if (isAudited(sim, rival.id) === audit && takeoverRefusal(sim, rival) === null) return { sim, rival, seed };
      }
      week(sim);
    }
  }
  throw new Error('Нагоди купити банк так і не трапилось');
}

const cohortsMatch = (sim: Simulation): void => {
  expect(ledgerGap(sim)).toBeLessThanOrEqual(1);
  for (const currency of ['UAH', 'USD'] as const) {
    expect(Math.abs(depositsTotal(sim, currency) - sim.journal.balance(ACC.termDepositsRetail, currency).minor)).toBeLessThanOrEqual(1);
  }
};

describe('купівля банку', () => {
  it('план і дійсність збігаються: капітал, Н2, клієнти, кредити, відділення', () => {
    const { sim, rival } = ready(true);
    const plan = takeoverPlan(sim, rival);
    const before = { equity: toMln(sim.equity()), clients: depositsState(sim).clients, loans: toMln(retailPortfolio(sim)), npl: toMln(retailNpl(sim)), offices: branchCount(sim), profit: sim.incomeToDate().netProfit.minor };
    expect(act(sim, 'rivals.buy', { id: rival.id })).toBeNull();

    expect(toMln(sim.equity())).toBeCloseTo(before.equity - toMln(plan.worst.burden), 3);
    expect(sim.ratios().h2).toBeCloseTo(plan.worst.h2, 3);
    expect(sim.ratios().h2).toBeGreaterThanOrEqual(DEAL_H2 - 1e-6);
    expect(depositsState(sim).clients).toBe(before.clients + plan.clients);
    expect(toMln(retailPortfolio(sim))).toBeCloseTo(before.loans + plan.worst.loans, 3);
    expect(toMln(retailNpl(sim))).toBeCloseTo(before.npl + plan.worst.npl, 3);
    expect(branchCount(sim)).toBe(before.offices + plan.offices);
    // Купівля — не прибуток і не збиток цього кварталу.
    expect(sim.incomeToDate().netProfit.minor).toBe(before.profit);
    cohortsMatch(sim);
    expect(sim.balanceSheet().totalAssets.minor).toBe(sim.balanceSheet().totalLiabilities.minor + sim.balanceSheet().totalEquity.minor);
  });

  it('куплений банк зникає з ринку, і його справи більше не живуть окремо', () => {
    const { sim, rival } = ready(true);
    act(sim, 'rivals.buy', { id: rival.id });
    expect(rival.yours).toBe(true);
    expect(livingRivals(sim)).not.toContain(rival);
    expect(Object.values(rival.branches).every((n) => n === 0)).toBe(true);
    expect(act(sim, 'rivals.buy', { id: rival.id })).toMatch(/закрито/);
    expect(act(sim, 'rivals.campaign', { id: rival.id })).not.toBeNull();
    for (let i = 0; i < 30 && sim.state.isAlive; i += 1) {
      week(sim);
      cohortsMatch(sim);
    }
    // Рахунки за пів року перенесено, і друга система більше не коштує грошей.
    expect(takeoverState(sim).merger).toBeNull();
  });

  it('збереження з купівлею через справу відтворюється до копійки', () => {
    for (const seed of [101, 202, 303, 404]) {
      const sim = createSimulation('crisis-2014', { seed });
      while (sim.state.isAlive && takeoverState(sim).deals.length === 0) {
        for (const r of livingRivals(sim)) if (r.id === 'chumak') act(sim, 'rivals.audit', { id: r.id });
        const offer = sim.openCases.find((c) => c.kind === 'takeover');
        const choice = offer?.options.find((o) => o.id === 'buy' || o.id === 'fund');
        if (offer && choice) act(sim, RESOLVE_CASE, { id: offer.id, option: choice.id });
        week(sim);
      }
      if (!sim.state.isAlive) continue;
      for (let i = 0; i < 6 && sim.state.isAlive; i += 1) week(sim);
      const copy = replayGame(saveGame('crisis-2014', seed, sim));
      expect(copy.equity().minor).toBe(sim.equity().minor);
      expect(copy.commandLog).toEqual(sim.commandLog);
      expect(takeoverState(copy).deals).toEqual(takeoverState(sim).deals);
      return;
    }
    throw new Error('Жодного разу не купили');
  });

  it('гроші акціонерів у справі беруться один раз і відтворюються', () => {
    for (const seed of [101, 202, 303, 404, 505, 606]) {
      const sim = createSimulation('crisis-2022', { seed });
      // Без грошей акціонерів цей банк не доживе й до лютого.
      act(sim, 'board.capital', { mln: Math.floor(toMln(injectionLimit(sim).limit)) });
      while (sim.state.isAlive && takeoverState(sim).deals.length === 0) {
        if (sim.ticks >= 48) for (const r of livingRivals(sim)) if (r.id === 'chumak') act(sim, 'rivals.audit', { id: r.id });
        const offer = sim.openCases.find((c) => c.kind === 'takeover' && c.options.some((o) => o.id === 'fund'));
        if (offer) {
          const injected = sim.journal.balance(ACC.shareCapital).minor;
          act(sim, RESOLVE_CASE, { id: offer.id, option: 'fund' });
          expect(sim.journal.balance(ACC.shareCapital).minor).toBeGreaterThan(injected);
          expect(takeoverState(sim).deals).toHaveLength(1);
          expect(sim.commandLog.filter((c) => c.type === 'board.capital')).toHaveLength(1);
          const copy = replayGame(saveGame('crisis-2022', seed, sim));
          expect(copy.equity().minor).toBe(sim.equity().minor);
          return;
        }
        week(sim);
      }
    }
    throw new Error('Акціонери жодного разу не допомогли');
  });

  it('без перевірки видно лише чутки, а капіталу треба на найгірший випадок', () => {
    const { sim, rival } = ready(false);
    const blind = takeoverPlan(sim, rival);
    expect(blind.best.badShare).toBeLessThan(blind.worst.badShare);
    act(sim, 'rivals.buy', { id: rival.id });
    const [deal] = takeoverState(sim).deals;
    const burden = deal ? toMln(deal.burden) : NaN;
    expect(burden).toBeGreaterThanOrEqual(toMln(blind.best.burden) - 1e-6);
    expect(burden).toBeLessThanOrEqual(toMln(blind.worst.burden) + 1e-6);
  });

  it('велетня, міцний банк і другий банк поспіль купити не можна', () => {
    const { sim, rival } = ready(true);
    const strong = livingRivals(sim).find((r) => r.id === 'alpen') as Rival;
    expect(act(sim, 'rivals.buy', { id: 'kasa' })).toMatch(/не продається/);
    expect(act(sim, 'rivals.buy', { id: strong.id })).toMatch(/не продає/);
    act(sim, 'rivals.buy', { id: rival.id });
    const next = livingRivals(sim).find((r) => isShaky(r));
    if (next) expect(act(sim, 'rivals.buy', { id: next.id })).toMatch(/об’єднання/);
  });

  it('купівля — ставка, а не подарунок: миттєво вартість лише меншає', () => {
    const { sim, rival } = ready(true);
    const before = valueCreated(sim).minor;
    act(sim, 'rivals.buy', { id: rival.id });
    expect(valueCreated(sim).minor).toBeLessThan(before);
    expect(rivalsState(sim).rivals.some((r) => r.yours)).toBe(true);
  });
});
