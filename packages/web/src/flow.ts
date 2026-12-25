/**
 * Потік грошей: увесь баланс банку однією картиною.
 *
 * Ліворуч — у кого банк узяв гроші й скільки за це платить, праворуч — де вони
 * працюють і скільки приносять. Товщина стрічки пропорційна сумі, тож ліва й
 * права сторони завжди рівні: активи дорівнюють пасивам і капіталу.
 */

import { ACC, toMln, type Money, type Simulation } from '@uabanksim/core';
import { corporateState, depositsState, inUah, lendingState, loanAllowance, refinancingRate, securedAllowance, securedNpl, securedPortfolio, securedYield, treasuryState } from '@uabanksim/modules';
import type { IconName } from './icons.ts';
import { esc, percent } from './text.ts';

export type NodeId =
  | 'accounts' | 'term' | 'usd' | 'firms' | 'debts' | 'capital'
  | 'retail' | 'secured' | 'corporate' | 'nbu' | 'bonds' | 'foreign' | 'cash' | 'premises';

/** Чиї це гроші: люди, бізнес, банк, держава й інші банки. Колір — за власником. */
type Owner = 'people' | 'firms' | 'own' | 'state';

export interface FlowNode {
  readonly id: NodeId;
  readonly title: string;
  readonly icon: IconName;
  readonly owner: Owner;
  /** Млн грн. */
  readonly value: number;
  /** Річна ціна грошей: ліворуч — витрата, праворуч — дохід. */
  readonly rate: number | null;
  /** Частка, яка вже не повертається. */
  readonly bad?: number;
}

export interface Flow {
  readonly from: readonly FlowNode[];
  readonly to: readonly FlowNode[];
}

/** Середня ставка, зважена на суму. */
function average(rows: readonly { readonly amount: number; readonly rate: number }[]): number | null {
  const total = rows.reduce((a, r) => a + r.amount, 0);
  return total > 0 ? rows.reduce((a, r) => a + r.amount * r.rate, 0) / total : null;
}

