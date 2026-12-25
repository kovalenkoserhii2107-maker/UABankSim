/** Купівля чужого банку: що всередині, чим стане ваш банк і чи витримає капітал. */

import { toMln, type Simulation } from '@uabanksim/core';
import {
  DEAL_H2,
  branchCount,
  depositsState,
  householdFunds,
  injectionLimit,
  isShaky,
  livingRivals,
  rivalInfo,
  saleRefusal,
  takeoverPlan,
  takeoverState,
  type Rival,
  type TakeoverPlan,
} from '@uabanksim/modules';
import { shortMln } from '../flow.ts';
import { count, esc, percent, plural, uah } from '../text.ts';
import { commandButton, table } from './common.ts';

const span = (low: string, high: string): string => (low === high ? low : `${low}…${high}`);

/** Чужі кредити однією смугою: живі, непевні, мертві й ті, що забере Фонд. */
function portfolio(plan: TakeoverPlan): string {
  const { best, worst, relief } = plan;
  const parts = [
    { kind: 'alive', share: 1 - worst.badShare, name: 'платять' },
    { kind: 'doubt', share: worst.badShare - best.badShare, name: 'невідомо' },
    { kind: 'dead', share: best.badShare * (1 - relief), name: 'мертві' },
    { kind: 'fund', share: best.badShare * relief, name: 'забере Фонд' },
  ].filter((p) => p.share > 0.004);
  return `<div class="book"><h4>Його кредити${plan.audited ? '' : ', за чутками'}</h4><div class="book__bar" aria-hidden="true">${parts.map((p) => `<i class="book--${p.kind}" style="flex:${p.share.toFixed(3)}"></i>`).join('')}</div>
    <ul>${parts.map((p) => `<li><i class="book--${p.kind}"></i>${p.name} <b>${percent(p.share, 0)}</b></li>`).join('')}</ul></div>`;
}

function placeWith(sim: Simulation, funds: number, without: Rival): number {
  return 1 + livingRivals(sim).filter((r) => r.id !== without.id && r.deposits > funds).length;
}

function comparison(sim: Simulation, r: Rival, plan: TakeoverPlan): string {
  const ratios = sim.ratios();
  const funds = householdFunds(sim);
  const { best, worst } = plan;
  const capital = (burden: number): string => shortMln((ratios.regulatoryCapital.minor - burden) / 1e8);
  const h2 = (v: number): string => (v > 2 ? 'з запасом' : v <= 0 ? 'немає' : percent(v));
  const now = 1 + livingRivals(sim).filter((x) => x.deposits > funds).length;
  return table(['', 'Зараз', 'Разом'], [
    ['Клієнтів', count(depositsState(sim).clients), count(depositsState(sim).clients + plan.clients)],
    ['Гроші людей', shortMln(funds), shortMln(funds + plan.deposits)],
    ['Місце на ринку', String(now), String(placeWith(sim, funds + plan.deposits, r))],
    ['Відділень', String(branchCount(sim)), String(branchCount(sim) + plan.offices)],
    ['Капітал', capital(0), span(capital(worst.burden.minor), capital(best.burden.minor))],
    ['Н2', h2(ratios.h2), span(h2(worst.h2), h2(best.h2))],
  ].map((row) => row.map(esc)), 'versus');
}

/** Кнопка до акціонерів, якщо їхніх грошей вистачить, щоб НБУ погодив угоду. */
function capitalButton(sim: Simulation, plan: TakeoverPlan): string {
  const wanted = Math.ceil(toMln(plan.worst.shortage) * 1.02);
  if (wanted <= 0 || !plan.audited) return '';
  const { limit, refusal } = injectionLimit(sim);
  if (refusal) return `<p class="hint">${esc(refusal)}.</p>`;
  if (wanted > toMln(limit)) return `<p class="hint">Акціонери дадуть щонайбільше ${esc(uah(limit))}. Цього замало.</p>`;
  return `${commandButton(sim, `Попросити в акціонерів ${wanted} млн ₴`, 'board.capital', { mln: wanted })}<p class="hint">Довіра ради −14, і до наступного року грошей більше не дадуть.</p>`;
}

