/** Головний екран: здоров'я банку, рішення дня і потік грошей. */

import { WEEKS_IN_YEAR, toMln, type Area, type LogRecord, type OpenCase, type Simulation } from '@uabanksim/core';
import { AREA_TITLES, advise, rivalsState, type Advice } from '@uabanksim/modules';
import { chart, waterfall, type ChartEvent } from '../charts.ts';
import { flowHtml, shortMln } from '../flow.ts';
import { vitalsHtml } from '../health.ts';
import { caseIcon, icon, projectIcon, sourceIcon, type IconName } from '../icons.ts';
import { head, portrait, sender } from '../portraits.ts';
import { prop } from '../props.ts';
import { boss } from '../rivals.ts';
import type { Session, Verdict } from '../session.ts';
import { openingScene, readScene, storeys, street } from '../street.ts';
import { badge, esc, facts, negate, plural, signed, weeksText, type Tone } from '../text.ts';
import { section } from './common.ts';

export function bank(session: Session, result: Verdict | null, chosenCase: number | null, allTips: boolean): string {
  const { sim, before } = session;
  const change = toMln(sim.incomeOver(4).netProfit);
  const profit = sim.ticks === 0 ? 'натисніть для подробиць' : `${change < 0 ? '−' : '+'}${shortMln(Math.abs(change))} за місяць`;
  return `${result ? finale(session, result) : ''}${vitalsHtml(session)}
    <div class="desk">
      <div class="desk__today">${sim.state.isAlive ? today(sim, chosenCase, allTips) : ''}</div>
      <div class="desk__flow">${flowHtml(sim, before, profit)}
        <div class="halves">${section('Що сталося', feed(session))}${section('Що зрушило прибуток', profitDrivers(sim))}</div></div>
    </div>`;
}

// --- Справи ---------------------------------------------------------------------

/** Справи, що чекають саме гравця: спершу ті, в яких спливає строк. */
export const playerCases = (sim: Simulation): readonly OpenCase[] =>
  sim.state.isAlive
    ? sim.openCases
        .filter((c) => !sim.state.isDeputised(c.area))
        .sort((a, b) => Number(b.urgent ?? false) - Number(a.urgent ?? false) || a.expiresWeek - b.expiresWeek)
    : [];

function today(sim: Simulation, chosenCase: number | null, allTips: boolean): string {
  const open = playerCases(sim);
  const shown = open.find((c) => c.id === chosenCase) ?? open[0];
  const advice = advise(sim).slice(0, 3);
  const others =
    open.length > 1
      ? `<div class="queue" role="group" aria-label="Справи на столі">${open
          .map((c) => `<button type="button" id="case-${c.id}" data-do="case" data-value="${c.id}" aria-pressed="${c === shown}">${icon(caseIcon(c.kind))}<span>${esc(c.title)}</span></button>`)
          .join('')}</div>`
      : '';
  return `${shown ? `<section aria-label="Рішення">${others}${caseCard(sim, shown)}</section>` : ''}
    ${advice.length > 0 ? `<section class="tips${allTips ? ' tips--all' : ''}"><h2>${shown ? 'А ще варто' : 'Що варто зробити'}</h2><ul>${advice.map(tip).join('')}</ul>${advice.length > 1 ? `<button type="button" id="all-tips" class="button tips__more" data-do="tips">Ще поради: ${advice.length - 1}</button>` : ''}</section>` : shown ? '' : calm(sim)}
    ${team(sim)}`;
}

/** Хто прийшов зі справою: знайомий конкурент або хтось із гостей. */
function face(sim: Simulation, c: OpenCase): string {
  const rival = rivalsState(sim).rivals.find((r) => r.id === c.actor);
  return rival ? boss(rival) : portrait(sender(c.kind), c.urgent ? 'bad' : c.kind === 'promotion' || c.kind === 'dividends' ? 'good' : 'plain');
}

