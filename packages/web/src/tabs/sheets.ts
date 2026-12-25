/**
 * Подробиці й керування: панель, що відкривається від натискання на картинку.
 *
 * Порядок усюди однаковий: що це, що можна вирішити, цифри для прискіпливих.
 */

import { ACC, scale, sum, toMln, type Area, type Money, type Simulation } from '@uabanksim/core';
import {
  AREA_TITLES,
  RATINGS,
  RECAPITALISATION_WEEKS,
  boardState,
  bondDiscount,
  branchCount,
  businessFeeRate,
  clientEconomics,
  closingTrade,
  corporatePortfolio,
  corporateState,
  depositsState,
  inUah,
  interbankLimit,
  lendingState,
  nplPrice,
  refinancingLimit,
  refinancingRate,
  regulatorState,
  retailNpl,
  retailPortfolio,
  rolloverRate,
  roundTrade,
  targetBusinessBalances,
  treasuryState,
  usdPosition,
  usdPurchaseLimit,
  rivalInfo,
  rivalsState,
  type RivalId,
} from '@uabanksim/modules';
import { chart, stack } from '../charts.ts';
import type { NodeId } from '../flow.ts';
import { dial, vitals, type VitalId } from '../health.ts';
import { icon, type IconName } from '../icons.ts';
import { choiceHtml } from '../levers.ts';
import { boardTable, head, portrait } from '../portraits.ts';
import type { Sample, Session } from '../session.ts';
import { badge, count, decimal, esc, facts, mlnUah, percent, ratioText, uah } from '../text.ts';
import { acquiringBody, acquiringTeaser } from './acquiring.ts';
import { equityChart, profitDrivers, volumesChart } from './bank.ts';
import { areaBar, capitalForm, commandButton, table } from './common.ts';
import { rivalBody } from './market.ts';
import { securedBody } from './secured.ts';

export type SheetId = NodeId | 'acquiring' | 'profit' | 'team' | `vital-${VitalId}` | `rival-${RivalId}`;

interface Sheet {
  readonly title: string;
  readonly icon: IconName;
  /** Чиє це поле: показуємо, хто ним керує. */
  readonly area?: Area;
  readonly lead: string;
  readonly body: string;
}

const part = (label: string, value: Money, text = uah(value)) => ({ label, value: toMln(value), text });
const more = (title: string, id: string, body: string): string => `<details id="more-${id}"><summary>${esc(title)}</summary>${body}</details>`;
const link = (label: string, action: 'sheet' | 'tab', value: string): string =>
  `<button type="button" class="button" data-do="${action}" data-value="${value}">${esc(label)}${icon('arrow')}</button>`;
const links = (...items: readonly string[]): string => `<div class="links">${items.join('')}</div>`;

const STAGE = { 1: ['good', 'платить'], 2: ['warn', 'ризик'], 3: ['bad', 'дефолт'] } as const;

