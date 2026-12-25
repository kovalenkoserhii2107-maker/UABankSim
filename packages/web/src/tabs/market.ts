/** Ринок: хто поруч, хто скільки платить і хто кого доганяє. */

import type { Simulation } from '@uabanksim/core';
import {
  REGIONS,
  branchCount,
  campaignPlan,
  cashLoanRate,
  depositsState,
  householdFunds,
  lendingState,
  isShaky,
  livingRivals,
  marketRank,
  offerRatio,
  placeText,
  rivalDepositRate,
  rivalInfo,
  rivalLoanRate,
  rivalsState,
  type Rival,
} from '@uabanksim/modules';
import { chart } from '../charts.ts';
import { shortMln } from '../flow.ts';
import { icon } from '../icons.ts';
import { boss, closedText, condition, logo, shortOf, signOf, speech, type BankId } from '../rivals.ts';
import type { Session } from '../session.ts';
import { badge, count, esc, percent, plural, uah } from '../text.ts';
import { commandButton, section, table } from './common.ts';
import { dealBody, takeoverBlock } from './takeover.ts';

const QUARTER = 12;
const times = (n: number, draw: (i: number) => string): string => Array.from({ length: n }, (_, i) => draw(i)).join('');

// --- Місто банків --------------------------------------------------------------------

/** Кожен поверх — удвічі більше грошей: інакше поруч із велетнем решту не видно. */
const FIRST_FLOOR = 125;
const floorsOf = (mln: number): number => Math.min(12, Math.max(1, 1 + Math.floor(Math.log2(Math.max(1, mln / FIRST_FLOOR)))));

function tower(id: BankId, floors: number, state: 'open' | 'shaky' | 'closed'): string {
  const base = 148;
  const top = base - floors * 11;
  // Малюнок не вищий за будинок: на телефоні ряди стоять щільно.
  const sky = top - (id === 'own' ? 32 : 8);
  const windows = times(floors * 4, (i) => `<rect class="${state !== 'closed' && (i * 7 + floors) % 5 ? 'lit' : 'pane'}" x="${15 + (i % 4) * 11}" y="${top + 3 + Math.floor(i / 4) * 11}" width="7" height="5"/>`);
  return `<svg class="bank-tower bank-tower--${state} brand--${id}" viewBox="0 ${sky} 72 ${184 - sky}" aria-hidden="true"><path class="bank-tower__wall" d="M10 ${top}h52V178H10z"/><path class="bank-tower__roof" d="M7 ${top - 5}h58v6H7z"/>${windows}
    ${id === 'own' ? `<path class="mast" d="M36 ${top - 5}v-22"/><path class="bank-tower__flag" d="M37 ${top - 27}c6-3 9 3 17 0v9c-8 3-11-3-17 0z"/>` : ''}
    <g transform="translate(24 ${base + 1})"><rect class="bank-tower__sign" width="24" height="24" rx="4"/><g fill="#fff">${signOf(id)}</g></g>
    ${state === 'shaky' ? `<path class="crack" d="M20 ${top}l7 13-6 9 8 14"/>` : ''}${state === 'closed' ? '<path class="planks" d="M8 158l56 14M64 156L8 174"/>' : ''}<path class="bank-tower__street" d="M0 178h72v6H0z"/></svg>`;
}

interface Standing {
  readonly id: BankId;
  readonly funds: number;
  readonly change: number | null;
  readonly state: 'open' | 'shaky' | 'closed';
}

function standings({ sim, history }: Session): readonly Standing[] {
  const before = history.length > QUARTER ? history[history.length - 1 - QUARTER] : undefined;
  const row = (id: BankId, funds: number, state: Standing['state']): Standing => {
    const old = before?.market[id];
    return { id, funds, state, change: old ? funds / old - 1 : null };
  };
  const { rivals } = rivalsState(sim);
  const open = [row('own', householdFunds(sim), 'open'), ...livingRivals(sim).map((r) => row(r.id, r.deposits, condition(r).tone === 'bad' ? 'shaky' : 'open'))];
  const closed = rivals.filter((r) => r.closedWeek !== null && !r.yours).map((r): Standing => ({ id: r.id, funds: 0, change: null, state: 'closed' }));
  return [...open.sort((a, b) => b.funds - a.funds), ...closed];
}

const billions = (mln: number): string => `${(mln / 1000).toLocaleString('uk-UA', { maximumFractionDigits: mln < 10_000 ? 1 : 0 })} млрд`;