function caseCard(sim: Simulation, c: OpenCase): string {
  const left = c.expiresWeek - sim.ticks + 1;
  const fallback = c.options.find((o) => o.id === c.fallback)?.label ?? '';
  return `<article class="case${c.urgent ? ' case--urgent' : ''}">
    <header>${face(sim, c)}<div><span>${esc(c.from)}</span><span class="case__due">${icon('clock')}${left <= 1 ? 'вирішити зараз' : `ще ${weeksText(left)}`}</span></div>${prop(c.kind)}</header>
    <h2>${esc(c.title)}</h2><p>${esc(c.body)}</p>
    ${c.facts ? `<dl class="tiles">${c.facts.map(fact).join('')}</dl>` : ''}
    <div class="options">${c.options
      .map((o) => {
        const advised = o.id === c.advice?.option;
        return `<button type="button" class="option${advised ? ' option--advised' : ''}" data-command="case.resolve" data-params="${esc(JSON.stringify({ id: c.id, option: o.id }))}"><b>${esc(o.label)}</b><span>${esc(o.hint)}</span>${
          advised ? `<em>${icon('idea')}Радить фахівець: ${esc(c.advice?.text ?? '')}</em>` : ''
        }</button>`;
      })
      .join('')}</div>
    <p class="hint">Якщо не відповісти: ${esc(fallback)}</p>
  </article>`;
}

/** Літерний рейтинг показуємо на шкалі, решту — числом. */
function fact([label, value]: readonly [string, string]): string {
  const [, letter, note] = /^([A-E]) — (.+)$/.exec(value) ?? [];
  if (!letter) return `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
  return `<div class="tiles__wide"><dt>${esc(label)}: ${esc(note ?? '')}</dt><dd class="grade">${[...'ABCDE'].map((l) => `<i class="grade--${l}"${l === letter ? ' aria-current="true"' : ' aria-hidden="true"'}>${l}</i>`).join('')}</dd></div>`;
}

// --- Порадник ---------------------------------------------------------------------

const AREA_ICONS: Readonly<Record<Area, IconName>> = { retail: 'people', corporate: 'business', treasury: 'liquidity', network: 'office', risk: 'eye', board: 'board' };
const TIP_WORD: Readonly<Record<Advice['tone'], string>> = { bad: 'терміново', warn: 'увага', good: 'нагода' };
/** Де подивитись подробиці, перш ніж погоджуватись. */
const DETAILS: Readonly<Record<string, string>> = {
  liquidity: 'term', 'rate-low': 'term', 'rate-high': 'term', 'usd-high': 'usd', capital: 'capital', fx: 'foreign', prudence: 'vital-attention', stance: 'vital-attention',
  'secured-start': 'secured', 'secured-pause': 'secured', 'secured-resume': 'secured', 'secured-down': 'secured', program: 'secured',
  'acquiring-start': 'acquiring', 'acquiring-loss': 'acquiring', 'acquiring-pause': 'acquiring', 'acquiring-resume': 'acquiring',
  'cutoff-up': 'retail', 'cutoff-down': 'retail', npl: 'retail', 'bonds-up': 'bonds', 'bonds-down': 'bonds',
};

function tip(a: Advice): string {
  const look = a.command.type.startsWith('rivals.') ? `rival-${String(a.command.params['id'])}` : DETAILS[a.id];
  const picture = a.command.type === 'project.start' ? projectIcon(String(a.command.params['id'])) : a.id === 'marketing' || a.id === 'campaign' ? 'megaphone' : a.id === 'audit' || a.id === 'takeover' ? 'handshake' : DETAILS[a.id] === 'secured' ? (a.command.params['product'] === 'car' ? 'car' : 'home') : DETAILS[a.id] === 'acquiring' ? 'terminal' : AREA_ICONS[a.area];
  const more = look
    ? `<button type="button" class="button button--quiet" id="more-${a.id}" data-do="sheet" data-value="${look}">Подробиці</button>`
    : '<button type="button" class="button button--quiet" data-do="tab" data-value="map">На карті</button>';
  return `<li class="tip-card tip-card--${a.tone}"><span class="tip-card__who">${portrait(head(a.area), a.tone)}${icon(picture)}</span><div><h3>${esc(a.title)} ${badge(a.tone, TIP_WORD[a.tone])}</h3><p>${esc(a.reason)}</p>
    <div class="tip-card__do"><button type="button" class="button button--main" data-command="${a.command.type}" data-params="${esc(JSON.stringify(a.command.params))}">${esc(a.label)}</button>${more}</div></div></li>`;
}

const calm = (sim: Simulation): string =>
  `<section class="calm">${icon('sun')}<div><h2>Усе спокійно</h2><p>${
    sim.ticks === 0 ? 'Огляньтесь: натисніть будь-який потік грошей, щоб побачити й змінити його. Тоді проживіть перший тиждень.' : 'Рішень не потрібно. «До події» проживе час до першої новини, яка вас стосується.'
  }</p></div></section>`;

function team(sim: Simulation): string {
  const areas = (Object.keys(AREA_TITLES) as Area[]).filter((a) => sim.state.isDeputised(a));
  const text = areas.length === 0 ? 'Усі напрями ведете ви.' : `Без вас працюють: ${areas.map((a) => AREA_TITLES[a].toLowerCase()).join(', ')}.`;
  return `<p class="team-line">${esc(text)} <button type="button" id="open-team" class="link" data-do="sheet" data-value="team">Змінити</button></p>`;
}

// --- Прибуток --------------------------------------------------------------------

export function profitDrivers(sim: Simulation, weeks = 4): string {
  if (sim.ticks === 0) return '<p class="hint">З’явиться після першого тижня: що принесло гроші, а що їх з’їло.</p>';
  const i = sim.incomeOver(weeks);
  const row = (label: string, value: typeof i.netProfit, strong = false) => ({ label, value: toMln(value), text: signed(value), strong });
  const rows = [
    row('Чисті відсотки', i.netInterestIncome),
    row('Комісії', i.netFeeIncome),
    row('Курс і торгівля', i.tradingResult),
    row('Люди, офіси, ІТ', negate({ ...i.totalOperatingCost, minor: i.totalOperatingCost.minor - i.marketingCost.minor })),
    row('Реклама й залучення', negate(i.marketingCost)),
    row('Резерви під кредити', negate(i.provisionCharge)),
    row('Штрафи та втрати', negate({ ...i.penalties, minor: i.penalties.minor + i.otherLoss.minor })),
    row('Податок', negate(i.tax)),
  ].filter((r) => Math.abs(r.value) >= 0.0005);
  return waterfall([...rows, row('Чистий прибуток', i.netProfit, true)]);
}

const mlnAxis = (v: number): string => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} млрд` : `${Math.round(v).toLocaleString('uk-UA')} млн`);