export function readFlow(sim: Simulation): Flow {
  const sheet = sim.balanceSheet();
  const { macro } = sim;
  const uah = (code: string): number => toMln(sim.journal.balance(code));
  const fromUsd = (code: string): number => toMln(sim.journal.balance(code, 'USD')) * macro.fx.USD;
  const { cohorts } = depositsState(sim);
  const depositRate = (currency: 'UAH' | 'USD'): number | null =>
    average(cohorts.filter((c) => c.currency === currency).map((c) => ({ amount: c.principal.minor, rate: c.rate })));

  const accounts = uah(ACC.currentAccountsRetail);
  const term = uah(ACC.termDepositsRetail);
  const usd = fromUsd(ACC.termDepositsRetail);
  const firms = uah(ACC.currentAccountsCorporate);
  const debts = toMln(sheet.totalLiabilities) - accounts - term - usd - firms;

  // Кредити показуємо за вирахуванням резерву: стільки вони справді варті.
  const loans = corporateState(sim).loans;
  const gross = (m: Money): number => toMln(inUah(sim, m));
  const corporateGross = loans.reduce((a, l) => a + gross(l.principal), 0);
  const allowance = toMln(sim.ratios().allowance);
  const corporateAllowance = Math.min(allowance, loans.reduce((a, l) => a + gross(l.principal) * loanAllowance(l, macro.stress), 0));
  const retailCohorts = lendingState(sim).cohorts;
  const performing = retailCohorts.map((c) => ({ amount: c.stage1.minor, rate: c.rate }));
  const retailGross = uah(ACC.loansRetailCash) + uah(ACC.loansRetailCards);
  const retailBad = retailCohorts.reduce((a, c) => a + toMln(c.stage3), 0);

  const pledged = toMln(securedPortfolio(sim));
  const pledgedAllowance = Math.min(allowance - corporateAllowance, toMln(securedAllowance(sim)));
  const secured = Math.max(0, pledged - pledgedAllowance);
  const retail = Math.max(0, retailGross - (allowance - corporateAllowance - pledgedAllowance));
  const corporate = Math.max(0, corporateGross - corporateAllowance);
  const nbu = uah(ACC.nbuCertificates);
  const bonds = uah(ACC.governmentBonds);
  const foreign = fromUsd(ACC.nostroBanks);
  const cash = uah(ACC.cashVault) + uah(ACC.nostroNbu) + uah(ACC.mandatoryReserves);
  const premises = Math.max(0, toMln(sheet.totalAssets) - retail - secured - corporate - nbu - bonds - foreign - cash);

  return {
    from: [
      { id: 'accounts', title: 'Рахунки людей', icon: 'people', owner: 'people', value: accounts, rate: 0 },
      { id: 'term', title: 'Вклади в гривні', icon: 'people', owner: 'people', value: term, rate: depositRate('UAH') },
      { id: 'usd', title: 'Вклади в доларах', icon: 'dollar', owner: 'people', value: usd, rate: depositRate('USD') },
      { id: 'firms', title: 'Рахунки бізнесу', icon: 'business', owner: 'firms', value: firms, rate: 0 },
      { id: 'debts', title: 'Борги банку', icon: 'bank', owner: 'state', value: debts, rate: uah(ACC.nbuRefinancing) > 0 ? refinancingRate(sim) : null },
      { id: 'capital', title: 'Капітал', icon: 'capital', owner: 'own', value: toMln(sim.equity()), rate: null },
    ],
    to: [
      { id: 'retail', title: 'Кредити людям', icon: 'people', owner: 'people', value: retail, rate: average(performing), bad: retailGross > 0 ? retailBad / retailGross : 0 },
      { id: 'secured', title: 'Житло й авто', icon: 'home', owner: 'people', value: secured, rate: securedYield(sim), bad: pledged > 0 ? toMln(securedNpl(sim)) / pledged : 0 },
      { id: 'corporate', title: 'Кредити бізнесу', icon: 'business', owner: 'firms', value: corporate, rate: average(loans.filter((l) => l.stage < 3).map((l) => ({ amount: gross(l.principal), rate: l.rate }))), bad: corporateGross > 0 ? loans.filter((l) => l.stage === 3).reduce((a, l) => a + gross(l.principal), 0) / corporateGross : 0 },
      { id: 'nbu', title: 'Сертифікати НБУ', icon: 'bank', owner: 'state', value: nbu, rate: macro.certificateRate },
      { id: 'bonds', title: 'ОВДП', icon: 'bond', owner: 'state', value: bonds, rate: average(treasuryState(sim).bonds.map((b) => ({ amount: b.nominal.minor, rate: b.yield }))) },
      { id: 'foreign', title: 'Долари в банках', icon: 'dollar', owner: 'state', value: foreign, rate: macro.nostroRateUsd },
      { id: 'cash', title: 'Каси й резерви', icon: 'cash', owner: 'own', value: cash, rate: 0 },
      { id: 'premises', title: 'Офіси, ІТ та інше', icon: 'office', owner: 'own', value: premises, rate: null },
    ],
  };
}

export const flowValues = (sim: Simulation): ReadonlyMap<NodeId, number> => {
  const { from, to } = readFlow(sim);
  return new Map([...from, ...to].map((n) => [n.id, n.value]));
};

// --- Малюнок ---------------------------------------------------------------------

/** Висота, на яку лягає весь баланс. */
const TRUNK = 290;
const SLOT = 54;
const GAP = 4;
const ROOF = 50;
const STEPS = 62;

interface Placed extends FlowNode {
  readonly top: number;
  readonly slot: number;
  /** Верх і висота смуги біля краю. */
  readonly edge: number;
  readonly size: number;
  /** Верх смуги біля будівлі. */
  readonly door: number;
}

