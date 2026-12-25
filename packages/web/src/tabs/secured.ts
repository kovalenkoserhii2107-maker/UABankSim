/** Житло й авто: кредити під заставу, їхня ціна й те, чи окупають вони вклади. */

import { ACC, RATIO_LIMITS, RISK_WEIGHTS, toMln, type Simulation } from '@uabanksim/core';
import {
  SECURED,
  SECURED_PRODUCTS,
  averageLtv,
  depositsState,
  housingProgram,
  launchCost,
  programRate,
  saleOffer,
  securedNpl,
  securedPortfolio,
  securedRate,
  securedState,
  securedYield,
  type SecuredProduct,
} from '@uabanksim/modules';
import { asset } from '../collateral.ts';
import { choiceHtml, leverHtml } from '../levers.ts';
import { badge, decimal, esc, facts, percent, uah } from '../text.ts';
import { commandButton } from './common.ts';

const PITCH: Readonly<Record<SecuredProduct, string>> = {
  car: 'П’ять років, машина в заставі. Не платять — продаємо її, але щороку вона дешевшає.',
  home: 'Двадцять років під одну ставку. Люди тримаються за житло до останнього, та за ці роки вклади встигнуть подорожчати.',
};

/** Скільки капіталу забирає сотня гривень кредиту. */
const capitalPerHundred = (account: string): string => `${decimal((RISK_WEIGHTS[account] ?? 1) * RATIO_LIMITS.h2Min * 100, 1)} ₴`;

/** Ножиці ставок: договір застиг, а вклади дорожчають. */
function scissors(sim: Simulation, id: SecuredProduct): string {
  const earn = securedYield(sim, id);
  if (earn === null) return '';
  const cost = depositsState(sim).rates.UAH;
  const top = Math.max(earn, cost, 0.01);
  const gap = earn - cost;
  const tone = gap > 0.03 ? 'good' : gap > 0 ? 'warn' : 'bad';
  const row = (label: string, value: number, kind: string): string => `<li><span>${label}</span><i><s class="${kind}" style="width:${((value / top) * 100).toFixed(1)}%"></s></i><b>${esc(percent(value))}</b></li>`;
  return `<div class="scissors"><h4>Чи окупаються видані кредити ${badge(tone, `${gap >= 0 ? '+' : '−'}${percent(Math.abs(gap))} на рік`)}</h4><ul>${row('Платять вам', earn, 'scissors__earn')}${row('Ви платите за вклади', cost, 'scissors__cost')}</ul>${
    tone === 'bad' ? '<p class="hint">Кожна гривня цих кредитів тепер збиткова. Чекати, доки вклади подешевшають, чи продати їх зі знижкою?</p>' : ''}</div>`;
}

function program(sim: Simulation): string {
  const state = housingProgram(sim);
  if (!state) return '';
  const on = securedState(sim).program;
  return `<div class="deal"><h4>«${esc(state.title)}» ${on ? badge('good', 'ви в програмі') : ''}</h4><p>Клієнт платить ${esc(percent(state.clientRate, 0))}, решту додає держава. Банк отримує ${esc(percent(programRate(sim)))}, і доплата росте разом зі ставками за вкладами.${on && securedState(sim).offers.home.down < state.minDown ? ` <b>Зараз заявок немає: програма вимагає внеску від ${esc(percent(state.minDown, 0))}.</b>` : ''}</p><div class="action">${
    commandButton(sim, on ? 'Вийти з програми' : 'Приєднатись', 'secured.program', { on: !on }, { className: on ? '' : 'button--main', explain: true })}</div></div>`;
}

function block(sim: Simulation, id: SecuredProduct): string {
  const { title, account, term } = SECURED[id];
  const offer = securedState(sim).offers[id];
  const debt = securedPortfolio(sim, id);
  const ltv = averageLtv(sim, id);
  const toggle = (label: string, on: boolean, main: boolean): string => commandButton(sim, label, 'secured.open', { product: id, on }, { className: main ? 'button--main' : '', explain: true });
  const state = offer.open ? badge('good', 'видаємо') : offer.launched ? badge('warn', 'на паузі') : badge('plain', 'ще не видаємо');
  const start = offer.launched ? toggle(offer.open ? 'Призупинити видачу' : 'Видавати знову', !offer.open, !offer.open) : toggle(`Почати за ${uah(launchCost(sim, id))}`, true, true);
  const { debt: healthy, price } = saleOffer(sim, id);
  const sale = healthy.minor > 0 ? `<details id="sell-${id}"><summary>Продати ці кредити</summary><p>Інший банк дає ${esc(uah(price))} за борги на ${esc(uah(healthy))}. ${price.minor < healthy.minor * 0.97 ? 'Знижка — за те, що ставка в них нижча за нинішню.' : ''}</p>${commandButton(sim, `Продати за ${uah(price)}`, 'secured.sell', { product: id }, { explain: true })}</details>` : '';
  return `<section class="loan" id="loan-${id}"><header>${asset(id, offer.down)}<div><h3>${esc(title)} ${state}</h3><p>${PITCH[id]}</p></div></header>
    ${facts([
      ['Ставка новим', percent(securedRate(sim, id, offer.markup))],
      ['Капіталу на 100 ₴ боргу', capitalPerHundred(account)],
      ...(toMln(debt) > 0 ? ([
        ['Нам винні', uah(debt)],
        ['З них не платять', percent(securedNpl(sim, id).minor / debt.minor)],
        ['Борг до ціни застав', percent(ltv ?? 0, 0)],
        ['Видали за тиждень', uah(offer.issued)],
      ] as const) : ([['Строк', `${term / 48} років`]] as const)),
    ])}
    <div class="action">${start}</div>${scissors(sim, id)}${id === 'home' ? program(sim) : ''}
    ${offer.launched ? `${choiceHtml(sim, `down-${id}`)}<details id="rate-${id}"><summary>Ставка: ${esc(percent(securedRate(sim, id, offer.markup)))}</summary>${leverHtml(sim, `markup-${id}`)}</details>${sale}` : ''}</section>`;
}

export const securedBody = (sim: Simulation): string =>
  `<p class="hint key-line"><i class="key asset__client"></i>вносить клієнт <i class="key asset__bank"></i>дає банк. Для порівняння: 100 ₴ готівкою забирають ${esc(capitalPerHundred(ACC.loansRetailCash))} капіталу.</p>${SECURED_PRODUCTS.map((id) => block(sim, id)).join('')}`;