function warWeek(sim: Simulation): number | null {
  if (sim.calendar.startYear > 2022 || sim.date.year < 2022) return null;
  const week = sim.calendar.weekOfMonthStart(2022, 2) + 3;
  return week < sim.ticks ? week + 1 : null;
}

export function equityChart({ history, sim }: Session): string {
  // Витрати проводять наприкінці місяця, тож капітал показуємо за місяцями: інакше графік — пилка.
  const months = history.filter((h) => h.week % 4 === 0);
  if (months.length < 3) return '';
  const war = warWeek(sim);
  return chart('equity', {
    title: 'Капітал', series: [{ name: 'Капітал', values: months.map((h) => h.equity) }], format: mlnAxis,
    label: (i) => sim.calendar.formatShort(months[i]?.week ?? 0), ...(war === null ? {} : { mark: { index: war / 4, text: '24 лютого' } }),
  });
}

/** Літопис: капітал і події, що його зрушили. */
export function chronicle({ history, sim }: Session): string {
  if (history.length < 6) return '<p class="hint">З’явиться, щойно проживете кілька тижнів: лінія капіталу й події, що її зрушили.</p>';
  const war = warWeek(sim);
  const events: ChartEvent[] = [];
  for (const { week, severity, message } of sim.logs) {
    if ((severity === 'critical' || severity === 'success') && week + 1 < history.length) events.push({ index: week + 1, tone: TONE[severity], text: message.length > 90 ? `${message.slice(0, 88)}…` : message });
  }
  return `${chart('chronicle', {
    title: 'Капітал тиждень за тижнем', series: [{ name: 'Капітал', values: history.map((h) => h.equity) }], format: mlnAxis, events,
    label: (i) => sim.calendar.formatShort(history[i]?.week ?? 0), ...(war === null ? {} : { mark: { index: war, text: '24 лютого' } }),
  })}<p class="hint"><i class="key owner--good"></i>добра новина <i class="key owner--bad"></i>удар. Наведіть або торкніться, щоб згадати.</p>`;
}

