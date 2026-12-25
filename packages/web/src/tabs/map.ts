/** Карта: де банк присутній, де про нього не чули, і як це змінити. */

import { mln, type Simulation } from '@uabanksim/core';
import {
  BRANCH_TYPES,
  PROJECTS,
  REGIONS,
  WITHOUT_HUB,
  atPrices,
  branchCount,
  elbowRoom,
  livingRivals,
  networkState,
  projectCost,
  projectsState,
  uptime,
  type BranchType,
  type RegionId,
} from '@uabanksim/modules';
import { CITIES, MAP_HEIGHT, MAP_WIDTH, cityAt, REGION_ANCHORS, REGION_PATHS, RIVER_PATH } from '../geography.ts';
import { icon, projectIcon } from '../icons.ts';
import { choiceHtml } from '../levers.ts';
import { condition, logo, shortOf } from '../rivals.ts';
import { badge, decimal, esc, percent, plural, uah, weeksText } from '../text.ts';
import { areaBar, commandButton, section } from './common.ts';

/** Охоплення області на одиницю попиту, поділене на чотири щаблі. */
const LEVELS = ['немає', 'слабко', 'добре', 'щільно'] as const;

function coverage(sim: Simulation, region: (typeof REGIONS)[number]): number {
  const own = networkState(sim).branches[region.id];
  const points = BRANCH_TYPES.reduce((total, t) => total + own[t.id] * t.points, 0) / region.weight;
  return points === 0 ? 0 : points < 4 ? 1 : points < 10 ? 2 : 3;
}

const branchesIn = (sim: Simulation, region: RegionId): number => Object.values(networkState(sim).branches[region]).reduce((a, b) => a + b, 0);

/** Знаки відділень на карті: дирекція — з фронтоном, каса — будка. Центр унизу, у точці (0, 0). */
const MARKS: Readonly<Record<BranchType, string>> = {
  hub: '<path class="mark-roof" d="M0 -46L24 -32H-24z"/><path class="mark-wall" d="M-20 -32h40V0h-40z"/><path class="mark-lit" d="M-14 -27h5v22h-5zM-2.5 -27h5V0h-5zM9 -27h5v22H9z"/>',
  full: '<path class="mark-roof" d="M-17 -34h34v6h-34z"/><path class="mark-wall" d="M-15 -28h30V0h-30z"/><path class="mark-lit" d="M-10 -23h7v7h-7zM3 -23h7v7H3zM-10 -12h7v7h-7zM3 -12h7V0H3z"/>',
  universal: '<path class="mark-roof" d="M-13 -22h26v6h-26z"/><path class="mark-wall" d="M-11 -16h22V0h-22z"/><path class="mark-lit" d="M-7 -12h6v7h-6zM2 -12h5V0H2z"/>',
  kiosk: '<path class="mark-roof" d="M-8 -16H8v5H-8z"/><path class="mark-wall" d="M-7 -11H7V0H-7z"/><path class="mark-lit" d="M-4 -8h8v4h-8z"/>',
};
const SITE = '<path class="mark-site" d="M-13 0v-28M13 0v-28M-13 -9h26M-13 -19h26M-13 0l26 -28"/>';

/** Відділення розходяться містами області; друге коло стає поруч із першим. */
function settlement(sim: Simulation, region: RegionId): string {
  const { branches, building } = networkState(sim);
  const cities = CITIES[region];
  const marks = [
    ...BRANCH_TYPES.flatMap((t) => Array.from({ length: branches[region][t.id] }, () => MARKS[t.id])),
    ...building.filter((b) => b.region === region).map(() => SITE),
  ];
  const dots = cities.map(([name, at], i) => {
    const [x, y] = cityAt(at);
    return `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})"><title>${esc(name)}</title>${i < marks.length ? '' : '<circle class="town" r="4"/>'}</g>`;
  });
  const houses = marks.map((mark, i) => {
    const [x, y] = cityAt((cities[i % cities.length] ?? cities[0] ?? ['', [31, 49]])[1]);
    const round = Math.floor(i / cities.length);
    return { y: y + round * 9, html: `<g transform="translate(${(x + (round % 2 ? 1 : -1) * Math.ceil(round / 2) * 30).toFixed(0)} ${(y + round * 9).toFixed(0)})">${mark}</g>` };
  });
  // Ближчі до глядача стоять поверх дальших.
  return dots.join('') + houses.sort((a, b) => a.y - b.y).map((h) => h.html).join('');
}

