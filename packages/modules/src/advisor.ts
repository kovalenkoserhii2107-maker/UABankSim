/**
 * Порадник: що зараз найважливіше, чому і що з цим зробити одним натиском.
 *
 * Кожна порада несе готову команду, яку банк точно прийме, — інакше її не
 * показують. Правила ті самі, за якими працюють заступники (`judgement.ts`),
 * тому гравець, який лише погоджується з порадником, банк не втратить. Але й
 * найкращого результату не отримає: порадник обережний і не бачить майбутнього.
 */

import {
  WEEKS_IN_YEAR,
  describeMoney,
  describePercent,
  toMln,
  type Area,
  type Command,
  type CommandParams,
  type Simulation,
} from '@uabanksim/core';
import { accountingState } from './accounting.ts';
import { USUAL_RENT, acquiringState, launchAcquiringCost, shopOffer } from './acquiring.ts';
import { injectionLimit } from './board.ts';
import { depositsState, marketDepositRate } from './deposits.ts';
import {
  closingTrade,
  fittingBondShare,
  fittingCutoff,
  canGrowAcquiring,
  fittingDown,
  isHealthy,
  nextProject,
  nextSecured,
  nextSite,
  readyForAcquiring,
  roundTrade,
  shouldPauseSecured,
} from './judgement.ts';
import { lendingState, retailNpl } from './lending.ts';
import { REGIONS, awarenessGain, branchType, networkState } from './network.ts';
import { definitionOf, hasProject, projectCost } from './projects.ts';
import { regulatorState } from './regulator.ts';
import { campaignPlan, isShaky, livingRivals, rivalInfo } from './rivals.ts';
import { SECURED, SECURED_PRODUCTS, housingProgram, launchCost, programRate, securedState } from './secured.ts';
import { usdPosition } from './treasury.ts';
import { saleRefusal, takeoverPlan, takeoverRefusal, takeoverState, worthBuying } from './takeover.ts';

export type AdviceTone = 'bad' | 'warn' | 'good';

export interface Advice {
  readonly id: string;
  readonly area: Area;
  /** Біда, увага чи нагода. */
  readonly tone: AdviceTone;
  readonly title: string;
  readonly reason: string;
  /** Напис на кнопці. */
  readonly label: string;
  readonly command: Command;
}

const URGENCY: Readonly<Record<AdviceTone, number>> = { bad: 0, warn: 1, good: 2 };

