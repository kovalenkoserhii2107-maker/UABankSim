/** Термінали в магазинах: хто скільки бере з покупки, умови для крамниць і договори з мережами. */

import type { Simulation } from '@uabanksim/core';
import {
  SCHEME_FEE,
  acquiringState,
  chainProfit,
  chainTerminals,
  launchAcquiringCost,
  lastMonth,
  merchantBalances,
  ownCards,
  processingFee,
  shopFee,
  shopOffer,
  terminalPrice,
  type Chain,
} from '@uabanksim/modules';
import { choiceHtml } from '../levers.ts';
import { receipt, storefront, type Slice } from '../terminals.ts';
import { badge, count, esc, facts, mlnUah, percent, plural, uah } from '../text.ts';
import { commandButton } from './common.ts';

const perMonth = (hryvnias: number): string => `${hryvnias < 0 ? '−' : ''}${mlnUah(Math.abs(hryvnias) / 1e6)}`;

/** Той самий чек двічі: чужа картка годує інших, своя — вас. */
function receipts(sim: Simulation): string {
  const fee = shopFee(sim) * 100;
  const processing = processingFee(sim) * 100;
  const [issuer, scheme] = [sim.macro.interchange * 100, SCHEME_FEE * 100];
  const own = (value: number): Slice => ({ label: value >= 0 ? 'Лишається вам' : 'Доплачуєте ви', value, kind: value >= 0 ? 'own' : 'loss' });
  const cost: Slice = { label: 'Обробка платежу', value: processing, kind: 'processing' };
  return `<section class="till"><h3>Куди йде комісія з покупки на 100 ₴</h3><div class="slips">${receipt('Чужа картка', 'Покупець — клієнт іншого банку', [
    { label: 'Банк покупця', value: issuer, kind: 'issuer' }, { label: 'Visa чи Mastercard', value: scheme, kind: 'scheme' }, cost, own(fee - issuer - scheme - processing),
  ], fee)}${receipt('Ваша картка', 'Покупець — ваш клієнт', [cost, own(fee - processing)], fee)}</div>
    <p class="hint">Вашою карткою платять ${esc(percent(ownCards(sim)))} покупців. Більше клієнтів — більше чеків праворуч.</p></section>`;
}

function chainRow(sim: Simulation, chain: Chain): string {
  const profit = chainProfit(sim, chain);
  return `<li>${storefront(chain.id)}<div><b>${esc(chain.name)}</b><small>${esc(plural(chain.terminals, 'термінал', 'термінали', 'терміналів'))} під ${esc(percent(chain.fee, 2))}, ще ${esc(plural(Math.max(1, Math.ceil(chain.left / 4)), 'місяць', 'місяці', 'місяців'))}</small></div><p>${badge(profit > 0 ? 'good' : 'bad', perMonth(profit))}<small>за місяць</small></p></li>`;
}

export function acquiringBody(sim: Simulation): string {
  const state = acquiringState(sim);
  const offer = shopOffer(sim, state.markup, state.rent);
  if (!state.launched) {
    return `${receipts(sim)}${facts([
      ['Крамниць погодиться', count(offer.shops)],
      ['Термінал лишає за місяць', `${count(offer.monthly)} ₴`],
      ['Один термінал коштує', `${count(terminalPrice(sim))} ₴`],
      ['Окупиться', offer.payback === null ? 'ніколи' : `за ${plural(Math.max(1, Math.ceil(offer.payback)), 'місяць', 'місяці', 'місяців')}`],
    ])}<div class="action">${commandButton(sim, `Почати за ${uah(launchAcquiringCost(sim))}`, 'acquiring.launch', {}, { className: 'button--main', explain: true })}</div>
    <p class="hint">Далі термінали ставляться самі, доки є охочі крамниці. Великі мережі пришлють листа окремо.</p>`;
  }
  const month = lastMonth(sim);
  const toggle = commandButton(sim, state.growing ? 'Не ставити нових' : 'Ставити далі', 'acquiring.grow', { on: !state.growing }, { className: state.growing ? '' : 'button--main', explain: true });
  const chains = state.chains.length > 0
    ? `<ul class="stores">${state.chains.map((c) => chainRow(sim, c)).join('')}</ul>`
    : '<p class="hint">Поки жодної. Коли мережа обиратиме банк, її лист з’явиться на головному екрані.</p>';
  return `${receipts(sim)}${facts([
    ['Заробили за місяць, до зносу', perMonth(month.profit)],
    ['Через термінали пройшло', perMonth(month.turnover)],
    ['Крамниці', `${count(state.shops)} з ${count(Math.max(state.shops, offer.shops))} охочих`],
    ['Каси мереж', count(chainTerminals(sim))],
    ['Виручка на рахунках', mlnUah(merchantBalances(sim))],
    ...(state.spare > 0 ? [['На складі', plural(state.spare, 'термінал', 'термінали', 'терміналів')] as const] : []),
  ])}
    <div class="action">${toggle}</div>${sim.macro.blackout > 0.1 ? `<p class="hint">Без світла зв’язок рветься: проходить лише ${esc(percent(1 - sim.macro.blackout * 0.35, 0))} оплат.</p>` : ''}
    ${choiceHtml(sim, 'tariff')}${choiceHtml(sim, 'rent')}<h3>Мережі магазинів</h3>${chains}`;
}

/** Короткий вхід із «Рахунків бізнесу». */
export function acquiringTeaser(sim: Simulation): string {
  const { launched } = acquiringState(sim);
  const { profit } = lastMonth(sim);
  return `<button type="button" class="teaser" data-do="sheet" data-value="acquiring" id="open-acquiring">${storefront(1)}<span><b>Термінали в магазинах</b><small>${launched ? `Заробили за місяць ${esc(perMonth(profit))}` : 'Ще не працюють. Магазини платять за кожну покупку карткою й тримають виручку у вас.'}</small></span></button>`;
}