function place(nodes: readonly FlowNode[], total: number, height: number): readonly Placed[] {
  const sizes = nodes.map((n) => (Math.max(0, n.value) / total) * TRUNK);
  const slots = sizes.map((s) => Math.max(SLOT, s));
  let top = (height - slots.reduce((a, s) => a + s, 0) - GAP * (nodes.length - 1)) / 2;
  let door = trunkTop(height);
  return nodes.map((node, i) => {
    const [size, slot] = [sizes[i] ?? 0, slots[i] ?? SLOT];
    const placed = { ...node, top, slot, edge: top + (slot - size) / 2, size, door };
    top += slot + GAP;
    door += size;
    return placed;
  });
}

const trunkTop = (height: number): number => (height - TRUNK - ROOF - STEPS) / 2 + ROOF;

const short = (mln: number): string => {
  const size = Math.abs(mln);
  const sign = mln < 0 ? '−' : '';
  if (size >= 1000) return `${sign}${(size / 1000).toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} млрд`;
  return `${sign}${size.toLocaleString('uk-UA', { maximumFractionDigits: size < 10 ? 1 : 0 })} млн`;
};
export { short as shortMln };

/** Зміна з початку ходу; дрібні коливання не показуємо. */
function drift(node: FlowNode, before: ReadonlyMap<NodeId, number> | null): string {
  const change = node.value - (before?.get(node.id) ?? node.value);
  if (Math.abs(change) < 1 || Math.abs(change) < Math.abs(node.value) * 0.005) return '';
  return `<i class="drift">${change > 0 ? '▲' : '▼'}${Math.abs(change).toLocaleString('uk-UA', { maximumFractionDigits: 0 })}</i>`;
}

function ribbon(p: Placed, incoming: boolean): string {
  const [a, b] = incoming ? [p.edge, p.door] : [p.door, p.edge];
  const size = Math.max(1.5, p.size);
  const lanes = Math.min(3, 1 + Math.floor(size / 60));
  // Монети котяться лише половиною стрічки біля будівлі: на іншій лежать підписи.
  const coins = Array.from({ length: lanes }, (_, i) => {
    const shift = ((i + 1) / (lanes + 1)) * size;
    const [from, to, middle] = [a + shift, b + shift, (a + b) / 2 + shift];
    const y = (v: number): string => v.toFixed(1);
    return `<path class="coins" d="${
      incoming ? `M50 ${y(middle)}C62.5 ${y((from + 3 * to) / 4)} 75 ${y(to)} 100 ${y(to)}` : `M0 ${y(from)}C25 ${y(from)} 37.5 ${y((3 * from + to) / 4)} 50 ${y(middle)}`
    }"/>`;
  }).join('');
  return `<g class="ribbon ribbon--${p.owner}" data-ribbon="${p.id}"><path d="M0 ${a.toFixed(1)}C50 ${a.toFixed(1)} 50 ${b.toFixed(1)} 100 ${b.toFixed(1)}V${(b + size).toFixed(1)}C50 ${(b + size).toFixed(1)} 50 ${(a + size).toFixed(1)} 0 ${(a + size).toFixed(1)}Z"/>${
    p.value > 0 ? coins : ''
  }</g>`;
}

function side(nodes: readonly Placed[], incoming: boolean, height: number, before: ReadonlyMap<NodeId, number> | null): string {
  const bars = nodes
    .map((p) => `<i class="flow__bar owner--${p.owner}" style="top:${p.edge.toFixed(1)}px;height:${Math.max(3, p.size).toFixed(1)}px">${p.bad ? `<s style="height:${(p.bad * 100).toFixed(1)}%"></s>` : ''}</i>`)
    .join('');
  const labels = nodes
    .map((p) => {
      const price = p.rate === null ? '' : p.rate === 0 ? '<em>0%</em>' : `<em>${incoming ? '−' : '+'}${percent(p.rate)}</em>`;
      const bad = p.bad && p.bad > 0.03 ? `<small class="flow__bad">${percent(p.bad, 0)} не платять</small>` : '';
      return `<button type="button" class="flow__node${Math.abs(p.value) < 0.5 ? ' flow__node--empty' : ''}" id="node-${p.id}" data-do="sheet" data-value="${p.id}" style="top:${p.top.toFixed(1)}px;height:${p.slot.toFixed(1)}px"><b>${esc(p.title)}</b><span>${short(p.value)} ${price}${drift(p, before)}</span>${p.slot > 70 ? bad : ''}</button>`;
    })
    .join('');
  return `<div class="flow__side flow__side--${incoming ? 'in' : 'out'}" style="height:${height}px"><svg viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true">${nodes.map((p) => ribbon(p, incoming)).join('')}</svg>${bars}${labels}</div>`;
}