const SHEETS: Readonly<Record<NodeId | 'acquiring' | 'profit' | 'team', (session: Session) => Sheet>> = {
  accounts({ sim }) {
    const d = depositsState(sim);
    const e = clientEconomics(sim);
    return {
      title: 'Рахунки людей', icon: 'people',
      lead: 'Гроші на картках: майже безкоштовні, але можуть піти будь-якої миті. Їх приносять нові клієнти, а клієнтів — відділення, застосунок, реклама і репутація.',
      body: `${facts([
        ['Клієнтів', count(d.clients)],
        ['Отримують у нас зарплату', count(d.payrollClients)],
        ['Клієнт приносить за місяць', `${decimal(e.fee, 1)} ₴`],
        ['Клієнт коштує за місяць', `${decimal(e.cost, 1)} ₴`],
      ])}${links(link('Відділення й реклама', 'tab', 'map'), link('Конкуренти', 'tab', 'market'), link('Настрій вкладників', 'sheet', 'vital-mood'))}`,
    };
  },
  term({ sim }) {
    return {
      title: 'Вклади в гривні', icon: 'people', area: 'retail',
      lead: 'Дорожчі за гроші на картках, зате лежать пів року. Обраний рівень тримається сам, навіть коли ринок рухається.',
      body: `${choiceHtml(sim, 'rate-uah')}${facts([
        ['Ринок платить', percent(sim.macro.depositRate)],
        ['Вкладників лишається на новий строк', percent(rolloverRate(sim, 'UAH'), 0)],
      ])}${links(link('Скільки платять інші', 'tab', 'market'))}`,
    };
  },
  usd({ sim }) {
    return {
      title: 'Вклади в доларах', icon: 'dollar', area: 'retail',
      lead: 'Ставка нижча, ніж у гривні, але борг росте разом із курсом. Тримайте стільки доларів, скільки винні.',
      body: `${choiceHtml(sim, 'rate-usd')}${facts([
        ['Винні вкладникам', uah(sim.journal.balance(ACC.termDepositsRetail, 'USD'))],
        ['Лежить у банках', uah(sim.journal.balance(ACC.nostroBanks, 'USD'))],
        ['Ринок платить', percent(sim.macro.depositRateUsd)],
      ])}${links(link('Чи вистачає доларів', 'sheet', 'foreign'))}`,
    };
  },
  firms({ sim }) {
    const balance = sim.journal.balance(ACC.currentAccountsCorporate);
    return {
      title: 'Рахунки бізнесу', icon: 'business', area: 'corporate',
      lead: 'Безкоштовні гроші й комісії. Компанії обирають банк, де є повноформатні відділення, добра репутація і де їм дають кредит.',
      body: `${facts([
        ['Залишки зараз', uah(balance)],
        ['Куди йдуть', mlnUah(targetBusinessBalances(sim))],
        ['Комісії на місяць', uah(scale(balance, businessFeeRate(sim)))],
      ])}${acquiringTeaser(sim)}${links(link('Кредити бізнесу', 'sheet', 'corporate'), link('Відділення', 'tab', 'map'))}`,
    };
  },
  acquiring({ sim }) {
    return {
      title: 'Термінали в магазинах', icon: 'terminal', area: 'corporate',
      lead: 'Магазин віддає банкові частку кожної оплати карткою. Більшість її йде далі, зате виручка крамниць лежить на ваших рахунках безкоштовно.',
      body: `${acquiringBody(sim)}${links(link('Рахунки бізнесу', 'sheet', 'firms'), link('Рахунки людей', 'sheet', 'accounts'), link('Власний процесинг', 'tab', 'map'))}`,
    };
  },
  debts({ sim }) {
    const { journal } = sim;
    return {
      title: 'Борги банку', icon: 'bank',
      lead: 'Коли своїх грошей бракує, банк позичає — спершу в інших банків, потім у НБУ. Якщо обидва відмовлять, платежі стануть. Три тижні поспіль — кінець.',
      body: `${stack([
        part('Інші банки', journal.balance(ACC.interbankTaken)),
        part('Рефінансування НБУ', journal.balance(ACC.nbuRefinancing)),
        part('Затримані платежі', journal.balance(ACC.otherPayables)),
      ])}${facts([
        ['Банки дадуть ще', uah(interbankLimit(sim))],
        ['НБУ дасть ще', `${uah(refinancingLimit(sim))} під ${percent(refinancingRate(sim))}`],
      ])}${links(link('Готові гроші', 'sheet', 'cash'))}`,
    };
  },
  capital(session) {
    const { sim } = session;
    return {
      title: 'Капітал', icon: 'capital', area: 'board',
      lead: 'Власні гроші банку: подушка, що приймає всі збитки. Росте з прибутку або з внесків акціонерів.',
      body: `${capitalForm(sim)}${equityChart(session)}${facts([['Н2: капітал до ризикових активів', ratioText(sim.ratios().h2)], ['НБУ вимагає', 'від 10%']])}${links(link('З чого складається прибуток', 'sheet', 'profit'))}`,
    };
  },
  retail({ sim }) {
    const { cohorts, lastIssued } = lendingState(sim);
    const stage = (key: 'stage1' | 'stage2' | 'stage3'): Money => sum(cohorts.map((c) => c[key]));
    return {
      title: 'Кредити людям', icon: 'people', area: 'retail',
      lead: 'Найприбутковіше і найризикованіше місце для грошей. М’якший відбір — більше кредитів і більше тих, хто не поверне.',
      body: `${choiceHtml(sim, 'cutoff')}${choiceHtml(sim, 'markup')}<h3>Портфель: ${esc(uah(retailPortfolio(sim)))}</h3>${stack([
        part('Платять', stage('stage1')),
        part('Прострочили, ще можуть повернутись', stage('stage2')),
        part('Не платять', stage('stage3')),
      ])}<p class="hint">Минулого тижня видали ${esc(uah(lastIssued))}.</p>
      <div class="action">${commandButton(sim, `Продати неплатників за ${uah(scale(retailNpl(sim), nplPrice(sim)))}`, 'lending.sell-npl', {}, { explain: true })}</div>${links(link('Кредити на житло й авто', 'sheet', 'secured'))}`,
    };
  },
  secured({ sim }) {
    return {
      title: 'Житло й авто', icon: 'home', area: 'retail',
      lead: 'Кредити під заставу: втрат мало, капіталу треба небагато. Але ставка в договорі застигає на роки, а вклади дорожчають за пів року.',
      body: `${securedBody(sim)}${links(link('Кредити готівкою', 'sheet', 'retail'), link('Вклади в гривні', 'sheet', 'term'))}`,
    };
  },
  corporate({ sim }) {
    const rows = [...corporateState(sim).loans]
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
    return {
      title: 'Кредити бізнесу', icon: 'business', area: 'corporate',
      lead: 'Компанії самі приходять по кредит: заявка з’являється на головному екрані, і рішення — за вами.',
      body: rows.length > 0
        ? `<h3>Портфель: ${esc(uah(corporatePortfolio(sim)))}</h3>${table(['Позичальник', 'Борг', 'Ставка', 'Рейтинг', 'Застава', 'Лишилось', 'Стан'], rows, 'cards')}`
        : `<p class="calm">${icon('business')}<span>Поки жодного позичальника. Більше заявок принесуть повноформатні відділення.</span></p>${links(link('Відділення', 'tab', 'map'))}`,
    };
  },
  nbu({ sim }) {
    return {
      title: 'Сертифікати НБУ', icon: 'bank', area: 'treasury',
      lead: 'Вільні гроші банк щовечора віддає НБУ під відсоток, а вранці забирає. Без ризику й завжди під рукою.',
      body: `${choiceHtml(sim, 'bonds')}${facts([['Сертифікати дають', percent(sim.macro.certificateRate)], ['ОВДП дають', percent(sim.macro.bondYield)]])}`,
    };
  },
  bonds({ sim }) {
    const loss = sum(treasuryState(sim).bonds.map((b) => scale(b.nominal, bondDiscount(sim, b))));
    return {
      title: 'ОВДП', icon: 'bond', area: 'treasury',
      lead: 'Позика державі на рік. Дохід вищий, ніж у сертифікатів, але терміново продати можна лише зі знижкою.',
      body: `${choiceHtml(sim, 'bonds')}${facts([
        ['ОВДП дають', percent(sim.macro.bondYield)],
        ['Сертифікати НБУ дають', percent(sim.macro.certificateRate)],
        ['Втратимо, якщо продати все сьогодні', uah(loss)],
      ])}`,
    };
  },
  foreign({ sim }) {
    const position = usdPosition(sim);
    const perHryvnia = Math.abs(toMln(position));
    const locked = sim.state.isDeputised('treasury') || !sim.state.isAlive;
    const trade = roundTrade(closingTrade(sim));
    const even = perHryvnia < 0.05;
    const text = uah({ minor: Math.round(Math.abs(trade) * 1e8), currency: 'USD' });
    return {
      title: 'Долари', icon: 'dollar', area: 'treasury',
      lead: even
        ? 'Доларів рівно стільки, скільки винні вкладникам. Курс може стрибати — банк цього не помітить.'
        : position.minor < 0
          ? `Доларів менше, ніж винні. Кожна гривня росту курсу забирає ${mlnUah(perHryvnia)}.`
          : `Доларів більше, ніж винні. Кожна гривня росту курсу приносить ${mlnUah(perHryvnia)}, кожна гривня падіння — забирає.`,
      body: `${even || Math.abs(trade) < 0.01 ? '' : `<div class="action">${commandButton(sim, `${trade > 0 ? 'Купити' : 'Продати'} ${text} і вирівняти`, 'treasury.fx', { usd: trade }, { className: 'button--main', explain: !locked })}</div>`}
      ${facts([
        ['Курс НБУ', `${decimal(sim.macro.fx.USD, 2)} ₴`],
        ['Різниця', uah(position)],
        ['Різниця до капіталу', `${percent(sim.ratios().fxPositionRatio)}, межа 10%`],
        ['Можна купити цього тижня', uah(usdPurchaseLimit(sim))],
      ])}
      ${more('Купити або продати іншу суму', 'fx', `<form class="inline" data-form="fx"><label for="fx-usd">Сума, млн $</label><input id="fx-usd" name="usd" type="number" min="0.01" step="0.01" value="${Math.abs(trade) >= 0.01 ? Math.abs(trade) : 1}" inputmode="decimal" required${locked ? ' disabled' : ''} />
        <button class="button" type="submit" value="buy"${locked ? ' disabled' : ''}>Купити</button><button class="button" type="submit" value="sell"${locked ? ' disabled' : ''}>Продати</button></form>`)}`,
    };
  },
  cash({ sim }) {
    const { journal } = sim;
    return {
      title: 'Каси й резерви', icon: 'cash', area: 'treasury',
      lead: 'Гроші для щоденних платежів і банкоматів. Доходу не приносять, але без них банк зупиниться.',
      body: `${choiceHtml(sim, 'buffer')}${stack([
        part('Рахунок у НБУ', journal.balance(ACC.nostroNbu)),
        part('Готівка в касах', journal.balance(ACC.cashVault)),
        part('Обов’язкові резерви', journal.balance(ACC.mandatoryReserves)),
      ])}${links(link('Борги і запасні виходи', 'sheet', 'debts'))}`,
    };
  },
  premises({ sim }) {
    const i = sim.incomeOver(4);
    return {
      title: 'Офіси, ІТ та інше', icon: 'office',
      lead: 'Відділення, техніка, застосунок. Самі відсотків не дають, зате приводять клієнтів.',
      body: `${facts([
        ['Відділень', String(branchCount(sim))],
        ['Люди за місяць', uah(i.staffCost)],
        ['Оренда за місяць', uah(i.occupancyCost)],
        ['ІТ за місяць', uah(i.itCost)],
      ])}${links(link('Відкрити карту', 'tab', 'map'))}`,
    };
  },
  profit(session) {
    return {
      title: 'Прибуток', icon: 'pie',
      lead: 'Банк заробляє на різниці: взяв дешевше — видав дорожче. З різниці платить людям, офісам і покриває погані кредити.',
      body: `${profitDrivers(session.sim)}${equityChart(session)}${volumesChart(session)}${links(link('Повна звітність', 'tab', 'reports'))}`,
    };
  },
  team({ sim }) {
    return {
      title: 'Хто чим керує', icon: 'people',
      lead: 'Заступник сам крутить важелі свого напряму й закриває його справи. Забрати напрям назад можна будь-коли.',
      body: `<ul class="team">${(Object.keys(AREA_TITLES) as Area[])
        .map((area) => {
          const locked = !sim.state.granted.has(area);
          const on = sim.state.delegated.has(area);
          return `<li>${portrait(head(area), on || locked ? 'good' : 'plain')}<div><b>${esc(AREA_TITLES[area])}</b><small>${esc(TEAM_NOTE[area])}</small></div>${
            locked
              ? '<span class="hint">веде інший керівник</span>'
              : `<button type="button" class="switch" id="team-${area}" role="switch" aria-checked="${on}" data-command="area.delegate" data-params="${esc(JSON.stringify({ area, on: !on }))}"><i></i>${on ? 'заступник' : 'ви'}</button>`
          }</li>`;
        })
        .join('')}</ul>`,
    };
  },
};