function skyline(session: Session): string {
  const rows = standings(session).map((s, i) => {
    const change = s.change === null ? '<em>&nbsp;</em>' : Math.abs(s.change) < 0.005 ? '<em>=</em>' : `<em class="${s.change > 0 ? 'up' : 'down'}">${s.change > 0 ? '▲' : '▼'}${percent(Math.abs(s.change), 0)}</em>`;
    const text = s.state === 'closed' ? 'закрито' : billions(s.funds);
    const body = `${tower(s.id, s.state === 'closed' ? 2 : floorsOf(s.funds), s.state)}<b>${s.state === 'closed' ? '' : `<span class="sr">${i + 1}-е місце: </span>`}${esc(shortOf(s.id))}</b><span>${esc(text)}</span>${change}`;
    return `<li class="${s.id === 'own' ? 'city__own' : ''}">${
      s.id === 'own' ? `<button type="button" id="city-own" data-do="sheet" data-value="term">${body}</button>` : `<button type="button" id="city-${s.id}" data-do="sheet" data-value="rival-${s.id}">${body}</button>`
    }</li>`;
  });
  return `<ol class="city" style="--n:${rows.length}">${rows.join('')}</ol><p class="hint">Гроші людей у кожному банку. Поверх — удвічі більше грошей; ▲▼ — зміна за квартал, = — без змін.</p>`;
}

// --- Ціни ------------------------------------------------------------------------------

function prices(sim: Simulation, title: string, note: string, of: (r: Rival) => number, own: number, average: number, dearest: boolean, sheet: string): string {
  const rows = [{ id: 'own' as BankId, rate: own, promo: false }, ...livingRivals(sim).map((r) => ({ id: r.id as BankId, rate: of(r), promo: r.promo > 0 && sheet === 'term' }))]
    .sort((a, b) => (dearest ? b.rate - a.rate : a.rate - b.rate));
  const top = Math.max(average, ...rows.map((r) => r.rate)) * 1.04;
  const at = (v: number): string => `${((v / top) * 100).toFixed(1)}%`;
  return `<section class="block"><h2>${title}</h2><p class="hint">${note}</p><ul class="prices" style="--average:${at(average)}">${rows
    .map((r) => `<li class="${r.id === 'own' ? 'prices__own' : ''}">${logo(r.id)}<span>${esc(shortOf(r.id))}</span><i><s style="width:${at(r.rate)}"></s></i><b>${percent(r.rate)}${r.promo ? '<em>акція</em>' : ''}</b></li>`)
    .join('')}</ul><p class="hint">Риска — середня ставка по ринку, ${percent(average)}.</p><button type="button" class="button" id="price-${sheet}" data-do="sheet" data-value="${sheet}">Змінити свою ставку</button></section>`;
}

// --- Сусіди -------------------------------------------------------------------------------

function neighbour(sim: Simulation, r: Rival): string {
  const { word, tone } = condition(r);
  const d = rivalInfo(r.id);
  return `<li><button type="button" class="rival${r.closedWeek === null || r.yours ? '' : ' rival--closed'}" id="rival-${r.id}" data-do="sheet" data-value="rival-${r.id}"><span class="rival__who">${boss(r)}${logo(r.id)}</span><span class="rival__name"><b>${esc(d.title)}</b><small>${esc(r.closedWeek === null ? d.kind : closedText(sim, r))}</small></span>${badge(tone, r.promo > 0 ? `${word}, акція` : r.closedWeek === null && isShaky(r) && r.id !== 'kasa' ? `${word}, продається` : word)}<q>${esc(speech(r))}</q></button></li>`;
}

function chase(session: Session): string {
  const { sim, history } = session;
  const { ahead } = marketRank(sim);
  const rival = ahead ?? [...livingRivals(sim)].sort((a, b) => b.deposits - a.deposits)[0];
  if (!rival || history.length < 4) return `<p class="calm">${icon('flag')}<span>Проживіть кілька тижнів, і тут буде видно, хто кого доганяє.</span></p>`;
  const name = rivalInfo(rival.id).title;
  return chart('chase', {
    title: ahead ? `Наступний, кого можна обійти: ${name}` : `Попереду нікого. Найближчий: ${name}`,
    series: [{ name: 'Ви', values: history.map((s) => (s.market.own ?? 0) / 1000) }, { name, values: history.map((s) => (s.market[rival.id] ?? 0) / 1000) }],
    fromZero: true,
    format: (v) => `${v.toLocaleString('uk-UA', { maximumFractionDigits: v < 10 ? 1 : 0 })} млрд`,
    label: (i) => sim.calendar.formatShort(history[i]?.week ?? 0),
  });
}

function moves(sim: Simulation): string {
  const news = sim.logs.filter((l) => l.source === 'rivals' || l.source === 'takeover').slice(-7).reverse();
  if (news.length === 0) return `<p class="calm">${icon('clock')}<span>Поки тихо. Сусіди придивляються до вас.</span></p>`;
  return `<ol class="feed">${news.map((l) => `<li class="feed__item${l.severity === 'success' ? ' feed__item--good' : l.severity === 'warning' ? ' feed__item--warn' : ''}">${icon(l.severity === 'success' ? 'star' : 'flag')}<div><time>${esc(sim.calendar.format(l.week))}</time>${esc(l.message)}</div></li>`).join('')}</ol>`;
}

