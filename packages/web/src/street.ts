/**
 * Вулиця перед банком: стан справ, намальований, а не перелічений.
 *
 * Кожна деталь щось означає: поверхи — розмір банку, тріщини — нестача капіталу,
 * черга — страх вкладників, погода — стан економіки, авто НБУ — увага регулятора.
 * Те саме сказано словами в підписі, тому малюнок схований від читачів екрана.
 */

import { toMln, type Simulation } from '@uabanksim/core';
import { createSimulation, type ScenarioId } from '@uabanksim/data';
import { acquiringState, depositsState, isShaky, networkState, projectsState, regulatorState, rivalDepositRate, rivalInfo, rivalsState, securedPortfolio, securedState, uptime, type RivalId } from '@uabanksim/modules';
import { vitals, type VitalId } from './health.ts';
import { signOf } from './rivals.ts';
import { decimal, percent, esc, type Tone } from './text.ts';

/** Конкурент на вашій вулиці. */
interface Neighbour {
  readonly id: RivalId;
  readonly state: 'open' | 'shaky' | 'closed' | 'yours';
  /** Щойно закрився: про це ще говорять. */
  readonly news: boolean;
  /** Ставка на плакаті, якщо йде акція. */
  readonly promo: string | null;
}

export interface Scene {
  readonly name: string;
  /** Активи, млрд ₴: скільки поверхів має будівля. */
  readonly assets: number;
  readonly clients: number;
  readonly month: number;
  readonly usd: number;
  readonly sky: Tone;
  readonly capital: Tone;
  readonly cash: Tone;
  readonly mood: Tone;
  readonly regulator: Tone;
  readonly inspection: boolean;
  /** Довіра ради 0..1: наскільки високо прапор. */
  readonly confidence: number;
  readonly building: boolean;
  readonly blackout: boolean;
  readonly powered: boolean;
  /** Після 24 лютого 2022 року вхід прикривають мішки з піском. */
  readonly war: boolean;
  /** Чи дає банк на авто: біля тротуару стоїть нове, з бантом. */
  readonly cars: number;
  /** Поверхи новобудови, куплені іпотекою банку; 0 — її немає. */
  readonly flats: number;
  /** Чи приймає кав'ярня картки: лише якщо в неї ваш термінал. */
  readonly cards: boolean;
  readonly neighbours: readonly Neighbour[];
}

const carsParked = (sim: Simulation): number => {
  const debt = toMln(securedPortfolio(sim, 'car'));
  return debt > 250 ? 2 : debt > 0 || securedState(sim).offers.car.open ? 1 : 0;
};
const flatsBuilt = (sim: Simulation): number => {
  const debt = toMln(securedPortfolio(sim, 'home'));
  return debt > 0 || securedState(sim).offers.home.open ? 2 + [30, 90, 200, 400, 800].filter((step) => debt >= step).length : 0;
};

export function readScene(sim: Simulation): Scene {
  const tone = new Map(vitals(sim).map((v) => [v.id, v] as const));
  const of = (id: VitalId): Tone => tone.get(id)?.tone ?? 'good';
  const { year, month, weekOfMonth } = sim.calendar.dateAt(sim.ticks);
  return {
    name: sim.state.bankName,
    assets: toMln(sim.balanceSheet().totalAssets) / 1000,
    clients: depositsState(sim).clients,
    month,
    usd: sim.macro.fx.USD,
    sky: of('weather'),
    capital: of('h2'),
    cash: of('lcr'),
    mood: of('mood'),
    regulator: of('attention'),
    inspection: regulatorState(sim).inspectionOpen,
    confidence: tone.get('confidence')?.level ?? 0.5,
    building: networkState(sim).building.length + projectsState(sim).running.size > 0,
    blackout: sim.macro.blackout > 0.1,
    powered: uptime(sim) >= 1,
    war: year > 2022 || (year === 2022 && (month > 2 || (month === 2 && weekOfMonth === 4))),
    cars: carsParked(sim),
    flats: flatsBuilt(sim),
    cards: acquiringState(sim).shops > 0,
    neighbours: rivalsState(sim).rivals.map((r) => ({
      id: r.id,
      state: r.yours ? 'yours' : r.closedWeek !== null ? 'closed' : isShaky(r) ? 'shaky' : 'open',
      news: !r.yours && r.closedWeek !== null && sim.ticks - r.closedWeek < 12,
      promo: r.promo > 0 ? percent(rivalDepositRate(sim, r), 0) : null,
    })),
  };
}

