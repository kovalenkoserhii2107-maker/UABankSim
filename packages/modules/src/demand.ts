/**
 * Попит: яку частку українського ринку бачить ваш банк.
 *
 * Модель вибору проста: клієнт зважує, чи чув він про вас, чи є ви поруч, чи
 * довіряє вам і чи хороша ціна. Частка насичується сама — подвоїти невелику
 * частку легко, велику — ні, — тож зростання не вибухає.
 */

import { digitalPoints } from './projects.ts';
import { retailPoints } from './network.ts';
import { pressure } from './rivals.ts';
import { clamp } from './shared.ts';
import type { SimView } from '@uabanksim/core';

type Market = Pick<SimView, 'state' | 'macro'>;

/** Частка ринку, що припадає на одну "точку" за середньої впізнаваності. */
const SHARE_PER_POINT = 2.1e-4;

/** Базова присутність: мережа й застосунок, помножені на впізнаваність. */
export function presence(view: Market): number {
  const points = retailPoints(view) + digitalPoints(view);
  return points * SHARE_PER_POINT * (0.4 + 1.6 * view.state.brandAwareness);
}

/** Довіра як множник: за репутації 0,6 — одиниця. */
export const trustFactor = (view: Pick<SimView, 'state'>): number =>
  Math.pow(clamp(view.state.reputation, 0.02, 1) / 0.6, 1.4);

/**
 * Частка ринку з урахуванням ціни.
 * @param market на якому ринку змагаємось: тиск сусідів там і там різний.
 * @param priceAdvantage ваша пропозиція проти ринкової: 1 — однаково, 1,1 — на
 *   10% вигідніше для клієнта.
 */
export function marketShare(view: Market, market: 'deposits' | 'loans', priceAdvantage: number, elasticity: number): number {
  const pull = presence(view) * trustFactor(view) * Math.pow(clamp(priceAdvantage, 0.05, 5), elasticity);
  return pull / (pressure(view, market) + pull);
}
