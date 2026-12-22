/** Карта: де банк присутній, де про нього не чули, і як це змінити. */

import { mln, type Simulation } from '@uabanksim/core';
import {
  BRANCH_TYPES,
  PROJECTS,
  REGIONS,
  WITHOUT_HUB,
  atPrices,
  branchCount,
  networkState,
  projectCost,
  projectsState,
  uptime,
  type BranchType,
  type RegionId,
} from '@uabanksim/modules';
import { MAP_HEIGHT, MAP_WIDTH, REGION_ANCHORS, REGION_PATHS, RIVER_PATH } from '../geography.ts';
import { icon, projectIcon, type IconName } from '../icons.ts';
import { choiceHtml } from '../levers.ts';
import { badge, decimal, esc, percent, plural, uah, weeksText } from '../text.ts';
import { areaBar, commandButton, section } from './common.ts';

const BRANCH_ICONS: Readonly<Record<BranchType, IconName>> = { hub: 'bank', full: 'office', universal: 'people', kiosk: 'cash' };

/** Охоплення області на одиницю попиту, поділене на чотири щаблі. */
const LEVELS = ['немає', 'слабко', 'добре', 'щільно'] as const;

function coverage(sim: Simulation, region: (typeof REGIONS)[number]): number {
  const own = networkState(sim).branches[region.id];
  const points = BRANCH_TYPES.reduce((total, t) => total + own[t.id] * t.points, 0) / region.weight;
  return points === 0 ? 0 : points < 4 ? 1 : points < 10 ? 2 : 3;
}

const branchesIn = (sim: Simulation, region: RegionId): number => Object.values(networkState(sim).branches[region]).reduce((a, b) => a + b, 0);

export function map(sim: Simulation, chosen: RegionId): string {
  const { building } = networkState(sim);
  const up = uptime(sim);
  const shapes = REGIONS.map((r) => `<path class="region region--${coverage(sim, r)}" d="${REGION_PATHS[r.id]}" data-do="region" data-value="${r.id}"/>`).join('');
  const outline = `<path class="region__outline" d="${REGION_PATHS[chosen]}"/>`;
  const pins = REGIONS.map((r) => {
    const [left, top] = REGION_ANCHORS[r.id];
    const own = branchesIn(sim, r.id);
    const sites = building.filter((b) => b.region === r.id).length;
    return `<button type="button" class="pin" id="region-${r.id}" data-do="region" data-value="${r.id}" aria-pressed="${r.id === chosen}" style="left:${(left * 100).toFixed(1)}%;top:${(top * 100).toFixed(1)}%"><b>${esc(r.title)}</b><span>${icon('bank')}${own}${sites > 0 ? `<i>+${sites}</i>` : ''}</span><span class="sr">, охоплення: ${LEVELS[coverage(sim, r)] ?? ''}${sites > 0 ? `, будується ${sites}` : ''}</span></button>`;
  }).join('');
  const light =
    sim.macro.blackout > 0
      ? `<p class="notice">${icon('bolt')} Світла немає ${percent(sim.macro.blackout, 0)} часу. ${up < 1 ? `Мережа працює на ${percent(up, 0)}: допоможуть генератори.` : 'Генератори працюють, і до вас ідуть клієнти сусідів.'}</p>`
      : '';
  return `${areaBar(sim, 'network')}${light}
    <div class="atlas"><section aria-label="Карта відділень"><h2>${plural(branchCount(sim), 'відділення', 'відділення', 'відділень')} у країні</h2>
      <div class="country${sim.macro.blackout > 0.1 && up < 1 ? ' country--dark' : ''}"><svg viewBox="0 0 ${MAP_WIDTH} ${MAP_HEIGHT}" aria-hidden="true">${shapes}<path class="river" d="${RIVER_PATH}"/>${outline}</svg>${pins}</div>
      <ul class="scale" aria-label="Охоплення">${LEVELS.map((l, i) => `<li><i class="region--${i}"></i>${l}</li>`).join('')}</ul></section>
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
    return `<li><span class="site">${icon(BRANCH_ICONS[t.id])}</span><div><b>${esc(t.title)}</b><p>${esc(t.note)}</p><small>${esc(price(t.cost))}, далі ${esc(price(t.rent + t.payroll))}/міс. · ${esc(reach)} · ${weeksText(t.weeks)}</small>${
      sites.length > 0 ? `<small class="building">${icon('truck')}Будується: ${sites.map((s) => `ще ${weeksText(s.weeks)}`).join(', ')}</small>` : ''
    }${refusal ? `<small class="refusal">${esc(refusal)}</small>` : ''}</div>
      <div class="stepper">${commandButton(sim, '−', 'network.close', params, { name: `Закрити: ${t.title}, ${region.title}` })}<b>${branches[id][t.id]}</b>${commandButton(sim, '+', 'network.open', params, { name: `Відкрити: ${t.title}, ${region.title}` })}</div></li>`;
  }).join('');
  return `<section class="region-panel" id="region-panel" aria-labelledby="region-title"><h2 id="region-title">${esc(region.title)} ${badge('plain', `охоплення: ${LEVELS[coverage(sim, region)] ?? ''}`)}</h2>
    <p class="hint">Попит ${region.weight > 1.02 ? 'вищий за середній' : region.weight < 0.98 ? 'нижчий за середній' : 'середній'}.${branches[id].hub === 0 ? ` Без дирекції — не більше ${WITHOUT_HUB} точок.` : ''}</p><ul class="sites">${rows}</ul></section>`;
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