/** Дороги інкасації з Києва до областей, де банк уже є. */
function roads(sim: Simulation): string {
  const [x0, y0] = cityAt([30.52, 50.45]);
  return REGIONS.filter((r) => r.id !== 'kyiv' && branchesIn(sim, r.id) > 0)
    .map((r) => {
      const [x, y] = cityAt(CITIES[r.id][0]?.[1] ?? [31, 49]);
      return `<path class="supply" d="M${x0.toFixed(0)} ${y0.toFixed(0)}Q${((x0 + x) / 2).toFixed(0)} ${(Math.min(y0, y) - 10).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)}"/>`;
    })
    .join('');
}

export function map(sim: Simulation, chosen: RegionId): string {
  const { building } = networkState(sim);
  const up = uptime(sim);
  const shapes = REGIONS.map((r) => `<path class="region region--${coverage(sim, r)}" d="${REGION_PATHS[r.id]}" data-do="region" data-value="${r.id}"/>`).join('');
  const outline = `<path class="region__outline" d="${REGION_PATHS[chosen]}"/>`;
  const pins = REGIONS.map((r) => {
    const [left, top] = REGION_ANCHORS[r.id];
    const own = branchesIn(sim, r.id);
    const sites = building.filter((b) => b.region === r.id).length;
    return `<button type="button" class="pin" id="region-${r.id}" data-do="region" data-value="${r.id}" aria-pressed="${r.id === chosen}" style="left:${(left * 100).toFixed(1)}%;top:${(top * 100).toFixed(1)}%"><b>${esc(r.title)}</b><span>${icon('bank')}${own}${sites > 0 ? `<i>+${sites}</i>` : ''}</span><span class="pin__rivals">${livingRivals(sim).filter((x) => x.branches[r.id] > 0).map((x) => logo(x.id)).join('')}</span><span class="sr">, охоплення: ${LEVELS[coverage(sim, r)] ?? ''}${sites > 0 ? `, будується ${sites}` : ''}</span></button>`;
  }).join('');
  const light =
    sim.macro.blackout > 0
      ? `<p class="notice">${icon('bolt')} Світла немає ${percent(sim.macro.blackout, 0)} часу. ${up < 1 ? `Мережа працює на ${percent(up, 0)}: допоможуть генератори.` : 'Генератори працюють, і до вас ідуть клієнти сусідів.'}</p>`
      : '';
  return `${areaBar(sim, 'network')}${light}
    <div class="atlas"><section aria-label="Карта відділень"><h2>${plural(branchCount(sim), 'відділення', 'відділення', 'відділень')} у країні</h2>
      <div class="country${sim.macro.blackout > 0.1 && up < 1 ? ' country--dark' : ''}"><svg viewBox="0 0 ${MAP_WIDTH} ${MAP_HEIGHT}" aria-hidden="true">${shapes}<path class="river" d="${RIVER_PATH}"/>${outline}<g class="towns">${roads(sim)}${REGIONS.map((r) => settlement(sim, r.id)).join('')}</g></svg>${pins}</div>
      <ul class="scale scale--marks">${BRANCH_TYPES.map((t) => `<li><svg viewBox="-26 -48 52 50" aria-hidden="true">${MARKS[t.id]}</svg>${esc(t.title.toLowerCase())}</li>`).join('')}</ul><ul class="scale" aria-label="Охоплення">${LEVELS.map((l, i) => `<li><i class="region--${i}"></i>${l}</li>`).join('')}</ul></section>
      ${regionPanel(sim, chosen)}</div>
    <div class="halves">${section('Люди', choiceHtml(sim, 'pay'))}${section('Реклама', choiceHtml(sim, 'marketing'))}</div>
    ${section('Проєкти', projects(sim))}`;
}

