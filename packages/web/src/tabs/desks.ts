/** Робочі місця напрямів: роздріб, бізнес, казначейство, мережа. */

import { ACC, add, convert, scale, sum, toMln, type Money, type Simulation } from '@uabanksim/core';
import {
  BRANCH_TYPES,
  PROJECTS,
  RATINGS,
  REGIONS,
  WITHOUT_HUB,
  atPrices,
  bondDiscount,
  branchCount,
  businessFeeRate,
  clientEconomics,
  corporatePortfolio,
  corporateState,
  depositsState,
  inUah,
  interbankLimit,
  lendingState,
  networkState,
  nplPrice,
  projectCost,
  projectsState,
  refinancingLimit,
  refinancingRate,
  retailNpl,
  retailPortfolio,
  targetBusinessBalances,
  treasuryState,
  uptime,
  usdPosition,
  usdPurchaseLimit,
} from '@uabanksim/modules';
import { mln } from '@uabanksim/core';
import { stack } from '../charts.ts';
import { leverHtml } from '../levers.ts';
import { badge, count, decimal, esc, facts, mlnUah, percent, uah, weeksText } from '../text.ts';
import { areaBar, commandButton, section, table } from './common.ts';

export function retail(sim: Simulation): string {
  const d = depositsState(sim);
  const { cohorts, lastIssued } = lendingState(sim);
  const stage = (pick: 'stage1' | 'stage2' | 'stage3'): Money => sum(cohorts.map((c) => c[pick]));
  const [one, two, three] = [stage('stage1'), stage('stage2'), stage('stage3')];
  const economics = clientEconomics(sim);
  const { journal, macro } = sim;
  const usd = journal.balance(ACC.termDepositsRetail, 'USD');
  const part = (label: string, value: Money, text = uah(value)) => ({ label, value: toMln(value), text });
  return `${areaBar(sim, 'retail')}
    <div class="halves">
      ${section('Вклади', `${leverHtml(sim, 'rate-uah')}${leverHtml(sim, 'rate-usd')}<h3>Чиї гроші в банку</h3>${stack([
        part('Поточні рахунки, майже безкоштовні', journal.balance(ACC.currentAccountsRetail)),
        part('Строкові у гривні', journal.balance(ACC.termDepositsRetail)),
        part('Строкові в доларах', convert(usd, 'UAH', macro.fx.USD), `${uah(usd)}`),
      ])}`)}
      ${section('Кредити', `${leverHtml(sim, 'cutoff')}${leverHtml(sim, 'markup')}<h3>Портфель: ${esc(uah(retailPortfolio(sim)))}</h3>${stack([
        part('Платять', one),
        part('Прострочили, ще можуть повернутись', two),
        part('Не платять', three),
      ])}<div class="action">${commandButton(sim, `Продати неплатників за ${uah(scale(retailNpl(sim), nplPrice(sim)))}`, 'lending.sell-npl', {}, { explain: true })}</div>`)}
    </div>
    ${section('Клієнти', facts([
      ['Усього', count(d.clients)],
      ['Отримують зарплату в нас', count(d.payrollClients)],
      ['Дохід із клієнта на місяць', `${decimal(economics.fee, 1)} ₴`],
      ['Процесинг на місяць', `${decimal(economics.cost, 1)} ₴`],
      ['Видано минулого тижня', uah(lastIssued)],
    ]))}`;
}

const STAGE = { 1: ['good', 'платить'], 2: ['warn', 'ризик'], 3: ['bad', 'дефолт'] } as const;

export function business(sim: Simulation): string {
  const { loans } = corporateState(sim);
  const balance = sim.journal.balance(ACC.currentAccountsCorporate);
  const rows = [...loans]
    .sort((a, b) => inUah(sim, b.principal).minor - inUah(sim, a.principal).minor)
    .map((l) => [
      `${esc(l.name)}<small>${esc(l.sector)}</small>`,
      esc(uah(l.principal)),
      esc(percent(l.rate)),
      `<span title="${esc(RATINGS[l.rating].note)}">${l.rating}</span>`,
      esc(percent(l.collateral, 0)),
      l.stage === 3 ? 'продаємо заставу' : `${Math.ceil(l.left / 4)} міс.`,
      badge(STAGE[l.stage][0], STAGE[l.stage][1]) + (l.restructured && l.stage !== 3 ? '<small>відстрочено</small>' : ''),
    ]);
  return `${areaBar(sim, 'corporate')}
    ${section('Рахунки бізнесу', facts([
      ['Залишки зараз', uah(balance)],
      ['Куди йдуть', mlnUah(targetBusinessBalances(sim))],
      ['Комісії на місяць', uah(scale(balance, businessFeeRate(sim)))],
      ['Кредитний портфель', uah(corporatePortfolio(sim))],
    ]) + '<p class="hint">Компанії обирають банк за мережею (повноформатні відділення й дирекції), репутацією та тим, чи кредитуєте ви їх. Заявки приходять до Кабінету.</p>')}
    ${section('Кредити компаніям', rows.length > 0 ? table(['Позичальник', 'Борг', 'Ставка', 'Рейтинг', 'Застава', 'Лишилось', 'Стан'], rows, 'wide') : '<p class="hint">Жодного. Щойно компанія попросить кредит, справа з’явиться в Кабінеті.</p>')}`;
}