const openings = new Map<ScenarioId, Scene>();
/** Яким банк дістається гравцеві; рахуємо один раз на сценарій. */
export function openingScene(id: ScenarioId): Scene {
  const known = openings.get(id) ?? readScene(createSimulation(id, { seed: 1 }));
  openings.set(id, known);
  return known;
}

/** Обкладинка сценарію: той самий банк у мить, про яку сценарій. */
export function coverScene(id: ScenarioId): Scene {
  const scene = openingScene(id);
  if (id === 'crisis-2022') return { ...scene, sky: 'warn', blackout: true, war: true, month: 12 };
  if (id === 'crisis-2014') return { ...scene, sky: 'bad', mood: 'bad', capital: 'warn', month: 4 };
  if (id === 'career') return { ...scene, building: true, month: 7 };
  return { ...scene, sky: 'good', month: 5 };
}

type Season = 'winter' | 'spring' | 'summer' | 'autumn';
const seasonOf = (month: number): Season => (month === 12 || month < 3 ? 'winter' : month < 6 ? 'spring' : month < 9 ? 'summer' : 'autumn');

const WIDTH = 1200;
const HEIGHT = 300;
const GROUND = 258;
const CENTER = 600;

/** Псевдовипадкове число 0..1 за номером: малюнок не тремтить між тижнями. */
const noise = (n: number): number => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};
const times = (n: number, draw: (i: number) => string): string => Array.from({ length: Math.max(0, n) }, (_, i) => draw(i)).join('');
const rect = (className: string, x: number, y: number, w: number, h: number, r = 0): string =>
  `<rect class="${className}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"${r ? ` rx="${r}"` : ''}/>`;
/** Частина малюнка, натиснувши яку, відкриваєш подробиці. */
const hot = (sheet: string, title: string, body: string): string => `<g class="hot" data-do="sheet" data-value="${sheet}"><title>${esc(title)}</title>${body}</g>`;

/** Активи, млрд ₴, з яких починається кожен наступний поверх. */
const FLOORS = [0.4, 0.8, 1.6, 3, 5, 8, 13] as const;
export const storeys = (assets: number): number => FLOORS.filter((step) => assets >= step).length;

// --- Тло -------------------------------------------------------------------------

function sky(s: Scene): string {
  const clouds = s.sky === 'good' ? 2 : s.sky === 'warn' ? 5 : 8;
  const cloud = (i: number): string => {
    const x = 90 + ((i * 397 + 60) % 1060);
    const y = 78 + noise(i + 3) * 40;
    const k = 0.7 + noise(i) * 0.6;
    return `<g transform="translate(${x} ${y.toFixed(0)}) scale(${k.toFixed(2)})"><path class="cloud drift-x" style="--d:${-i * 7}s" d="M-52 18a18 18 0 0 1 6-35 30 30 0 0 1 56-9 24 24 0 0 1 38 18 14 14 0 0 1 4 26z"/></g>`;
  };
  return `<circle class="sun" cx="880" cy="76" r="30"/>${times(clouds, cloud)}`;
}

/** Сусідні будинки: ліворуч від обмінника й праворуч від банку. */
const HOUSES = [[-10, 118, 96], [100, 92, 84], [196, 132, 92], [920, 126, 92], [1024, 96, 86], [1122, 140, 100]] as const;
/** Хто де винаймає перший поверх. Піксель відділень не має, тому дивиться з даху. */
const ADDRESSES: Readonly<Record<RivalId, number>> = { kasa: 2, forsazh: 3, promin: 1, alpen: 4, chumak: 0, pixel: 5 };