export function volumesChart({ history, sim }: Session): string {
  if (history.length < 6) return '';
  const war = warWeek(sim);
  return chart('volumes', {
    title: 'Кошти клієнтів і кредити', format: mlnAxis, fromZero: true,
    series: [{ name: 'Кошти клієнтів', values: history.map((h) => h.deposits) }, { name: 'Кредити', values: history.map((h) => h.loans) }],
    label: (i) => sim.calendar.formatShort(history[i]?.week ?? 0), ...(war === null ? {} : { mark: { index: war, text: '24 лютого' } }),
  });
}

// --- Стрічка ---------------------------------------------------------------------------

const TONE: Readonly<Record<LogRecord['severity'], Tone>> = { info: 'plain', success: 'good', warning: 'warn', critical: 'bad' };
const WORD: Readonly<Record<LogRecord['severity'], string>> = { info: '', success: 'добре', warning: 'увага', critical: 'важливо' };

function feed({ sim, fresh }: Session): string {
  const latest = new Set(fresh);
  const records = [...sim.logs].reverse().slice(0, 30);
  if (records.length === 0) return '<p class="hint">Поки що тихо.</p>';
  return `<ol class="feed" id="feed" tabindex="0" aria-label="Стрічка подій">${records
    .map((r) => `<li class="feed__item feed__item--${TONE[r.severity]}${latest.has(r) ? ' feed__item--new' : ''}">${icon(sourceIcon(r.source))}<div><time>${esc(sim.calendar.format(r.week))}${WORD[r.severity] ? ` · ${WORD[r.severity]}` : ''}</time>${esc(r.message)}</div></li>`)
    .join('')}</ol>`;
}

const storeysText = (floors: number): string => `${plural(floors + 1, 'поверх', 'поверхи', 'поверхів')}`;

// --- Кінець гри --------------------------------------------------------------------------

function finale({ sim, history, scenario }: Session, result: Verdict): string {
  const [was, now] = [openingScene(scenario.id), readScene(sim)];
  const lost = sim.state.outcome?.kind === 'defeat';
  const mln = (v: number): string => `${v < 0 ? '−' : ''}${Math.round(Math.abs(v)).toLocaleString('uk-UA')} млн ₴`;
  return `<section class="finale${lost ? ' finale--lost' : ''}" id="finale"><p>${esc(sim.calendar.format(sim.week))}</p><h2>${esc(result.grade)}</h2>
    <p>${esc(sim.state.outcome?.message ?? '')} ${esc(result.text)}</p>
    <div class="then-now"><figure>${street(was, 'street--card')}<figcaption>Прийняли: ${storeysText(storeys(was.assets))}</figcaption></figure><figure>${street(now, 'street--card')}<figcaption>Лишаєте: ${storeysText(storeys(now.assets))}</figcaption></figure></div>
    ${facts([
      ['Створено вартості', mln(result.created)],
      ['Заступники без вас', result.deputiesSurvived ? mln(result.deputies) : 'теж утратили б банк'],
      ['Клієнтів', `${Math.round(history[0]?.clients ?? 0).toLocaleString('uk-UA')} → ${Math.round(history[history.length - 1]?.clients ?? 0).toLocaleString('uk-UA')}`],
      ['Прожито', `${(sim.ticks / WEEKS_IN_YEAR).toLocaleString('uk-UA', { maximumFractionDigits: 1 })} року`],
    ])}
    <p class="hint">Створена вартість — на скільки зріс капітал відтоді, як ви прийняли банк, плюс дивіденди, мінус нові внески акціонерів.</p>
    <button type="button" class="button button--main" data-do="restart">Нова гра</button></section>`;
}