export function market(session: Session): string {
  const { sim } = session;
  const { place, of } = marketRank(sim);
  const { rivals } = rivalsState(sim);
  const title = place === 1 ? 'Ви перші на ринку' : `${placeText(place)} з ${of} за грошима людей`;
  return `<section aria-label="Місце на ринку"><h2 class="city__title">${title}</h2>${skyline(session)}</section>
    <div class="halves">${prices(sim, 'Хто скільки платить за вклади', 'Вища ставка вабить вкладників.', (r) => rivalDepositRate(sim, r), depositsState(sim).rates.UAH, sim.macro.depositRate, true, 'term')}
      ${prices(sim, 'Під скільки дають кредити', 'Дешевший кредит вабить позичальників.', (r) => rivalLoanRate(sim, r), cashLoanRate(sim, lendingState(sim).markup), sim.macro.retailLoanRate, false, 'retail')}</div>
    ${section('Конкуренти', `<ul class="rivals">${[...rivals].sort((a, b) => Number(a.closedWeek !== null) - Number(b.closedWeek !== null)).map((r) => neighbour(sim, r)).join('')}</ul>`)}
    <div class="halves">${section('Хто кого доганяє', chase(session))}${section('Ходи конкурентів', moves(sim))}</div>`;
}

// --- Подробиці про одного --------------------------------------------------------------------

export function rivalBody(session: Session, r: Rival): string {
  const { sim, history } = session;
  const { word, tone } = condition(r);
  const d = rivalInfo(r.id);
  const face = `<div class="talk">${boss(r)}<q>${esc(speech(r))}</q></div>`;
  if (r.yours) return `${face}${dealBody(sim, r)}`;
  if (r.closedWeek !== null) return `${face}<p>${esc(d.title)}: ${esc(closedText(sim, r))}. Його клієнтів розібрали інші банки, а в областях, де він працював, стало вільніше.</p>`;

  const plan = campaignPlan(sim, r);
  const deputised = sim.state.isDeputised('network');
  const hunt = deputised
    ? '<p class="hint">Переманювати клієнтів може той, хто веде мережу й рекламу. Зараз це не ви.</p>'
    : `<div class="action">${commandButton(sim, `Переманити ${count(plan.people)} клієнтів за ${uah(plan.cost)}`, 'rivals.campaign', { id: r.id }, { className: 'button--main', explain: true })}<p class="hint">${
        d.temper < 0.25 ? 'Велетень цього навіть не помітить.' : d.temper > 0.6 ? 'Такого не пробачить: чекайте на акцію у відповідь.' : 'Може відповісти кращою ставкою.'
      }</p></div>`;
  const own = depositsState(sim);
  const theirs = Object.values(r.branches).reduce((a, b) => a + b, 0);
  const rows = [
    ['Гроші людей', shortMln(r.deposits), shortMln(householdFunds(sim))],
    ['Клієнтів', count(r.clients), count(own.clients)],
    ['Платить за вклади', percent(rivalDepositRate(sim, r)), percent(own.rates.UAH)],
    ['Дає кредити під', percent(rivalLoanRate(sim, r)), percent(cashLoanRate(sim, lendingState(sim).markup))],
    ['Довіра', `${Math.round(r.trust * 100)}`, `${Math.round(sim.state.reputation * 100)}`],
    ['Великих відділень', theirs === 0 ? 'жодного' : String(theirs), String(branchCount(sim))],
  ];
  const most = Math.max(1, ...Object.values(r.branches));
  const places = theirs === 0 ? '' : `<h3>Де стоять</h3><ul class="where">${REGIONS.filter((x) => r.branches[x.id] > 0).map((x) => `<li><span>${esc(x.title)}</span><i><s style="width:${((r.branches[x.id] / most) * 100).toFixed(0)}%"></s></i><b>${r.branches[x.id]}</b></li>`).join('')}</ul>`;
  const picture = history.length < 4 ? '' : chart(`rival-${r.id}`, {
    title: 'Гроші людей, млрд ₴', series: [{ name: 'Ви', values: history.map((s) => (s.market.own ?? 0) / 1000) }, { name: d.title, values: history.map((s) => (s.market[r.id] ?? 0) / 1000) }],
    fromZero: true, format: (v) => v.toLocaleString('uk-UA', { maximumFractionDigits: v < 10 ? 1 : 0 }), label: (i) => sim.calendar.formatShort(history[i]?.week ?? 0),
  });
  const wave = r.promo > 0 ? `<p class="notice">Акція: ${percent(offerRatio(r) - 1, 0)} понад ринок, ще ${plural(r.promo, 'тиждень', 'тижні', 'тижнів')}.</p>` : '';
  return `${face}<p>Стан: ${badge(tone, word)}</p>${wave}${takeoverBlock(sim, r)}<h3>Переманити клієнтів</h3>${hunt}${table(['', d.short, 'Ви'], rows.map((row) => row.map(esc)), 'versus')}${places}${picture}`;
}
