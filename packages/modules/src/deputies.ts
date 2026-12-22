/**
 * Заступники: ведуть напрями, яких гравець не має або які сам їм доручив.
 *
 * Вони користуються тими самими командами, що й гравець, і діють за простими
 * правилами — надійно, без блиску. Тому це одразу і кар'єрний режим, і кнопка
 * "доручити", і автопілот для перевірки балансу гри: сценарій, який заступники
 * не здатні хоча б пережити, зроблено нечесно.
 */

import {
  ALL_AREAS,
  CoreEvents,
  DELEGATE,
  PRIORITY,
  RATIO_LIMITS,
  RESOLVE_CASE,
  WEEKS_IN_YEAR,
  toMln,
  type Command,
  type SimContext,
  type SimModule,
  type Simulation,
} from '@uabanksim/core';
import { boardState, injectionLimit } from './board.ts';
import { depositsState } from './deposits.ts';
import { lendingState } from './lending.ts';
import { REGIONS, branchCount, networkState, type BranchType, type RegionId } from './network.ts';
import { PROJECTS } from './projects.ts';
import { clamp, spendable } from './shared.ts';
import { usdPosition, usdPurchaseLimit } from './treasury.ts';

/** Передає заступникам усі напрями, які зараз веде гравець. */
export function delegateEverything(sim: Pick<Simulation, 'state' | 'dispatch'>): void {
  for (const area of ALL_AREAS) {
    if (!sim.state.isDeputised(area)) sim.dispatch({ type: DELEGATE, params: { area, on: true } });
  }
}

export function createDeputies(): SimModule {
  return {
    id: 'deputies',
    dependsOn: ['deposits', 'lending', 'corporate', 'treasury', 'network', 'regulator', 'board'],
    setup(ctx: SimContext) {
      let baseMarketing: number | null = null;
      const act = (type: string, params: Command['params'] = {}): boolean => ctx.dispatch({ type, params }).ok;

      ctx.bus.on(CoreEvents.weekBegin, () => {
        if (ctx.state.isDeputised('retail')) runRetail(ctx, act);
        if (ctx.state.isDeputised('treasury')) runTreasury(ctx, act);
        if (ctx.state.isDeputised('network')) {
          baseMarketing ??= toMln(networkState(ctx).marketing);
          runNetwork(ctx, act, baseMarketing);
        }
        if (ctx.state.isDeputised('risk')) act('risk.prudence', { value: 1 });
        if (ctx.state.isDeputised('board')) runBoard(ctx, act);
      }, { priority: PRIORITY.market - 10 });

      // Справи свого напряму закривають наприкінці тижня, як радять фахівці.
      ctx.bus.on(CoreEvents.weekEnd, () => {
        for (const open of ctx.openCases) {
          if (!ctx.state.isDeputised(open.area)) continue;
          act(RESOLVE_CASE, { id: open.id, option: open.advice?.option ?? open.fallback });
        }
      }, { priority: PRIORITY.reporting + 100 });
    },
  };
}

type Act = (type: string, params?: Command['params']) => boolean;

function runRetail(ctx: SimContext, act: Act): void {
  const ratios = ctx.ratios();
  const deposits = depositsState(ctx);
  const lending = lendingState(ctx);
  const { macro } = ctx;

  // Менше ліквідності або більше паніки — вища ставка.
  const thirst = clamp((1.8 - Math.min(ratios.lcr, 4)) * 0.18, -0.12, 0.25) + deposits.panic * 0.35;
  act('deposits.rate', { currency: 'UAH', rate: macro.depositRate * (1 + thirst) });
  act('deposits.rate', { currency: 'USD', rate: macro.depositRateUsd * (1 + deposits.panic * 0.3) });

  // Скоринг жорсткішає, коли росте NPL, приходить криза або бракує капіталу.
  const capital = clamp((0.16 - ratios.h2) * 5, 0, 0.45);
  // Капіталу з великим запасом немає сенсу простоювати.
  const idle = clamp((ratios.h2 - 0.35) * 0.25, 0, 0.1);
  const target = clamp(0.56 - idle + macro.stress * 0.18 + clamp(ratios.nplRatio - 0.12, 0, 0.3) * 0.6 + capital, 0.45, 0.97);
  act('lending.cutoff', { value: lending.cutoff + (target - lending.cutoff) * 0.25 });
  act('lending.markup', { value: macro.stress * 0.03 });
}

function runTreasury(ctx: SimContext, act: Act): void {
  const ratios = ctx.ratios();
  act('treasury.bonds', { share: ctx.macro.stress > 0.5 ? 0.15 : ratios.lcr > 2 ? 0.5 : 0.25 });
  // Валютну позицію тримаємо закритою.
  const position = toMln(usdPosition(ctx));
  const trade = Math.min(-position, toMln(usdPurchaseLimit(ctx)));
  if (Math.abs(trade) > 0.05) act('treasury.fx', { usd: Math.floor(trade * 100) / 100 });
}

function runNetwork(ctx: SimContext, act: Act, baseMarketing: number): void {
  const income = ctx.incomeOver(WEEKS_IN_YEAR / 2);
  const ratios = ctx.ratios();
  const calm = ctx.macro.stress < 0.55;
  const healthy = ratios.h2 > 0.18 && ratios.lcr > 1.4 && calm;
  act('network.marketing', { mln: baseMarketing * ctx.macro.marketSize * (calm ? 1.4 : 0.6) });
  act('network.pay', { level: calm ? 1.08 : 1 });

  // Світло зникло — генератори важливіші за все.
  if (ctx.macro.blackout > 0) act('project.start', { id: 'generators' });
  if (!healthy || !ctx.calendar.isMonthStart(ctx.week) || ctx.week < 8) return;

  // Розвиваємось, лише коли проєкт не з'їдає більше чверті вільних коштів.
  const free = toMln(spendable(ctx));
  const clients = depositsState(ctx).clients;
  for (const project of PROJECTS) {
    if (project.id === 'generators' || project.id === 'cash-service') continue;
    if (project.id === 'processing' && clients < 150_000) continue;
    if (project.cost * ctx.macro.marketSize > free * 0.12) continue;
    if (act('project.start', { id: project.id })) return;
  }
  const network = networkState(ctx);
  if (network.building.length > 0 || income.netProfit.minor <= 0 || branchCount(ctx) > 60) return;
  const type: BranchType = free > 400 ? 'full' : 'universal';
  const region = [...REGIONS].sort((a, b) => load(ctx, a.id) / a.weight - load(ctx, b.id) / b.weight)[0];
  if (region) act('network.open', { region: region.id, type });
}

const load = (ctx: SimContext, region: RegionId): number =>
  Object.values(networkState(ctx).branches[region]).reduce((a, b) => a + b, 0);

function runBoard(ctx: SimContext, act: Act): void {
  // Просимо грошей, коли інакше порушимо норматив, а не коли просто хочеться.
  if (ctx.ratios().h2 > RATIO_LIMITS.h2Min + 0.015) return;
  const { limit, refusal } = injectionLimit(ctx);
  if (refusal === null && boardState(ctx).confidence > 30) act('board.capital', { mln: Math.floor(toMln(limit)) });
}