function shopfront(n: Neighbour): string {
  const [x, h, w] = HOUSES[ADDRESSES[n.id]] ?? HOUSES[0];
  const yours = n.state === 'yours';
  const { title } = rivalInfo(n.id);
  // Куплений банк носить уже ваш знак.
  const short = yours ? 'Тепер ви' : rivalInfo(n.id).short;
  const closed = n.state === 'closed';
  const brand = `brand--${closed ? 'closed' : yours ? 'own' : n.id}`;
  const mark = (left: number, top: number, size: number): string => `<g fill="#fff" transform="translate(${left} ${top}) scale(${(size / 24).toFixed(2)})">${signOf(yours ? 'own' : n.id)}</g>`;
  if (n.id === 'pixel') {
    // Вулиця обрізана праворуч, тому щит стоїть ближче до лівого краю даху.
    const [left, top] = [1040, GROUND - 96 - 48];
    return hot('rival-pixel', title, `<path class="post" d="M${left + 12} ${top + 34}v16M${left + 54} ${top + 34}v16"/>${rect(brand, left, top, 66, 34, 2)}${mark(left + 3, top + 4, 17)}<text class="shop-word" x="${left + 42}" y="${top + 16}" text-anchor="middle">${closed ? 'ЗАЧИ-' : yours ? 'Тепер' : short.slice(0, 7)}</text><text class="shop-word" x="${left + (closed ? 42 : 33)}" y="${top + 28}" text-anchor="middle">${closed ? 'НЕНО' : n.promo ? `вклад ${n.promo}` : yours ? 'це ви' : 'без черг'}</text>`);
  }
  const top = GROUND - 48;
  const front = closed
    ? `${rect('pane', x + 6, top + 18, w - 12, 30)}<path class="planks" d="M${x + 4} ${top + 24}l${w - 8} 12M${x + 4} ${top + 38}l${w - 8} -12"/>`
    : `${rect('lit', x + 8, top + 19, w - 42, 22, 1)}${rect('door', x + w - 28, top + 18, 18, 30, 1)}${n.promo ? `${rect('poster', x + 12, top + 20, w - 50, 20, 1)}<text class="poster-word" x="${x + 12 + (w - 50) / 2}" y="${top + 34.5}" text-anchor="middle">${n.promo}</text>` : ''}`;
  return hot(`rival-${n.id}`, title, `${rect('shop', x, top, w, 48)}${front}${rect(brand, x - 2, top, w + 4, 16, 1)}${mark(x + 2, top + 1.5, 13)}<text class="shop-word" x="${x + 19}" y="${top + 11.5}">${closed ? 'ЗАЧИНЕНО' : esc(short)}</text>${
    n.state === 'shaky' ? `<path class="crack" d="M${x + w - 20} ${GROUND - h}l-8 15 7 10 -9 16"/>` : ''}`);
}

function town(s: Scene): string {
  const far = [[0, 90], [70, 120], [150, 76], [215, 104], [300, 132], [385, 84], [455, 110], [700, 96], [850, 88], [925, 118], [1010, 80], [1085, 126], [1160, 98]] as const;
  // Церква з грушоподібною банею, як по всій країні.
  const church = `<g transform="translate(442 0)"><path class="far" d="M352 ${GROUND}V166h-8c0-12 8-14 12-22 6-8 4-14 10-19 6 5 4 11 10 19 4 8 12 10 12 22h-8v${GROUND - 166}z"/><path class="far-line" d="M366 125v-16M361 113h10"/></g>`;
  const house = ([x, h, w]: readonly [number, number, number], k: number): string => {
    const [cols, rows] = [Math.floor((w - 12) / 18), Math.floor((h - 16) / 20)];
    const windows = times(cols * rows, (i) => {
      const lit = noise(k * 31 + i) > (s.blackout ? 0.94 : 0.55);
      return rect(lit ? 'lit' : 'pane', x + 11 + (i % cols) * 18, GROUND - h + 12 + Math.floor(i / cols) * 20, 9, 11, 1);
    });
    return `${rect(`house house--${k % 3}`, x, GROUND - h, w, h)}${seasonOf(s.month) === 'winter' ? rect('snow', x - 2, GROUND - h - 4, w + 4, 6, 3) : ''}${windows}`;
  };
  return `${far.map(([x, h]) => rect('far', x, GROUND - h, 74, h)).join('')}${church}${HOUSES.map(house).join('')}${s.neighbours.map(shopfront).join('')}`;
}