const TEAM_NOTE: Readonly<Record<Area, string>> = {
  retail: 'ставки за вкладами й кредитами, відбір позичальників',
  corporate: 'кредити й рахунки компаній',
  treasury: 'вільні гроші, ОВДП, долари',
  network: 'відділення, зарплати, реклама, проєкти',
  risk: 'резерви, фінмоніторинг, перевірки НБУ',
  board: 'капітал і стосунки з акціонерами',
};

// --- Показники здоров'я ---------------------------------------------------------------

const VITAL_CHART: Readonly<Record<VitalId, { readonly title: string; readonly value: (s: Sample) => number; readonly format: (v: number) => string }>> = {
  h2: { title: 'Н2 за тижнями', value: (s) => Math.min(2, s.h2), format: (v) => percent(v, 0) },
  lcr: { title: 'LCR за тижнями', value: (s) => Math.min(10, s.lcr), format: (v) => percent(v, 0) },
  confidence: { title: 'Довіра ради', value: (s) => s.confidence, format: (v) => String(Math.round(v)) },
  mood: { title: 'Репутація', value: (s) => s.reputation, format: (v) => percent(v, 0) },
  attention: { title: 'Увага НБУ', value: (s) => s.attention, format: (v) => String(Math.round(v)) },
  weather: { title: 'Курс долара, ₴', value: (s) => s.usd, format: (v) => decimal(v, 1) },
};

