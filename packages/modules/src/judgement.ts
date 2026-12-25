/**
 * Здоровий глузд банкіра: обережні правила, якими керуються і заступники, і
 * порадник. Одне місце — щоб порада гравцеві ніколи не суперечила тому, що
 * зробив би на його місці заступник.
 */

import { toMln, type SimView } from '@uabanksim/core';
import { depositsState } from './deposits.ts';
import { REGIONS, networkState, type BranchType, type RegionId } from './network.ts';
import { PROJECTS, projectsState, type ProjectDefinition } from './projects.ts';
import { elbowRoom } from './rivals.ts';
import { clamp, spendable } from './shared.ts';
import { SECURED, SECURED_PRODUCTS, launchCost, securedState, type SecuredProduct } from './secured.ts';
import { usdPosition, usdPurchaseLimit } from './treasury.ts';

/** Поріг скорингу: суворіший, коли росте прострочка, приходить криза або бракує капіталу. */
export function fittingCutoff(view: SimView): number {
  const ratios = view.ratios();
  const capital = clamp((0.16 - ratios.h2) * 5, 0, 0.45);
  // Капіталу з великим запасом немає сенсу простоювати.
  const idle = clamp((ratios.h2 - 0.35) * 0.25, 0, 0.1);
  return clamp(0.56 - idle + view.macro.stress * 0.18 + clamp(ratios.nplRatio - 0.12, 0, 0.3) * 0.6 + capital, 0.45, 0.97);
}

export const fittingBondShare = (view: SimView): number =>
  view.macro.stress > 0.5 ? 0.15 : view.ratios().lcr > 2 ? 0.5 : 0.25;

/** Угода, що наближає валютну позицію до нуля, млн $: скільки дозволить ринок. */
export const closingTrade = (view: SimView): number => Math.min(-toMln(usdPosition(view)), toMln(usdPurchaseLimit(view)));

/** Угоди укладають із точністю до 10 тисяч доларів, округлюючи вниз. */
export const roundTrade = (usd: number): number => Math.floor(usd * 100) / 100;

/** Чи час розвиватись, а не рятуватись. */
export function isHealthy(view: SimView): boolean {
  const ratios = view.ratios();
  return ratios.h2 > 0.18 && ratios.lcr > 1.4 && view.macro.stress < 0.55;
}

/** Перший внесок: у грозу просимо більше, бо й застава дешевшає. */
export const fittingDown = (view: SimView, product: SecuredProduct): number =>
  Math.round((SECURED[product].down - 0.05 + view.macro.stress * 0.25) * 20) / 20;

/** Довгі кредити чекають, коли бракує капіталу, готових грошей або спокою. */
export function shouldPauseSecured(view: SimView): boolean {
  const { h2, lcr } = view.ratios();
  return h2 < 0.13 || lcr < 1.2 || view.macro.stress > 0.75;
}

/** Який кредит під заставу почати наступним: спершу авто, бо він коротший. */
export function nextSecured(view: SimView): SecuredProduct | undefined {
  const { offers } = securedState(view);
  const id = SECURED_PRODUCTS.find((p) => !offers[p].launched);
  return id && isHealthy(view) && launchCost(view, id).minor <= spendable(view).minor * 0.12 ? id : undefined;
}

/** Проєкти, що не з'їдять більше восьмої частини вільних коштів, за порядком користі. */
export function affordableProjects(view: SimView): readonly ProjectDefinition[] {
  const free = toMln(spendable(view));
  const { clients } = depositsState(view);
  return PROJECTS.filter(
    (p) =>
      p.id !== 'generators' &&
      p.id !== 'cash-service' &&
      (p.id !== 'processing' || clients >= 150_000) &&
      p.cost * view.macro.marketSize <= free * 0.12,
  );
}

export function nextProject(view: SimView): ProjectDefinition | undefined {
  const { done, running } = projectsState(view);
  const { year, month } = view.date;
  return affordableProjects(view).find(
    (p) =>
      !done.has(p.id) &&
      !running.has(p.id) &&
      (!p.requires || done.has(p.requires)) &&
      (!p.availableFrom || year * 12 + month >= p.availableFrom[0] * 12 + p.availableFrom[1]),
  );
}

/** Де відкрити наступну точку: область, у якій на одиницю попиту вас найменше. */
export function nextSite(view: SimView): { readonly region: RegionId; readonly type: BranchType } | undefined {
  const { branches } = networkState(view);
  const load = (region: RegionId): number => Object.values(branches[region]).reduce((a, b) => a + b, 0);
  const crowd = (r: (typeof REGIONS)[number]): number => load(r.id) / (r.weight * elbowRoom(view, r.id));
  const region = [...REGIONS].sort((a, b) => crowd(a) - crowd(b))[0];
  return region && { region: region.id, type: toMln(spendable(view)) > 400 ? 'full' : 'universal' };
}