function tree(x: number, size: number, season: Season): string {
  const [w, h] = [22 * size, 58 * size];
  const trunk = `<path class="trunk" d="M${x} ${GROUND + 4}V${(GROUND - h * 0.75).toFixed(0)}M${x} ${(GROUND - h * 0.4).toFixed(0)}l${(w * 0.5).toFixed(0)} ${(-h * 0.25).toFixed(0)}M${x} ${(GROUND - h * 0.5).toFixed(0)}l${(-w * 0.5).toFixed(0)} ${(-h * 0.22).toFixed(0)}"/>`;
  return season === 'winter' ? trunk : `${trunk}<ellipse class="crown crown--${season}" cx="${x}" cy="${(GROUND - h * 0.82).toFixed(0)}" rx="${w.toFixed(0)}" ry="${(h * 0.44).toFixed(0)}"/><ellipse class="crown-light" cx="${(x - w * 0.3).toFixed(0)}" cy="${(GROUND - h * 0.95).toFixed(0)}" rx="${(w * 0.5).toFixed(0)}" ry="${(h * 0.2).toFixed(0)}"/>`;
}

// --- Люди ---------------------------------------------------------------------------

const COATS = 6;
/** Людина на повен зріст; ноги стоять у точці (0, 0). */
function person(i: number, look: { readonly worried?: boolean; readonly umbrella?: boolean; readonly winter?: boolean } = {}): string {
  const tall = 0.9 + noise(i * 3) * 0.2;
  return `<g transform="scale(${(noise(i * 5) > 0.5 ? tall : -tall).toFixed(2)} ${tall.toFixed(2)})"><path class="legs" d="M-4 -18L-5 0M4 -18L5 0"/><path class="coat coat--${i % COATS}" d="M-8 -15c-1-14 1-25 8-25s9 11 8 25z"/><circle class="skin skin--${i % 3}" cy="-46" r="6.5"/>${
    look.winter ? '<path class="hat" d="M-7 -47a7 7 0 0 1 14 0z"/>' : `<path class="hair hair--${i % 4}" d="M-7 -45c-1-10 14-11 14-1-4-4-9-5-14 1z"/>`
  }${look.umbrella ? '<path class="pole" d="M9 -28V-68"/><path class="umbrella" d="M-13 -62a22 18 0 0 1 44 0z"/>' : ''}${look.worried && !look.umbrella ? '<path class="worry" d="M-4 -60l-3 -5M0 -62v-6M4 -60l3 -5"/>' : ''}</g>`;
}

function crowd(s: Scene, door: number): string {
  const n = s.mood === 'bad' ? 13 : s.mood === 'warn' ? 6 : 2;
  const look = { worried: s.mood === 'bad', umbrella: s.sky === 'bad', winter: seasonOf(s.month) === 'winter' };
  const queue = times(n, (i) => `<g transform="translate(${(door + 34 + i * (s.mood === 'bad' ? 19 : 26)).toFixed(0)} ${GROUND + 10 + (i % 2) * 3})"><g class="${s.mood === 'good' ? '' : 'fidget'}" style="--d:${(-i * 0.37).toFixed(2)}s">${person(i + 2, look)}</g></g>`);
  // Перехожих тим більше, чим більше клієнтів має банк.
  const walkers = times(Math.min(7, 2 + Math.floor(Math.log2(1 + s.clients / 12_000))), (i) => {
    const time = 38 + noise(i + 40) * 26;
    return `<g class="walk walk--${i % 2 ? 'left' : 'right'}" style="--time:${time.toFixed(0)}s;--d:${(-time * noise(i + 9)).toFixed(1)}s"><g transform="translate(0 ${GROUND + 24 + (i % 3) * 4})"><g class="step">${person(i + 20, { winter: look.winter })}</g></g></g>`;
  });
  return hot('vital-mood', 'Вкладники', queue) + walkers;
}