export function flowHtml(sim: Simulation, before: ReadonlyMap<NodeId, number> | null, monthProfit: string): string {
  const flow = readFlow(sim);
  const total = Math.max(1, ...[flow.from, flow.to].map((list) => list.reduce((a, n) => a + Math.max(0, n.value), 0)));
  const column = (nodes: readonly FlowNode[]): number => nodes.reduce((a, n) => a + Math.max(SLOT, (Math.max(0, n.value) / total) * TRUNK) + GAP, 0);
  const height = Math.ceil(Math.max(column(flow.from), column(flow.to), TRUNK + ROOF + STEPS));
  const top = trunkTop(height);
  return `<section class="flow" aria-label="Потік грошей банку">
    <div class="flow__heads"><h2>Звідки гроші <small>і скільки за них платимо на рік</small></h2><h2>Де вони працюють <small>і скільки приносять</small></h2></div>
    <div class="flow__scene">${side(place(flow.from, total, height), true, height, before)}
      <button type="button" class="facade" id="node-profit" data-do="sheet" data-value="profit" style="padding-top:${top - ROOF}px" aria-label="Банк: ${short(total)} грошей у роботі, ${esc(monthProfit)} за місяць. Подробиці прибутку">
        <svg viewBox="0 0 100 ${ROOF}" preserveAspectRatio="none"><path d="M50 2L98 34H2z"/><path d="M0 36h100v14H0z"/></svg><i class="facade__sign">₴</i>
        <span class="facade__columns" style="height:${TRUNK}px"><i></i><i></i><i></i><i></i></span>
        <span class="facade__steps"></span><b>${short(total)}</b><small>${esc(monthProfit)}</small></button>
      ${side(place(flow.to, total, height), false, height, before)}</div>
    <ul class="flow__owners"><li><i class="key owner--people"></i>люди</li><li><i class="key owner--firms"></i>бізнес</li><li><i class="key owner--state"></i>держава й банки</li><li><i class="key owner--own"></i>сам банк</li>${before ? '<li>▲▼ зміна за хід, млн ₴</li>' : ''}</ul>
  </section>`;
}

// --- Рух ---------------------------------------------------------------------------

const remembered = new Map<string, { readonly top: string; readonly height: string }>();

/** Стрічки й підписи плавно переходять від попереднього стану до нового. */
export function animateFlow(root: HTMLElement): void {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seen = new Set<string>();
  const glide = (key: string, element: Element, now: Keyframe & Record<string, string>): void => {
    seen.add(key);
    const last = remembered.get(key) as (Keyframe & Record<string, string>) | undefined;
    remembered.set(key, now as never);
    if (!calm && last && JSON.stringify(last) !== JSON.stringify(now)) element.animate([last, now], { duration: 260, easing: 'ease-out' });
  };
  for (const element of root.querySelectorAll<HTMLElement>('.flow__node')) glide(element.id, element, { top: element.style.top, height: element.style.height });
  root.querySelectorAll<HTMLElement>('.flow__bar').forEach((element, i) => glide(`bar-${i}`, element, { top: element.style.top, height: element.style.height }));
  for (const group of root.querySelectorAll<SVGGElement>('[data-ribbon]')) {
    // Анімацію `d` підтримують не всі браузери; без неї стрічка просто стає на місце.
    const path = group.querySelector('path');
    if (path) glide(`ribbon-${group.dataset['ribbon'] ?? ''}`, path, { d: `path("${path.getAttribute('d') ?? ''}")` });
  }
  if (seen.size === 0) remembered.clear();
}