function vitalLead(sim: Simulation, id: VitalId): string {
  const { forbearance } = sim.macro;
  switch (id) {
    case 'h2': {
      const { weeksUndercapitalised } = regulatorState(sim);
      return `Скільки власних грошей стоїть за кожною гривнею ризику. НБУ вимагає від 10%${forbearance ? ', але під час воєнного стану поки не карає' : ''}.${
        weeksUndercapitalised > 0 ? ` Капіталу бракує вже ${weeksUndercapitalised} тиж., на ${RECAPITALISATION_WEEKS + 1}-й НБУ відкличе ліцензію.` : ''
      }`;
    }
    case 'lcr':
      return 'Чи вистачить грошей, якщо багато вкладників прийде одночасно. НБУ вимагає від 100%.';
    case 'confidence':
      return 'Чи вірить вам наглядова рада. Росте, коли виконуєте квартальний план. На нулі вас звільнять.';
    case 'mood':
      return 'Довіра людей росте місяцями, а паніка — за тижні. Від неї залежить, несуть вам гроші чи забирають.';
    case 'attention':
      return 'Регулятор накопичує підозри. На сотні приходить перевірка і знаходить усе одразу.';
    case 'weather':
      return 'У грозу люди гірше платять за кредитами, тримають гроші вдома, а долар дорожчає. Погоду змінити не можна — до неї можна підготуватись.';
  }
}