// --- Банк ------------------------------------------------------------------------------

function bankHouse(s: Scene): string {
  const floors = storeys(s.assets);
  const width = 214 + floors * 8;
  const left = CENTER - width / 2;
  const base = 84;
  const floor = floors > 5 ? 14 : 17;
  const top = GROUND - base - floors * floor;
  const lit = !s.blackout || s.powered;
  const columns = Math.floor((width - 16) / 22);
  const windows = times(floors * columns, (i) => rect(lit && noise(i + 70) > 0.3 ? 'lit' : 'pane', left + 12 + (i % columns) * 22, top + 5 + Math.floor(i / columns) * floor, 12, 9, 1));
  const cracks =
    s.capital === 'good' ? '' : `<path class="crack" d="M${left + 26} ${GROUND - base}l9 15-7 9 11 17-5 12"/>${s.capital === 'bad' ? `<path class="crack" d="M${left + width - 24} ${GROUND - 78}l-10 14 8 11-13 16 6 18M${CENTER + 58} ${GROUND - 98}l-8 -10 4 -9"/>` : ''}`;
  const flag = (1 - Math.min(1, Math.max(0.08, s.confidence))) * 24;
  const winter = seasonOf(s.month) === 'winter';
  const portico = CENTER - 92;
  const name = Math.min(13, 205 / s.name.length);
  return `${hot('vital-confidence', 'Довіра ради: чим вище прапор, тим міцніша', `<path class="mast" d="M${CENTER} ${top}v-36"/><g class="flag" transform="translate(${CENTER} ${(top - 35 + flag).toFixed(1)})"><path class="wave" d="M1 0c9-5 15 5 28 0v14c-13 5-19-5-28 0z"/></g>`)}
    ${hot('profit', 'Банк', `${rect('tower', left, top, width, GROUND - top)}${rect('tower-edge', left - 5, top - 5, width + 10, 7, 1)}${winter ? rect('snow', left - 6, top - 10, width + 12, 6, 3) : ''}${windows}
      ${rect('plinth', left - 8, GROUND - 9, width + 16, 14)}
      <path class="roof" d="M${CENTER} ${GROUND - 116}l106 32h-212z"/><path class="roof-face" d="M${CENTER} ${GROUND - 108}l78 21h-156z"/><text class="hryvnia" x="${CENTER}" y="${GROUND - 88}" text-anchor="middle">₴</text>${winter ? `<path class="snow-line" d="M${CENTER - 106} ${GROUND - 85}l106 -32 106 32"/>` : ''}
      ${rect('frieze', portico, GROUND - 84, 184, 18)}<text class="sign" x="${CENTER}" y="${GROUND - 71}" text-anchor="middle" style="font-size:${name.toFixed(1)}px">${esc(s.name)}</text>
      ${rect('porch', portico + 4, GROUND - 66, 176, 66)}${[-62, 40].map((x) => rect(lit ? 'lit' : 'pane', CENTER + x, GROUND - 54, 22, 32, 1)).join('')}
      ${rect('door', CENTER - 17, GROUND - 50, 34, 50, 1)}<path class="door-line" d="M${CENTER} ${GROUND - 50}v50M${CENTER - 5} ${GROUND - 24}v6M${CENTER + 5} ${GROUND - 24}v6"/>
      ${[-84, -36, 25, 73].map((x) => `${rect('column', CENTER + x, GROUND - 66, 11, 66)}${rect('column-edge', CENTER + x + 7, GROUND - 66, 4, 66)}`).join('')}
      ${rect('stair', portico - 4, GROUND - 1, 192, 6)}${rect('stair', portico - 12, GROUND + 5, 208, 6)}`)}
    ${cracks ? hot('vital-h2', 'Тріщини: капіталу замало', cracks) : ''}
    ${s.war ? times(9, (i) => `<ellipse class="bag" cx="${portico - 4 + (i % 5) * 15 + (i > 4 ? 7 : 0)}" cy="${GROUND + 4 - (i > 4 ? 9 : 0)}" rx="9" ry="5.5"/>`) : ''}`;
}

