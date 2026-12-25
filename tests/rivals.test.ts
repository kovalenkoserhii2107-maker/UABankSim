import { describe, expect, it } from 'vitest';
import { RESOLVE_CASE, toMln, type OpenCase, type Simulation } from '@uabanksim/core';
import { createSimulation, replayGame, saveGame } from '@uabanksim/data';
import {
  CAMPAIGN_PAUSE,
  branchCount,
  campaignPlan,
  depositsState,
  elbowRoom,
  livingRivals,
  marketRank,
  pressure,
  rivalsState,
  valueCreated,
  type Rival,
  type RivalId,
} from '@uabanksim/modules';
import { SCENARIO_IDS, act, deputies, ledgerGap, own, play } from './helpers.ts';

const SEEDS = [1, 2, 3, 4, 5, 6];
const rival = (sim: Simulation, id: RivalId): Rival => rivalsState(sim).rivals.find((r) => r.id === id) as Rival;
const closed = (sim: Simulation): number => rivalsState(sim).rivals.filter((r) => r.closedWeek !== null).length;

/** Грає, доки не відкриється справа, на яку чекаємо. */
function until(id: 'crisis-2014' | 'sandbox', wanted: (open: OpenCase) => boolean): { sim: Simulation; open: OpenCase; seed: number } {
  for (const seed of SEEDS) {
    const sim = createSimulation(id, { seed });
    while (sim.state.isAlive) {
      for (const area of ['treasury', 'corporate', 'risk', 'board'] as const) if (!sim.state.isDeputised(area)) act(sim, 'area.delegate', { area, on: true });
      const open = sim.openCases.find(wanted);
      if (open) return { sim, open, seed };
      for (const other of sim.openCases) if (!sim.state.isDeputised(other.area)) act(sim, RESOLVE_CASE, { id: other.id, option: other.advice?.option ?? other.fallback });
      sim.tick();
    }
  }
  throw new Error('Потрібна справа так і не трапилась');
}

describe('конкуренти', () => {
  it.each(SCENARIO_IDS)('%s: на старті тиск нейтральний', (id) => {
    const sim = createSimulation(id, { seed: 1 });
    for (const kind of ['deposits', 'loans', 'clients'] as const) expect(pressure(sim, kind)).toBeCloseTo(1, 10);
    expect(elbowRoom(sim, 'kyiv')).toBe(1);
  });

  it('банк у телефоні з’являється лише після 2017-го', () => {
    const ids = (id: 'crisis-2014' | 'career'): string[] => rivalsState(createSimulation(id, { seed: 1 })).rivals.map((r) => r.id);
    expect(ids('crisis-2014')).not.toContain('pixel');
    expect(ids('career')).toContain('pixel');
    expect(ids('career')).not.toContain('promin');
  });

  it('помітного сусіда не лишають без відповіді: ваша щедра ставка піднімає чужу', () => {
    const rate = (ratio: number): number =>
      SEEDS.map((seed) => rival(play('career', own('retail', (s) => void act(s, 'deposits.follow', { currency: 'UAH', ratio })), { seed, weeks: 48 }), 'forsazh').depositRatio).reduce((a, b) => a + b) / SEEDS.length;
    expect(rate(1.4)).toBeGreaterThan(rate(0.9) + 0.03);
  });

  it('криза закриває слабких, а спокій — ні', () => {
    const crash = SEEDS.map((seed) => closed(play('crisis-2014', deputies, { seed })));
    expect(Math.min(...crash)).toBeGreaterThanOrEqual(1);
    const calm = SEEDS.map((seed) => closed(play('sandbox', deputies, { seed, weeks: 140 })));
    expect(calm.reduce((a, b) => a + b)).toBeLessThanOrEqual(1);
  });

  it('після краху сусіда в області вільніше, а його відділення можна забрати', () => {
    const { sim, open } = until('crisis-2014', (c) => c.kind === 'rival-collapse' && c.options.some((o) => o.id === 'takeover'));
    const dead = rival(sim, open.actor as RivalId);
    expect(livingRivals(sim)).not.toContain(dead);
    expect(Math.max(...(['kyiv', 'east', 'center'] as const).map((id) => elbowRoom(sim, id)))).toBeGreaterThan(1);
    const [branches, clients] = [branchCount(sim), depositsState(sim).clients];
    expect(act(sim, RESOLVE_CASE, { id: open.id, option: 'takeover' })).toBeNull();
    expect(branchCount(sim)).toBeGreaterThan(branches);
    expect(depositsState(sim).clients).toBeGreaterThan(clients);
    sim.tick();
    expect(ledgerGap(sim)).toBeLessThanOrEqual(1);
  });

  it('відповідь на чужу акцію відтворюється зі збереження', () => {
    const { sim, open, seed } = until('sandbox', (c) => c.kind === 'rival-promo');
    expect(act(sim, RESOLVE_CASE, { id: open.id, option: 'match' })).toBeNull();
    const offered = depositsState(sim).rates.UAH / sim.macro.depositRate;
    expect(offered).toBeGreaterThan(1.05);
    const restored = replayGame(JSON.parse(JSON.stringify(saveGame('sandbox', seed, sim))));
    expect(depositsState(restored).rates.UAH).toBe(depositsState(sim).rates.UAH);
    sim.run(6);
    restored.run(6);
    expect(restored.equity().minor).toBe(sim.equity().minor);
  });
});

describe('переманювання', () => {
  it('люди переходять від сусіда до вас, а повторити одразу не можна', () => {
    const sim = createSimulation('crisis-2022', { seed: 2 });
    sim.tick();
    const target = rival(sim, 'forsazh');
    const { people } = campaignPlan(sim, target);
    const [ours, theirs] = [depositsState(sim).clients, target.clients];
    expect(act(sim, 'rivals.campaign', { id: 'forsazh' })).toBeNull();
    expect(depositsState(sim).clients).toBe(ours + people);
    expect(target.clients).toBe(theirs - people);
    expect(act(sim, 'rivals.campaign', { id: 'chumak' })).toMatch(/Наступна кампанія/);
    sim.run(CAMPAIGN_PAUSE + 1);
    expect(sim.whyNot({ type: 'rivals.campaign', params: { id: 'chumak' } })).toBeNull();
  });

  it('постійні кампанії не озолочують: це ціна за клієнтів, а не дармові гроші', () => {
    const run = (hunt: boolean): number =>
      [1, 2, 3].map((seed) =>
        toMln(valueCreated(play('career', (sim) => {
          deputies(sim);
          if (hunt) {
            // Кампанію проводить гравець, тому на мить забирає мережу собі.
            act(sim, 'area.delegate', { area: 'network', on: false });
            act(sim, 'rivals.campaign', { id: 'forsazh' });
            act(sim, 'area.delegate', { area: 'network', on: true });
          }
        }, { seed, weeks: 150 })))).reduce((a, b) => a + b) / 3;
    const [quiet, loud] = [run(false), run(true)];
    expect(Math.abs(loud - quiet)).toBeLessThan(Math.abs(quiet) * 0.35);
  });

  it('місце на ринку рахує лише живих', () => {
    const sim = play('crisis-2014', deputies, { seed: 3 });
    const { place, of } = marketRank(sim);
    expect(of).toBe(livingRivals(sim).length + 1);
    expect(place).toBeLessThanOrEqual(of);
  });
});