function vitalActions({ sim }: Session, id: VitalId): string {
  const { macro } = sim;
  switch (id) {
    case 'h2':
      return `${links(link('Відбирати позичальників суворіше', 'sheet', 'retail'), link('Попросити капітал', 'sheet', 'capital'))}`;
    case 'lcr':
      return `${links(link('Ставка за вкладами', 'sheet', 'term'), link('Менше ОВДП', 'sheet', 'bonds'), link('Борги і запасні виходи', 'sheet', 'debts'))}`;
    case 'confidence':
      return `${links(link('План ради', 'tab', 'board'))}`;
    case 'mood': {
      const { panic } = depositsState(sim);
      return `${facts([['Репутація', percent(sim.state.reputation, 0)], ['Паніка', panic < 0.02 ? 'немає' : percent(panic, 0)], ['Про банк знають', percent(sim.state.brandAwareness, 0)]])}${links(link('Ставка за вкладами', 'sheet', 'term'), link('Реклама', 'tab', 'map'))}`;
    }
    case 'attention':
      return `${choiceHtml(sim, 'prudence')}${links(link('Фінмоніторинг і нормативи', 'tab', 'board'))}`;
    case 'weather':
      return `${facts([
        ['Облікова ставка НБУ', percent(macro.keyRate)],
        ['Інфляція за рік', percent(macro.inflation)],
        ['Світла немає', macro.blackout > 0 ? `${percent(macro.blackout, 0)} часу` : 'відключень немає'],
      ])}${links(link('Долари', 'sheet', 'foreign'), link('Кредити людям', 'sheet', 'retail'))}`;
  }
}