/** Банкомат: працює, порожніє чи вже порожній. */
function atm(s: Scene): string {
  const x = 452;
  const word = { good: '₴ ₴', warn: '₴ ?', bad: 'НЕМАЄ', plain: '' }[s.cash];
  return hot('vital-lcr', 'Готові гроші', `${rect('atm', x, GROUND - 54, 38, 60, 3)}${rect('atm-top', x, GROUND - 54, 38, 11, 3)}<text class="atm-word" x="${x + 19}" y="${GROUND - 45.5}" text-anchor="middle">БАНКОМАТ</text>
    ${rect(`screen screen--${s.cash}`, x + 5, GROUND - 40, 28, 17, 1)}<text class="screen-word" x="${x + 19}" y="${GROUND - 28}" text-anchor="middle">${word}</text>${rect('slot', x + 9, GROUND - 14, 20, 3)}${s.cash === 'good' ? rect('note', x + 11, GROUND - 13, 16, 9) : ''}`);
}

/** Обмінник: вивіска з курсом видна здалеку. */
function exchange(s: Scene): string {
  const x = 312;
  return hot('vital-weather', 'Курс долара', `${rect('kiosk', x, GROUND - 74, 104, 80, 2)}<path class="awning" d="M${x - 6} ${GROUND - 74}h116l-7 -16h-102z"/>${times(5, (i) => `<path class="awning-stripe" d="M${x + 4 + i * 21} ${GROUND - 74}h10l-1 -16h-9z"/>`)}
    ${rect('led', x + 8, GROUND - 66, 88, 34, 3)}<text class="led-title" x="${x + 52}" y="${GROUND - 55}" text-anchor="middle">ОБМІН  USD</text><text class="led-rate" x="${x + 52}" y="${GROUND - 37}" text-anchor="middle">${decimal(s.usd, 2)}</text>
    ${rect('pane', x + 18, GROUND - 26, 68, 18, 1)}${rect('slot', x + 12, GROUND - 7, 80, 3)}`);
}

function regulator(s: Scene): string {
  if (s.regulator === 'good' && !s.inspection) return '';
  const x = 318;
  return hot('vital-attention', 'НБУ придивляється', `<g transform="translate(${x} ${GROUND + 26})"><path class="car" d="M0 -6v-12c0-5 4-7 10-8l12-13c2-2 4-3 7-3h27c4 0 6 1 9 4l11 12c9 1 13 4 13 10v10z"/><path class="car-glass" d="M17 -27l9-9h13v9zM43 -36h12l9 9h-21z"/><text class="car-word" x="45" y="-12" text-anchor="middle">НБУ</text><circle class="wheel" cx="20" cy="-5" r="8"/><circle class="wheel" cx="68" cy="-5" r="8"/></g>${
    s.regulator === 'bad' || s.inspection ? `<g transform="translate(${x + 118} ${GROUND + 13})">${person(30)}<path class="folder" d="M4 -30h12v15h-12z"/></g>` : ''
  }`);
}

/** Нове авто з бантом: його щойно купили в кредит. */
function newCar(x: number, paint: number): string {
  return `<g transform="translate(${x} ${GROUND + 26})"><path class="buy buy--${paint}" d="M0 -6v-12c0-5 4-7 10-8l12-13c2-2 4-3 7-3h27c4 0 6 1 9 4l11 12c9 1 13 4 13 10v10z"/><path class="car-glass" d="M17 -27l9-9h13v9zM43 -36h12l9 9h-21z"/><path class="bow" d="M41 -42l-13 -8v13zM41 -42l13 -8v13z"/><circle class="bow-knot" cx="41" cy="-42" r="3.4"/><circle class="wheel" cx="20" cy="-5" r="8"/><circle class="wheel" cx="68" cy="-5" r="8"/></g>`;
}

const parked = (s: Scene): string => (s.cars === 0 ? '' : hot('secured', 'Авто, куплені за ваші кредити', `${newCar(128, 0)}${s.cars > 1 ? newCar(22, 1) : ''}`));