export function takeoverBlock(sim: Simulation, r: Rival): string {
  const { title } = rivalInfo(r.id);
  if (r.id === 'kasa') return '';
  if (!isShaky(r)) return '<p class="hint">Купити його зараз не можна: справи йдуть непогано. Банки слабшають у кризу і тоді, коли в них переманюють клієнтів.</p>';
  const head = `<h3>Купити ${esc(title)}</h3>`;
  if (sim.state.isDeputised('board')) return `<section class="deal">${head}<p class="hint">Про купівлю банку домовляється той, хто працює з радою та акціонерами. Зараз це не ви.</p></section>`;
  const plan = takeoverPlan(sim, r);
  const checking = takeoverState(sim).pending === r.id;
  const closed = saleRefusal(sim, r);
  const lead = plan.audited
    ? `Прийде ${count(plan.clients)} клієнтів. Капіталу піде ${uah(plan.worst.burden)}: стільки коштують чужі помилки.`
    : `Власник просить ${uah(plan.price)}. Та справжня ціна — мертві кредити, і скільки їх, він не каже.`;
  const fund = plan.relief > 0
    ? `<p class="hint">Банк на межі, тому Фонд гарантування забере ${percent(plan.relief, 0)} мертвих кредитів. Що гірші його справи, то більше. Але може й не дожити.</p>`
    : '<p class="hint">Коли банк опиниться на самій межі, частину мертвих кредитів забере Фонд гарантування. Чекати дешевше, але його можуть закрити раніше.</p>';
  const audit = plan.audited ? '' : checking
    ? '<p class="notice">Аудитори вже там. Відповідь покладуть вам на стіл.</p>'
    : commandButton(sim, `Перевірити за ${uah(plan.auditCost)}, ${plural(2, 'тиждень', 'тижні', 'тижнів')}`, 'rivals.audit', { id: r.id }, { className: 'button--main', explain: closed !== null });
  // Умови продажу пояснює перша кнопка; двічі те саме не повторюємо.
  const buy = checking ? '' : commandButton(sim, plan.audited ? `Купити за ${uah(plan.price)}` : `Купити всліпу за ${uah(plan.price)}`, 'rivals.buy', { id: r.id }, { className: plan.audited ? 'button--main' : '', explain: plan.audited || closed === null });
  return `<section class="deal">${head}<p>${esc(lead)}</p>${portfolio(plan)}${comparison(sim, r, plan)}<div class="action">${audit}${buy}${closed ? '' : capitalButton(sim, plan)}</div>${fund}<p class="hint">НБУ погодить купівлю, якщо після неї Н2 буде не менше ${percent(DEAL_H2)}.</p></section>`;
}

/** Куплений банк: чим усе скінчилось. */
export function dealBody(sim: Simulation, r: Rival): string {
  const { deals, merger } = takeoverState(sim);
  const deal = deals.find((d) => d.id === r.id);
  if (!deal) return '';
  const left = merger?.id === r.id ? merger : null;
  const progress = !left ? '<p>Рахунки перенесено. Тепер це один банк.</p>'
    : `<p class="notice">${left.until === null ? 'Два банки ще живуть окремо.' : `Рахунки переносять, ще ${plural(Math.max(1, left.until - sim.ticks), 'тиждень', 'тижні', 'тижнів')}.`} Дві системи коштують ${esc(uah(left.monthly))} на місяць.</p>`;
  return `<p>Ви купили цей банк: ${esc(sim.calendar.format(deal.week))}.</p>${progress}${table(['', 'За угодою'], [
    ['Заплатили власнику', uah(deal.price)],
    ['Капіталу пішло', uah(deal.burden)],
    ['Прийшло клієнтів', count(deal.clients)],
    ['Їхніх грошей', shortMln(deal.deposits)],
    ['Кредитів', shortMln(deal.loans)],
    ['Із них мертвих', shortMln(deal.bad)],
    ['Відділень', String(deal.branches)],
  ].map((row) => row.map(esc)), 'versus')}`;
}