export function treasury(sim: Simulation): string {
  const { journal, macro } = sim;
  const state = treasuryState(sim);
  const position = usdPosition(sim);
  const uahPosition = toMln(position) * macro.fx.USD;
  const part = (label: string, value: Money) => ({ label, value: toMln(value), text: uah(value) });
  const loss = sum(state.bonds.map((b) => scale(b.nominal, bondDiscount(sim, b))));
  const nostroUsd = journal.balance(ACC.nostroBanks, 'USD');
  const debts = add(journal.balance(ACC.interbankTaken), journal.balance(ACC.nbuRefinancing));
  const locked = sim.state.isDeputised('treasury') || !sim.state.isAlive;
  const toClose = Math.min(Math.abs(toMln(position)), position.minor < 0 ? toMln(usdPurchaseLimit(sim)) : Infinity);
  const close = Math.floor(toClose * 100) / 100;
  return `${areaBar(sim, 'treasury')}
    <div class="halves">
      ${section('Ліквідність', `${stack([
        part('Коррахунок в НБУ', journal.balance(ACC.nostroNbu)),
        part('Готівка в касах', journal.balance(ACC.cashVault)),
        part('Депозитні сертифікати, повертаються за день', journal.balance(ACC.nbuCertificates)),
        part('ОВДП, заморожені на рік', journal.balance(ACC.governmentBonds)),
      ])}${leverHtml(sim, 'buffer')}${leverHtml(sim, 'bonds')}`)}
      ${section('Долари', `${facts([
        ['Курс НБУ', `${decimal(macro.fx.USD, 2)} ₴`],
        ['Відкрита позиція', `${uah(position)}`],
        ['До капіталу', percent(sim.ratios().fxPositionRatio)],
        ['Доларів на коррахунку', uah(nostroUsd)],
      ])}<p class="hint">${
        Math.abs(uahPosition) < 0.5
          ? 'Позицію закрито: зміна курсу банк не зачепить.'
          : `Кожна гривня росту курсу ${position.minor < 0 ? 'забирає' : 'приносить'} ${esc(mlnUah(Math.abs(toMln(position))))}.`
      } Межа НБУ — 10% капіталу. Цього тижня можна купити до ${esc(uah(usdPurchaseLimit(sim)))}.</p>
      <form class="inline" data-form="fx"><label for="fx-usd">Сума, млн $</label><input id="fx-usd" name="usd" type="number" min="0.01" step="0.01" value="${close > 0 ? close : 1}" inputmode="decimal" required${locked ? ' disabled' : ''} />
      <button class="button" type="submit" value="buy"${locked ? ' disabled' : ''}>Купити</button><button class="button" type="submit" value="sell"${locked ? ' disabled' : ''}>Продати</button></form>`)}
    </div>
    ${section('Запасні виходи', facts([
      ['Борги банкам і НБУ', uah(debts)],
      ['Дадуть на міжбанку', uah(interbankLimit(sim))],
      ['Дасть НБУ рефінансуванням', `${uah(refinancingLimit(sim))} під ${percent(refinancingRate(sim))}`],
      ['Втрати, якщо продати всі ОВДП сьогодні', uah(loss)],
    ]) + '<p class="hint">Коли грошей бракує, казначейство саме йде цими сходинками. Якщо й вони порожні, банк затримує платежі. Три тижні поспіль — кінець.</p>')}`;
}

export function network(sim: Simulation): string {
  const { branches, building } = networkState(sim);
  const locked = sim.state.isDeputised('network') || !sim.state.isAlive;
  const rows = REGIONS.map((region) => [
    `${region.title}<small>попит ×${decimal(region.weight, 2)}</small>`,
    ...BRANCH_TYPES.map((type) => {
      const pending = building.filter((b) => b.region === region.id && b.type === type.id).length;
      const params = { region: region.id, type: type.id };
      return `<div class="stepper">${commandButton(sim, '−', 'network.close', params, { name: `Закрити: ${type.title}, ${region.title}` })}<b>${branches[region.id][type.id]}${pending ? `<small>+${pending}</small>` : ''}</b>${commandButton(sim, '+', 'network.open', params, { name: `Відкрити: ${type.title}, ${region.title}` })}</div>`;
    }),
  ]);
  const price = (value: number): string => uah(atPrices(sim, mln(value)));
  const types = BRANCH_TYPES.map((t) => [
    `${esc(t.title)}<small>${esc(t.note)}</small>`,
    esc(price(t.cost)),
    esc(`${price(t.rent + t.payroll)}/міс.`),
    weeksText(t.weeks),
    `${decimal(t.points, 1)}`,
  ]);
  const state = projectsState(sim);
  const projects = PROJECTS.map((p) => {
    const left = state.running.get(p.id);
    const status = state.done.has(p.id)
      ? badge('good', 'працює')
      : left !== undefined
        ? badge('plain', `ще ${weeksText(left)}`)
        : commandButton(sim, `Почати за ${uah(projectCost(sim, p))}`, 'project.start', { id: p.id }, { explain: !locked });
    return `<li><div><h3>${esc(p.title)}</h3><p>${esc(p.effect)}</p></div><div class="project__side">${state.done.has(p.id) || left !== undefined ? '' : `<span>${weeksText(p.weeks)}</span>`}${status}</div></li>`;
  }).join('');
  return `${areaBar(sim, 'network')}
    ${section(`Відділення: ${branchCount(sim)}`, `${uptime(sim) < 1 ? `<p class="hint">Через відключення світла мережа працює на ${percent(uptime(sim), 0)}.</p>` : ''}${table(['Область', ...BRANCH_TYPES.map((t) => t.plural)], rows, 'branches')}
      <p class="hint">Без регіональної дирекції область витримує не більше ніж ${WITHOUT_HUB} відділення.</p>
      <details><summary>Скільки коштують відділення</summary>${table(['Тип', 'Відкрити', 'Утримувати', 'Будівництво', 'Охоплення'], types)}</details>`)}
    <div class="halves">${section('Люди', leverHtml(sim, 'pay'))}${section('Реклама', leverHtml(sim, 'marketing'))}</div>
    ${section('Проєкти', `<ul class="projects">${projects}</ul>`)}`;
}