export function advise(sim: Simulation): readonly Advice[] {
  if (!sim.state.isAlive) return [];
  const list: Advice[] = [];
  const offer = (
    id: string, area: Area, tone: AdviceTone, title: string, reason: string, label: string, type: string, params: CommandParams,
  ): void => {
    const command = { type, params };
    if (!sim.state.isDeputised(area) && sim.whyNot(command) === null) list.push({ id, area, tone, title, reason, label, command });
  };

  const ratios = sim.ratios();
  const { macro } = sim;
  const deposits = depositsState(sim);
  const { cutoff } = lendingState(sim);
  const target = fittingCutoff(sim);

  // --- Виживання ---
  const offered = deposits.rates.UAH / Math.max(0.002, marketDepositRate(sim, 'UAH'));
  if (ratios.lcr < 1.3 && offered < 1.17) {
    offer('liquidity', 'retail', ratios.lcr < 1.05 ? 'bad' : 'warn', 'Гроші закінчуються',
      `Ліквідність ${describePercent(ratios.lcr, 0)}, мінімум 100%. Щедріша ставка приведе вкладників.`,
      'Підняти ставку за вкладами', 'deposits.follow', { currency: 'UAH', ratio: 1.2 });
  } else if (offered < 0.84 && ratios.lcr < 2.5) {
    offer('rate-low', 'retail', offered < 0.75 ? 'bad' : 'warn', 'Вкладники йдуть до конкурентів',
      `Ви платите ${describePercent(deposits.rates.UAH)}, ринок — ${describePercent(macro.depositRate)}.`,
      'Тримати ставку на рівні ринку', 'deposits.follow', { currency: 'UAH', ratio: 1 });
  } else if (offered > 0.95 && ratios.lcr > 2.5 && deposits.panic < 0.05) {
    offer('rate-high', 'retail', 'good', 'За вклади можна не переплачувати',
      `Грошей удосталь: ліквідність ${ratios.lcr > 9.99 ? 'понад 1000%' : describePercent(ratios.lcr, 0)}. Трохи нижча ставка заощадить на відсотках.`,
      'Ставка трохи нижча за ринок', 'deposits.follow', { currency: 'UAH', ratio: 0.88 });
  }

  const offeredUsd = deposits.rates.USD / Math.max(0.002, marketDepositRate(sim, 'USD'));
  if (offeredUsd > 1.2 && deposits.panic < 0.1) {
    offer('usd-high', 'retail', offeredUsd > 1.6 ? 'warn' : 'good', 'Долари обходяться задорого',
      `Ви платите ${describePercent(deposits.rates.USD)}, ринок — ${describePercent(macro.depositRateUsd)}, а розмістити їх майже ніде.`,
      'Тримати доларову ставку на рівні ринку', 'deposits.follow', { currency: 'USD', ratio: 1 });
  }

  if (ratios.h2 < 0.125) {
    const { limit, refusal } = injectionLimit(sim);
    if (refusal === null) {
      offer('capital', 'board', ratios.h2 < 0.1 ? 'bad' : 'warn', ratios.h2 < 0.1 ? 'Капіталу бракує' : 'Капітал майже на межі',
        `Н2 — ${describePercent(ratios.h2)}, НБУ вимагає 10%. Рада дасть гроші, але довіри поменшає.`,
        `Попросити ${describeMoney(limit)}`, 'board.capital', { mln: Math.floor(toMln(limit)) });
    }
  }

  const trade = roundTrade(closingTrade(sim));
  if (Math.abs(ratios.fxPositionRatio) > 0.03 && Math.abs(trade) >= 0.01) {
    const short = usdPosition(sim).minor < 0;
    offer('fx', 'treasury', Math.abs(ratios.fxPositionRatio) > 0.1 ? 'bad' : 'warn', short ? 'Бракує доларів' : 'Зайві долари',
      short ? 'Банк винен доларів більше, ніж має. Подорожчає долар — буде збиток.' : 'Доларів більше, ніж винні. Подешевшає долар — буде збиток.',
      `${short ? 'Купити' : 'Продати'} ${describeMoney({ minor: Math.round(Math.abs(trade) * 1e8), currency: 'USD' })}`, 'treasury.fx', { usd: trade });
  }

  if (macro.blackout > 0 && !hasProject(sim, 'generators')) {
    offer('generators', 'network', 'bad', 'Відділення без світла',
      `Світла немає ${describePercent(macro.blackout, 0)} часу. З генераторами до вас прийдуть і клієнти сусідів.`,
      `Генератори за ${describeMoney(projectCost(sim, definitionOf('generators')))}`, 'project.start', { id: 'generators' });
  }

  if (accountingState(sim).prudence < 0.95) {
    offer('prudence', 'risk', 'warn', 'Резервів менше, ніж треба', 'НБУ помічає це щотижня, а перевірка знайде всю різницю одразу.',
      'Формувати чесно', 'risk.prudence', { value: 1 });
  }
  if (regulatorState(sim).stance === 'grey' && sim.state.regulatorAttention > 40) {
    offer('stance', 'risk', 'warn', 'НБУ придивляється до платежів', `Увага ${Math.round(sim.state.regulatorAttention)} зі 100. На сотні прийде перевірка.`,
      'Перевіряти за правилами', 'compliance.stance', { value: 'balanced' });
  }

  // --- Кредити й вільні гроші ---
  if (target - cutoff > 0.06) {
    offer('cutoff-up', 'retail', target - cutoff > 0.2 ? 'bad' : 'warn', 'Кредити стали надто ризиковими',
      macro.stress > 0.4 ? 'У кризу перестають платити навіть надійні. Краще видати менше.' : 'Боргів, які не повертають, забагато для вашого капіталу.',
      'Відбирати суворіше', 'lending.cutoff', { value: Math.round(target * 100) / 100 });
  } else if (cutoff - target > 0.06) {
    offer('cutoff-down', 'retail', 'good', 'Можна видавати більше кредитів', `Н2 — ${ratios.h2 > 2 ? 'з великим запасом' : describePercent(ratios.h2)}: капітал простоює.`,
      'Відбирати м’якше', 'lending.cutoff', { value: Math.round(target * 100) / 100 });
  }
  if (ratios.nplRatio > 0.2 && ratios.h2 > 0.12 && macro.stress < 0.5) {
    offer('npl', 'risk', 'warn', 'Мертві борги псують баланс', `Не платять ${describeMoney(retailNpl(sim))} з роздрібних кредитів. Колектори заберуть їх за частку ціни.`,
      'Продати борги', 'lending.sell-npl', {});
  }
  const { offers, program } = securedState(sim);
  const live = SECURED_PRODUCTS.filter((p) => offers[p].open);
  if (shouldPauseSecured(sim)) {
    const [first] = live;
    if (first) {
      offer('secured-pause', 'retail', 'warn', `${SECURED[first].title}: краще зачекати`,
        macro.stress > 0.75 ? 'У грозу застава дешевшає, а люди втрачають роботу. Старі кредити працюють далі.' : 'Довгий кредит забирає капітал і гроші на роки, а їх зараз обмаль.',
        'Призупинити видачу', 'secured.open', { product: first, on: false });
    }
  } else {
    const shy = live.find((p) => fittingDown(sim, p) - offers[p].down > 0.07);
    if (shy) {
      offer('secured-down', 'retail', 'warn', `${SECURED[shy].title}: замалий внесок`, 'Хто вклав мало свого, той легко кидає кредит, а застава його не покриває.',
        `Просити внесок ${describePercent(fittingDown(sim, shy), 0)}`, 'secured.down', { product: shy, value: fittingDown(sim, shy) });
    }
    const idle = SECURED_PRODUCTS.find((p) => offers[p].launched && !offers[p].open);
    if (idle && isHealthy(sim)) {
      offer('secured-resume', 'retail', 'good', `${SECURED[idle].title}: час повертатись`, 'Гроза минула, капіталу й готових грошей вистачає.', 'Видавати знову', 'secured.open', { product: idle, on: true });
    }
    const next = sim.ticks >= 4 ? nextSecured(sim) : undefined;
    if (next) {
      offer('secured-start', 'retail', 'good', next === 'car' ? 'Можна давати гроші на авто' : 'Можна давати гроші на житло',
        next === 'car' ? 'Машина в заставі: не повернуть борг — продамо її. Капіталу треба менше, ніж на кредит готівкою.' : 'Найнадійніші позичальники й найменше капіталу. Але ставка застигає на роки, а вклади дорожчають.',
        `Почати за ${describeMoney(launchCost(sim, next))}`, 'secured.open', { product: next, on: true });
    }
    const state = housingProgram(sim);
    if (state && !program && offers.home.open && !sim.openCases.some((c) => c.kind === 'housing-program')) {
      offer('program', 'retail', 'good', `«${state.title}» шукає банки`, `Банк отримує ${describePercent(programRate(sim))}, і доплата росте разом зі ставками за вкладами.`,
        'Приєднатись до програми', 'secured.program', { on: true });
    }
  }
  const acquiring = acquiringState(sim);
  if (sim.ticks >= 4 && readyForAcquiring(sim)) {
    const { shops, monthly } = shopOffer(sim, 0, USUAL_RENT);
    offer('acquiring-start', 'corporate', 'good', 'Термінали в магазинах', `Близько ${shops.toLocaleString('uk-UA')} крамниць готові приймати картки через вас. Кожна лишатиме ${Math.round(monthly)} ₴ за місяць, а виручку триматиме на вашому рахунку.`,
      `Почати за ${describeMoney(launchAcquiringCost(sim))}`, 'acquiring.launch', {});
  } else if (acquiring.growing && !canGrowAcquiring(sim)) {
    const { payback } = shopOffer(sim, acquiring.markup, acquiring.rent);
    if (payback === null || payback >= 36) {
      offer('acquiring-loss', 'corporate', 'warn', 'Термінали не окупаються', 'За такою ціною кожна покупка коштує вам майже стільки, скільки платить магазин.', 'Повернути звичайну оренду', 'acquiring.rent', { value: USUAL_RENT });
    } else offer('acquiring-pause', 'corporate', 'warn', 'Нові термінали зачекають', 'Гроші й капітал зараз потрібніші в іншому місці. Ті, що вже стоять, працюють далі.', 'Не купувати нових', 'acquiring.grow', { on: false });
  } else if (acquiring.launched && !acquiring.growing && isHealthy(sim) && canGrowAcquiring(sim)) {
    offer('acquiring-resume', 'corporate', 'good', 'Магазини чекають на термінали', 'Скрута минула, можна ставити нові.', 'Ставити далі', 'acquiring.grow', { on: true });
  }
  const share = fittingBondShare(sim);
  const { bondShare } = sim.state.slice<{ readonly bondShare: number }>('treasury');
  if (share - bondShare > 0.15) {
    offer('bonds-up', 'treasury', 'good', 'Вільні гроші можуть заробляти більше', `ОВДП дають ${describePercent(macro.bondYield)}, сертифікати НБУ — ${describePercent(macro.certificateRate)}.`,
      `Тримати в ОВДП ${describePercent(share, 0)}`, 'treasury.bonds', { share });
  } else if (bondShare - share > 0.15) {
    offer('bonds-down', 'treasury', 'warn', 'Забагато грошей заморожено', 'ОВДП терміново продають лише зі знижкою, а гроші можуть знадобитися.',
      `Тримати в ОВДП ${describePercent(share, 0)}`, 'treasury.bonds', { share });
  }

  // --- Розвиток ---
  if (isHealthy(sim) && sim.ticks >= 4) {
    const project = nextProject(sim);
    if (project) {
      offer('project', 'network', 'good', project.title, project.effect, `Почати за ${describeMoney(projectCost(sim, project))}`, 'project.start', { id: project.id });
    }
    const site = nextSite(sim);
    if (site && sim.calendar.isMonthStart(sim.ticks) && networkState(sim).building.length === 0 && sim.incomeOver(WEEKS_IN_YEAR / 2).netProfit.minor > 0) {
      const region = REGIONS.find((r) => r.id === site.region)?.title ?? '';
      offer('branch', 'network', 'good', `${region}: вас там мало`, 'Банк заробляє, а в цій області людям до вас далеко.',
        `Відкрити ${branchType(site.type)?.title.toLowerCase() ?? ''}`, 'network.open', site);
    }
    const prey = livingRivals(sim).find((r) => saleRefusal(sim, r) === null && worthBuying(sim, r));
    if (prey && !takeoverState(sim).pending) {
      const { title } = rivalInfo(prey.id);
      const plan = takeoverPlan(sim, prey);
      if (!plan.audited) {
        offer('audit', 'board', 'good', `${title} можна купити`, 'Банк хитається, і власник готовий продати. Спершу перевірте, скільки кредитів там уже мертві.',
          `Перевірити за ${describeMoney(plan.auditCost)}`, 'rivals.audit', { id: prey.id });
      } else if (takeoverRefusal(sim, prey) === null && !sim.openCases.some((c) => c.kind === 'takeover')) {
        offer('takeover', 'board', 'good', `${title} чекає на рішення`, `Прийде ${plan.clients.toLocaleString('uk-UA')} клієнтів, а капіталу піде ${describeMoney(plan.worst.burden)}.`,
          `Купити за ${describeMoney(plan.price)}`, 'rivals.buy', { id: prey.id });
      }
    }
    const weak = livingRivals(sim).find((r) => isShaky(r) && r.trust < sim.state.reputation);
    if (weak && weak !== prey) {
      const { people, cost } = campaignPlan(sim, weak);
      offer('campaign', 'network', 'good', `${rivalInfo(weak.id).title} хитається`, `Його клієнти шукають, куди піти. До вас готові перейти близько ${people.toLocaleString('uk-UA')}.`,
        `Покликати за ${describeMoney(cost)}`, 'rivals.campaign', { id: weak.id });
    }
    const { marketing } = networkState(sim);
    const wanted = Math.round(Math.max(1, toMln(sim.equity()) * 0.005) * 10) / 10;
    if (toMln(marketing) < wanted * 0.8) {
      offer('marketing', 'network', 'good', awarenessGain(sim, marketing) < 0.032 * sim.state.brandAwareness ? 'Про банк забувають' : 'Про банк мало хто знає',
        `Вас знають ${describePercent(sim.state.brandAwareness, 0)} людей. Відділення без реклами стоять напівпорожні.`,
        `Реклама на ${describeMoney({ minor: Math.round(wanted * 1e8), currency: 'UAH' })} на місяць`, 'network.marketing', { mln: wanted });
    }
  }

  return list.sort((a, b) => URGENCY[a.tone] - URGENCY[b.tone]);
}
