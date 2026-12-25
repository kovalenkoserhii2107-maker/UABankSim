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
import { acquiringState } from './acquiring.ts';
import { boardState, injectionLimit } from './board.ts';
import { depositsState } from './deposits.ts';
import { affordableProjects, canGrowAcquiring, closingTrade, fittingBondShare, fittingCutoff, fittingDown, isHealthy, nextSecured, nextSite, readyForAcquiring, roundTrade, shouldPauseSecured } from './judgement.ts';
import { lendingState } from './lending.ts';
import { branchCount, networkState } from './network.ts';
import { SECURED_PRODUCTS, securedState } from './secured.ts';
import { clamp } from './shared.ts';

/** Передає заступникам усі напрями, які зараз веде гравець. */
export function delegateEverything(sim: Pick<Simulation, 'state' | 'dispatch'>): void {
  for (const area of ALL_AREAS) {
    if (!sim.state.isDeputised(area)) sim.dispatch({ type: DELEGATE, params: { area, on: true } });
  }
}

export function createDeputies(): SimModule {
  return {
    id: 'deputies',
    dependsOn: ['deposits', 'lending', 'secured', 'corporate', 'acquiring', 'treasury', 'network', 'regulator', 'board'],
    setup(ctx: SimContext) {
      let baseMarketing: number | null = null;
      const act = (type: string, params: Command['params'] = {}): boolean => ctx.dispatch({ type, params }).ok;

      ctx.bus.on(CoreEvents.weekBegin, () => {
        if (ctx.state.isDeputised('retail')) runRetail(ctx, act);
        if (ctx.state.isDeputised('corporate')) runCorporate(ctx, act);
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

  const target = fittingCutoff(ctx);
  act('lending.cutoff', { value: lending.cutoff + (target - lending.cutoff) * 0.25 });
  act('lending.markup', { value: macro.stress * 0.03 });

  const { offers } = securedState(ctx);
  const pause = shouldPauseSecured(ctx);
  for (const product of SECURED_PRODUCTS) {
    const offer = offers[product];
    if (!offer.launched) continue;
    if (offer.open === pause) act('secured.open', { product, on: !pause });
    act('secured.down', { product, value: fittingDown(ctx, product) });
  }
  const next = ctx.calendar.isMonthStart(ctx.week) && ctx.week >= 8 ? nextSecured(ctx) : undefined;
  if (next) act('secured.open', { product: next, on: true });
}

function runCorporate(ctx: SimContext, act: Act): void {
  const { launched, growing } = acquiringState(ctx);
  if (launched) {
    const grow = canGrowAcquiring(ctx);
    if (grow !== growing) act('acquiring.grow', { on: grow });
  } else if (ctx.week >= 8 && ctx.calendar.isMonthStart(ctx.week) && readyForAcquiring(ctx)) act('acquiring.launch');
}

function runTreasury(ctx: SimContext, act: Act): void {
  act('treasury.bonds', { share: fittingBondShare(ctx) });
  // Валютну позицію тримаємо закритою.
  const usd = closingTrade(ctx);
  if (Math.abs(usd) > 0.05) act('treasury.fx', { usd: roundTrade(usd) });
}

function runNetwork(ctx: SimContext, act: Act, baseMarketing: number): void {
  const income = ctx.incomeOver(WEEKS_IN_YEAR / 2);
  const calm = ctx.macro.stress < 0.55;
  act('network.marketing', { mln: baseMarketing * ctx.macro.marketSize * (calm ? 1.4 : 0.6) });
  act('network.pay', { level: calm ? 1.08 : 1 });

  // Світло зникло — генератори важливіші за все.
  if (ctx.macro.blackout > 0) act('project.start', { id: 'generators' });
  if (!isHealthy(ctx) || !ctx.calendar.isMonthStart(ctx.week) || ctx.week < 8) return;

  for (const project of affordableProjects(ctx)) {
    if (act('project.start', { id: project.id })) return;
  }
  const network = networkState(ctx);
  if (network.building.length > 0 || income.netProfit.minor <= 0 || branchCount(ctx) > 60) return;
  const site = nextSite(ctx);
  if (site) act('network.open', site);
}

function runBoard(ctx: SimContext, act: Act): void {
  // Просимо грошей, коли інакше порушимо норматив, а не коли просто хочеться.
  if (ctx.ratios().h2 > RATIO_LIMITS.h2Min + 0.015) return;
  const { limit, refusal } = injectionLimit(ctx);
  if (refusal === null && boardState(ctx).confidence > 30) act('board.capital', { mln: Math.floor(toMln(limit)) });
}