/** Новобудова росте разом із портфелем іпотеки. */
function newHomes(s: Scene): string {
  if (s.flats === 0) return '';
  const [x, w, floor] = [736, 78, 21];
  const top = GROUND - s.flats * floor - 6;
  return hot('secured', 'Житло, куплене за вашу іпотеку', `${rect('flats', x, top, w, GROUND - top)}${times(s.flats * 4, (i) => rect(!s.blackout && noise(i + 200) > 0.35 ? 'lit' : 'pane', x + 7 + (i % 4) * 17, top + 9 + Math.floor(i / 4) * floor, 11, 12, 1))}${rect('flats-roof', x - 3, top - 4, w + 6, 6, 1)}${rect('flats-sign', x + 5, top - 21, w - 10, 17, 2)}<text class="shop-word" x="${x + w / 2}" y="${top - 9}" text-anchor="middle">ОСЕЛЯ</text>`);
}

/** Кав'ярня навпроти: до вашого термінала — лише готівка. */
function cafe(s: Scene): string {
  const [x, w] = [826, 62];
  const top = GROUND - 62;
  const open = !s.blackout || s.powered;
  return hot('acquiring', s.cards ? 'Кав’ярня з вашим терміналом' : 'Кав’ярня: лише готівка', `${rect('cafe', x, top, w, 66, 2)}${rect(open ? 'lit' : 'pane', x + 6, top + 22, w - 12, 20, 1)}<path class="cafe-awning" d="M${x - 5} ${top + 20}h${w + 10}l-6 -14h-${w - 2}z"/>${times(4, (i) => `<path class="awning-stripe" d="M${x + 3 + i * 17} ${top + 20}h8l-1 -14h-7z"/>`)}
    ${rect('cafe-sign', x + 4, top - 12, w - 8, 15, 2)}<text class="shop-word" x="${x + w / 2}" y="${top - 1}" text-anchor="middle">КАВА</text>${rect('cafe-counter', x - 3, top + 42, w + 6, 5, 1)}<path class="cafe-cup" d="M${x + 11} ${top + 33}h9l-1.5 9h-6z"/>
    ${s.cards
      ? `${rect('pos__body', x + 37, top + 27, 13, 17, 2)}${rect('pos__screen', x + 39.5, top + 29.5, 8, 5, 1)}<path class="cafe-waves" d="M${x + 33} ${top + 30}a6 6 0 0 0 0 9M${x + 29} ${top + 27}a10 10 0 0 0 0 15"/>${rect('cafe-note cafe-note--yes', x + 5, top + 50, w - 10, 12, 1)}<text class="cafe-word" x="${x + w / 2}" y="${top + 58.8}" text-anchor="middle">КАРТКОЮ</text>`
      : `${rect('cafe-note', x + 5, top + 50, w - 10, 12, 1)}<text class="cafe-word" x="${x + w / 2}" y="${top + 58.8}" text-anchor="middle">ГОТІВКА</text>`}`);
}

function crane(s: Scene): string {
  if (!s.building) return '';
  const x = 868;
  return `<g class="crane" data-do="tab" data-value="map"><title>Щось будується</title><path class="crane__line" d="M${x} ${GROUND}V58M${x + 10} ${GROUND}V58M${x - 52} 62h176M${x + 5} 40L${x - 48} 62M${x + 5} 40l114 22"/>${times(9, (i) => `<path class="crane__line" d="M${x} ${GROUND - i * 21}l10 -21"/>`)}${rect('crane__cab', x - 3, 62, 16, 14, 1)}${rect('crane__weight', x - 50, 62, 18, 14)}<g class="sway"><path class="crane__rope" d="M${x + 88} 62v62"/>${rect('crane__load', x + 74, 124, 28, 12, 1)}</g></g>`;
}

