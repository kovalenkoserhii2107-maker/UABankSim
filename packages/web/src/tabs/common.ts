import { scale, toMln, type Area, type Simulation } from '@uabanksim/core';
import { AREA_TITLES, injectionLimit } from '@uabanksim/modules';
import { head, portrait } from '../portraits.ts';
import { esc, uah } from '../text.ts';

/** Хто веде напрям: гравець, заступник за дорученням чи чужий керівник. */
export function areaBar(sim: Simulation, area: Area): string {
  if (!sim.state.granted.has(area)) {
    return `<p class="keeper keeper--locked"><b>${esc(AREA_TITLES[area])}</b> веде інший керівник. Напрям перейде до вас із підвищенням.</p>`;
  }
  const on = sim.state.delegated.has(area);
  return `<div class="keeper${on ? ' keeper--on' : ''}">${on ? portrait(head(area), 'good') : ''}<p>${on ? 'Тут керує заступник. Щоб вирішувати тут, заберіть напрям собі.' : 'Тут керуєте ви.'}</p>
    <button type="button" class="button button--quiet" data-command="area.delegate" data-params='${JSON.stringify({ area, on: !on })}' id="keeper-${area}">${on ? 'Забрати собі' : 'Доручити заступнику'}</button></div>`;
}

/** Кнопка команди: якщо зробити не можна — неактивна й пояснює чому. */
export function commandButton(
  sim: Simulation,
  label: string,
  type: string,
  params: Readonly<Record<string, string | number | boolean>>,
  options: { readonly className?: string; readonly explain?: boolean; readonly name?: string } = {},
): string {
  const refusal = sim.whyNot({ type, params });
  const name = options.name ? ` aria-label="${esc(options.name)}"` : '';
  const button = `<button type="button" class="button ${options.className ?? ''}" data-command="${type}" data-params="${esc(JSON.stringify(params))}"${name}${refusal ? ` disabled title="${esc(refusal)}"` : ''}>${esc(label)}</button>`;
  return refusal && options.explain ? `${button}<span class="refusal">${esc(refusal)}</span>` : button;
}

export const section = (title: string, body: string, className = ''): string =>
  `<section class="block ${className}"><h2>${esc(title)}</h2>${body}</section>`;

export const table = (head: readonly string[], rows: readonly (readonly string[])[], className = ''): string =>
  `<div class="scroll"><table class="${className}"><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((cells) => `<tr>${cells.map((c, i) => (i === 0 ? `<th scope="row">${c}</th>` : `<td data-l="${esc(head[i] ?? '')}">${c}</td>`)).join('')}</tr>`)
    .join('')}</tbody></table></div>`;

/** Прохання про капітал: половина ліміту одним натиском, інша сума — у подробицях. */
export function capitalForm(sim: Simulation): string {
  if (sim.state.isDeputised('board') || !sim.state.isAlive) return '';
  const { limit, refusal } = injectionLimit(sim);
  if (refusal) return `<p class="hint">Капітал від акціонерів: ${esc(refusal.toLowerCase())}.</p>`;
  const most = Math.floor(toMln(limit));
  const wanted = Math.round(toMln(scale(limit, 0.5)));
  return `<form class="inline" data-form="capital"><label for="capital-mln">Попросити в акціонерів, млн ₴</label><input id="capital-mln" name="mln" type="number" min="1" max="${most}" step="1" value="${wanted}" inputmode="numeric" required /><button class="button" type="submit">Попросити</button><p class="hint">До ${esc(uah(limit))}, раз на рік. Довіра ради −14.</p></form>`;
}