function regionPanel(sim: Simulation, id: RegionId): string {
  const region = REGIONS.find((r) => r.id === id);
  if (!region) return '';
  const { branches, building } = networkState(sim);
  const locked = sim.state.isDeputised('network') || !sim.state.isAlive;
  const price = (value: number): string => uah(atPrices(sim, mln(value)));
  const rows = BRANCH_TYPES.map((t) => {
    const sites = building.filter((b) => b.region === id && b.type === t.id);
    const params = { region: id, type: t.id };
    const refusal = locked ? null : sim.whyNot({ type: 'network.open', params });
    const reach = t.points >= 1 ? `охоплення +${decimal(t.points, 1)}` : 'майже лише комісії';
    return `<li><span class="site"><svg viewBox="-26 -48 52 50" aria-hidden="true">${MARKS[t.id]}</svg></span><div><b>${esc(t.title)}</b><p>${esc(t.note)}</p><small>${esc(price(t.cost))}, далі ${esc(price(t.rent + t.payroll))}/міс. · ${esc(reach)} · ${weeksText(t.weeks)}</small>${
      sites.length > 0 ? `<small class="building">${icon('truck')}Будується: ${sites.map((s) => `ще ${weeksText(s.weeks)}`).join(', ')}</small>` : ''
    }${refusal ? `<small class="refusal">${esc(refusal)}</small>` : ''}</div>
      <div class="stepper">${commandButton(sim, '−', 'network.close', params, { name: `Закрити: ${t.title}, ${region.title}` })}<b>${branches[id][t.id]}</b>${commandButton(sim, '+', 'network.open', params, { name: `Відкрити: ${t.title}, ${region.title}` })}</div></li>`;
  }).join('');
  return `<section class="region-panel" id="region-panel" aria-labelledby="region-title"><h2 id="region-title">${esc(region.title)} ${badge('plain', `охоплення: ${LEVELS[coverage(sim, region)] ?? ''}`)}</h2>
    <p class="hint">Попит ${region.weight > 1.02 ? 'вищий за середній' : region.weight < 0.98 ? 'нижчий за середній' : 'середній'}.${branches[id].hub === 0 ? ` Без дирекції — не більше ${WITHOUT_HUB} точок.` : ''}</p><ul class="sites">${rows}</ul>${neighbours(sim, id)}</section>`;
}

/** Хто ще працює в області й чи не затісно. */
function neighbours(sim: Simulation, id: RegionId): string {
  const here = livingRivals(sim).filter((r) => r.branches[id] > 0).sort((a, b) => b.branches[id] - a.branches[id]);
  const room = elbowRoom(sim, id);
  const change = (room - 1) * 100;
  const word =
    change > 4 ? `Конкурентів тут поменшало: ваші відділення приводять на ${Math.round(change)}% більше людей.`
    : change < -4 ? `Конкурентів тут побільшало: ваші відділення приводять на ${Math.round(-change)}% менше людей.`
    : 'Конкуренція така сама, як тоді, коли ви прийняли банк.';
  return `<h3>Конкуренти поруч</h3><p class="hint">${word}</p><ul class="near">${here
    .map((r) => `<li><button type="button" id="near-${r.id}" data-do="sheet" data-value="rival-${r.id}">${logo(r.id)}<b>${esc(shortOf(r.id))}</b><span>${plural(r.branches[id], 'відділення', 'відділення', 'відділень')}</span>${condition(r).tone === 'bad' ? badge('bad', condition(r).word) : ''}</button></li>`)
    .join('')}</ul>`;
}

function projects(sim: Simulation): string {
  const state = projectsState(sim);
  const locked = sim.state.isDeputised('network') || !sim.state.isAlive;
  return `<ul class="projects">${PROJECTS.map((p) => {
    const left = state.running.get(p.id);
    const done = state.done.has(p.id);
    const status = done
      ? badge('good', 'працює')
      : left !== undefined
        ? `<span class="meter"><i style="width:${(100 * (1 - left / p.weeks)).toFixed(0)}%"></i></span><small>ще ${weeksText(left)}</small>`
        : `${commandButton(sim, `Почати за ${uah(projectCost(sim, p))}`, 'project.start', { id: p.id }, { explain: !locked })}`;
    return `<li class="project${done ? ' project--done' : ''}">${icon(projectIcon(p.id))}<div><h3>${esc(p.title)}</h3><p>${esc(p.effect)}</p>${done || left !== undefined ? '' : `<small>${weeksText(p.weeks)} роботи</small>`}<div class="project__do">${status}</div></div></li>`;
  }).join('')}</ul>`;
}