function fall(s: Scene): string {
  const season = seasonOf(s.month);
  if (season === 'winter') return `<g class="flakes">${times(34, (i) => `<circle class="flake" style="--d:${(-noise(i) * 14).toFixed(1)}s" cx="${(noise(i + 5) * WIDTH).toFixed(0)}" cy="-6" r="${(1.4 + noise(i + 8) * 1.6).toFixed(1)}"/>`)}</g>`;
  if (s.sky === 'bad') return `<g class="rain">${times(60, (i) => `<path class="drop" style="--d:${(-noise(i) * 0.9).toFixed(2)}s" d="M${(noise(i + 5) * (WIDTH + 80)).toFixed(0)} -30l-6 22"/>`)}</g>`;
  if (season === 'autumn') return times(9, (i) => `<path class="leaf" style="--d:${(-noise(i) * 11).toFixed(1)}s" d="M${(noise(i + 15) * WIDTH).toFixed(0)} 130q6 -5 11 0-6 5 -11 0z"/>`);
  return '';
}

/** Уся картина. `className` задає розмір. */
export function street(s: Scene, className = ''): string {
  const season = seasonOf(s.month);
  const classes = ['street', `street--${s.sky}`, s.blackout ? 'street--dark' : '', className].filter(Boolean).join(' ');
  return `<svg class="${classes}" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${sky(s)}${town(s)}${newHomes(s)}${crane(s)}${rect(`ground ground--${season}`, 0, GROUND, WIDTH, HEIGHT - GROUND)}${rect('road', 0, GROUND + 32, WIDTH, HEIGHT - GROUND - 32)}
    ${tree(288, 1.1, season)}${tree(894, 1.2, season)}${tree(96, 1, season)}${tree(1116, 1.05, season)}${cafe(s)}${exchange(s)}${bankHouse(s)}${atm(s)}${regulator(s)}${parked(s)}${crowd(s, CENTER + 92)}${fall(s)}</svg>`;
}

const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];

/** Те, що видно на картині, одним-двома реченнями. */
export function caption(s: Scene): string {
  const weather = { good: 'на ринку ясно', warn: 'ринок хмариться', bad: 'на ринку гроза', plain: '' }[s.sky];
  const queue = { good: 'біля дверей спокійно', warn: 'біля дверей збирається черга', bad: 'вкладники стоять у черзі за грошима', plain: '' }[s.mood];
  const rest = [
    s.capital === 'good' ? '' : s.capital === 'warn' ? 'На стіні тріщина: капітал упритул.' : 'Стіни тріщать: бракує капіталу.',
    s.cash === 'bad' ? 'Банкомат порожній.' : '',
    s.inspection ? 'НБУ прийшов з перевіркою.' : s.regulator === 'good' ? '' : 'Навпроти стоїть авто НБУ.',
    s.blackout ? (s.powered ? 'У місті темно, а у вас світло.' : 'Світла немає.') : '',
    ...s.neighbours.filter((n) => n.news).map((n) => `${rivalInfo(n.id).title}: двері зачинено.`),
    ...s.neighbours.filter((n) => n.promo !== null).map((n) => `${rivalInfo(n.id).title} заманює вкладників: ${n.promo}.`),
    s.flats > 0 && s.cars > 0 ? 'За ваші кредити купують авто й квартири.' : s.flats > 0 ? 'Поруч росте будинок, куплений за вашу іпотеку.' : s.cars > 0 ? 'Біля тротуару — авто, куплені за ваші кредити.' : '',
    s.cards ? 'У кав’ярні навпроти платять карткою через ваш термінал.' : '',
    s.building ? 'За рогом працює кран: щось будується.' : '',
  ].filter(Boolean);
  return `${MONTHS[s.month - 1] ?? ''}: ${weather}, ${queue}. ${rest.join(' ')}`.trim();
}

export function streetHtml(sim: Simulation): string {
  const s = readScene(sim);
  const floors = storeys(s.assets);
  const next = FLOORS[floors];
  return `<figure class="outside"><div class="outside__view">${street(s, 'street--main')}</div><figcaption><span>${esc(caption(s))}</span><small><span class="outside__swipe">Погортайте вулицю вбік: там конкуренти. </span>${
    next === undefined ? 'Вищої будівлі в місті немає.' : `Новий поверх — коли активи сягнуть ${decimal(next, 1)} млрд ₴.`
  }</small></figcaption></figure>`;
}