function vitalSheet(session: Session, id: VitalId): Sheet {
  const { sim, history } = session;
  const v = vitals(sim).find((x) => x.id === id);
  if (!v) throw new Error(`Невідомий показник ${id}`);
  const definition = VITAL_CHART[id];
  const picture =
    history.length < 4
      ? ''
      : chart(`vital-${id}`, { title: definition.title, series: [{ name: definition.title, values: history.map(definition.value) }], fromZero: id === 'attention' || id === 'confidence', format: definition.format, label: (i) => sim.calendar.formatShort(history[i]?.week ?? 0) });
  return {
    title: v.title, icon: v.icon, ...(id === 'attention' ? { area: 'risk' as const } : {}),
    lead: vitalLead(sim, id),
    body: `<div class="reading">${dial(v.level, v.tone, v.limit)}<b>${esc(v.text)}</b>${badge(v.tone, v.word)}</div>${id === 'confidence' ? boardTable(boardState(sim).confidence) : ''}${vitalActions(session, id)}${picture}`,
  };
}

function rivalSheet(session: Session, id: RivalId): Sheet {
  const rival = rivalsState(session.sim).rivals.find((r) => r.id === id);
  if (!rival) throw new Error(`Невідомий банк ${id}`);
  const { title, note } = rivalInfo(id);
  return { title, icon: 'flag', lead: note, body: rivalBody(session, rival) };
}

export function sheetHtml(session: Session, id: SheetId, fresh: boolean): string {
  const sheet = id.startsWith('vital-') ? vitalSheet(session, id.slice(6) as VitalId) : id.startsWith('rival-') ? rivalSheet(session, id.slice(6) as RivalId) : SHEETS[id as keyof typeof SHEETS](session);
  return `<div class="veil${fresh ? ' veil--fresh' : ''}" data-do="close"></div>
    <aside class="sheet${fresh ? ' sheet--fresh' : ''}" id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <header class="sheet__head">${icon(sheet.icon)}<h2 id="sheet-title" tabindex="-1">${esc(sheet.title)}</h2><button type="button" class="button button--quiet sheet__close" id="sheet-close" data-do="close" aria-label="Закрити">${icon('close')}</button></header>
      <div class="sheet__body"><p class="sheet__lead">${esc(sheet.lead)}</p>${sheet.area ? areaBar(session.sim, sheet.area) : ''}${sheet.body}</div>
    </aside>`;
}
