/**
 * Кризи й випадковості.
 *
 * Історичні події прив'язані до календаря, решта — випадкові, але ймовірність
 * їх залежить від стану банку: інформаційна атака чіпляється до слабкого.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  describeMoney,
  mln,
  toMln,
  type CaseSpec,
  type Money,
  type SimContext,
  type SimModule,
} from '@uabanksim/core';
import { branchCount, networkState } from './network.ts';
import { hasProject } from './projects.ts';
import { boldest } from './rivals.ts';
import {
  BankEvents,
  atPrices,
  clamp,
  payCost,
  type BranchesLostEvent,
  type ClientsGainedEvent,
  type DirectedLoanEvent,
  type PanicShockEvent,
} from './shared.ts';
import { depositsState } from './deposits.ts';

export interface ShocksConfig {
  /** Новини тижня за історичним рядом. */
  readonly headlines: (week: number, ctx: SimContext) => readonly string[];
}

export interface ShocksState {
  /** Коли востаннє траплялась випадкова подія. */
  lastEvent: number;
  warHandled: boolean;
}

const MIN_GAP = 5;

type Incident = {
  readonly id: string;
  /** Відносна вага: 0 — зараз неможливо. */
  readonly weight: (ctx: SimContext) => number;
  readonly open: (ctx: SimContext) => void;
};

const reputation = (ctx: SimContext, delta: number): void => ctx.state.adjustReputation(delta);
const panic = (ctx: SimContext, delta: number): void => ctx.emit<PanicShockEvent>({ type: BankEvents.panicShock, delta });

/** Ціна рішення росте разом із банком: малому PR коштує менше, ніж великому. */
function sized(ctx: SimContext, base: number, share: number): Money {
  return atPrices(ctx, mln(Math.round((base + toMln(ctx.equity()) * share) * 10) / 10));
}

function ask(ctx: SimContext, spec: Omit<CaseSpec, 'deadline'> & { readonly deadline?: number }, resolve: (option: string) => void): void {
  ctx.openCase({ deadline: 1, ...spec }, resolve);
}

const INCIDENTS: readonly Incident[] = [
  {
    id: 'smear',
    weight: (ctx) => 1.2 - ctx.state.reputation + ctx.macro.stress,
    open(ctx) {
      const cost = sized(ctx, 0.8, 0.003);
      ask(ctx, {
        kind: 'smear', area: 'risk', from: 'Пресслужба', urgent: true,
        title: 'Телеграм-канали пишуть, що банк ось-ось закриють',
        body: 'Допис зібрав сотні тисяч переглядів. Біля відділень уже стоять люди. Чим довша тиша, тим довша черга.',
        options: [
          { id: 'open', label: 'Вийти до людей', hint: `Ефір із вами, розкрита звітність, цілодобові каси. ${describeMoney(cost)}.` },
          { id: 'deny', label: 'Сухе спростування', hint: 'Безкоштовно. Заспокоїть небагатьох.' },
          { id: 'silence', label: 'Не коментувати', hint: 'Іноді минає само. Іноді ні.' },
        ],
        fallback: 'silence',
        advice: { option: 'open', text: 'Паніка дорожча за будь-який ефір.' },
      }, (option) => {
        if (option === 'open') {
          payCost(ctx, 'Антикризова комунікація', ACC.marketingCost, cost);
          panic(ctx, 0.08);
          return reputation(ctx, 0.02);
        }
        panic(ctx, option === 'deny' ? 0.3 : ctx.rng.chance(0.35) ? 0.1 : 0.55);
        reputation(ctx, option === 'deny' ? -0.025 : -0.05);
      });
    },
  },
  {
    id: 'cyber',
    weight: () => 0.7,
    open(ctx) {
      const cost = sized(ctx, 1, 0.004);
      ask(ctx, {
        kind: 'cyber', area: 'network', from: 'Служба інформаційної безпеки', urgent: true,
        title: 'Хакери поклали картковий шлюз',
        body: 'Оплати не проходять другу годину. Наша команда обіцяє впоратись до ранку, зовнішня — за годину, але дорого.',
        options: [
          { id: 'hire', label: 'Викликати зовнішню команду', hint: `${describeMoney(cost)}, і клієнти майже нічого не помітять.` },
          { id: 'own', label: 'Довіритись своїм', hint: 'Шанси залежать від якості персоналу.' },
        ],
        fallback: 'own',
        advice: networkState(ctx).staffQuality > 0.65
          ? { option: 'own', text: 'Наші хлопці сильні, впораються.' }
          : { option: 'hire', text: 'Чесно: ми до такого не готові.' },
      }, (option) => {
        if (option === 'hire') return payCost(ctx, 'Реагування на кібератаку', ACC.itCost, cost);
        if (ctx.rng.chance(networkState(ctx).staffQuality)) {
          ctx.log('ІТ-команда відновила картковий шлюз до ранку', 'success');
          return reputation(ctx, 0.01);
        }
        ctx.log('Картки не працювали дві доби', 'critical');
        reputation(ctx, -0.07);
      });
    },
  },
  {
    id: 'fraud',
    weight: (ctx) => clamp(depositsState(ctx).clients / 40_000, 0.2, 1),
    open(ctx) {
      const cost = sized(ctx, 0.4, 0.003);
      ask(ctx, {
        kind: 'fraud', area: 'retail', from: 'Контакт-центр',
        title: 'Шахраї виманили гроші у пенсіонерів',
        body: 'Люди самі назвали коди з SMS, тож юридично банк не винен. Але історія вже в місцевих новинах.',
        options: [
          { id: 'pay', label: 'Повернути гроші', hint: `${describeMoney(cost)} і добре ім’я.` },
          { id: 'refuse', label: 'Відмовити за договором', hint: 'Безкоштовно. Скарги підуть до НБУ.' },
        ],
        fallback: 'refuse',
        advice: { option: 'pay', text: 'Це найдешевша реклама, яку ми можемо купити.' },
      }, (option) => {
        if (option === 'pay') {
          payCost(ctx, 'Відшкодування постраждалим від шахраїв', ACC.otherLoss, cost);
          return reputation(ctx, 0.025);
        }
        reputation(ctx, -0.03);
        ctx.state.adjustRegulatorAttention(7);
      });
    },
  },
  {
    id: 'sponsorship',
    weight: (ctx) => (ctx.macro.stress < 0.6 ? 0.8 : 0),
    open(ctx) {
      const cost = sized(ctx, 1.5, 0.006);
      ask(ctx, {
        kind: 'sponsorship', area: 'network', from: 'Департамент маркетингу', deadline: 2,
        title: 'Національна збірна шукає банк-партнер',
        body: 'Логотип на формі й у кожному ефірі сезону. Конкурент дасть відповідь у п’ятницю.',
        options: [
          { id: 'sign', label: 'Підписати', hint: `${describeMoney(cost)}. Впізнаваність помітно зросте.` },
          { id: 'pass', label: 'Відмовитись', hint: 'Гроші лишаються в банку.' },
        ],
        fallback: 'pass',
        advice: ctx.incomeOver(24).netProfit.minor > cost.minor * 2
          ? { option: 'sign', text: 'Можемо собі дозволити.' }
          : { option: 'pass', text: 'Спершу заробімо.' },
      }, (option) => {
        if (option !== 'sign') return;
        payCost(ctx, 'Спонсорство національної збірної', ACC.marketingCost, cost);
        ctx.state.adjustBrandAwareness(0.09 * (1 - ctx.state.brandAwareness));
        reputation(ctx, 0.01);
      });
    },
  },
  {
    id: 'poaching',
    weight: (ctx) => (networkState(ctx).payLevel < 1.05 ? 0.9 : 0.3),
    open(ctx) {
      const cost = sized(ctx, 0.5, 0.002);
      const rival = boldest(ctx);
      ask(ctx, {
        kind: 'poaching', ...(rival ? { actor: rival.id } : {}), area: 'network', from: 'HR-департамент', deadline: 2,
        title: `${rival?.title ?? 'Конкурент'} переманює команду ризиків`,
        body: 'Шістьом людям, які тримають скоринг, запропонували на третину більше. Нових готувати пів року.',
        options: [
          { id: 'keep', label: 'Перебити пропозицію', hint: `Бонуси ${describeMoney(cost)}.` },
          { id: 'release', label: 'Відпустити', hint: 'Якість персоналу впаде, прострочка зросте.' },
        ],
        fallback: 'release',
        advice: { option: 'keep', text: 'Дешевше, ніж пів року видавати наосліп.' },
      }, (option) => {
        if (option === 'keep') return payCost(ctx, 'Утримання ключової команди', ACC.staffCost, cost);
        const network = networkState(ctx);
        network.staffQuality = Math.max(0.05, network.staffQuality - 0.15);
      });
    },
  },
  {
    id: 'rival-collapse',
    weight: (ctx) => (ctx.macro.stress > 0.6 && ctx.state.reputation > 0.3 ? 0.9 : 0),
    open(ctx) {
      const people = Math.round((1500 + branchCount(ctx) * 260) * ctx.rng.uniform(0.7, 1.4));
      const cost = sized(ctx, 0.6, 0.002);
      ask(ctx, {
        kind: 'rival-collapse', area: 'retail', from: 'Фонд гарантування вкладів',
        title: 'Закрили ще один малий банк. Фонд шукає, хто виплатить його вкладникам',
        body: 'Гроші дає Фонд, ваші лише каси й черги. Люди, що отримають виплату у вас, часто залишають її тут же.',
        facts: [['Очікується людей', people.toLocaleString('uk-UA')]],
        options: [
          { id: 'join', label: 'Стати банком-агентом', hint: `Організація коштує ${describeMoney(cost)}.` },
          { id: 'skip', label: 'Не зараз', hint: 'Каси й так перевантажені.' },
        ],
        fallback: 'skip',
        advice: { option: 'join', text: 'Клієнти, що самі приходять до каси, — рідкість у такі часи.' },
      }, (option) => {
        if (option !== 'join') return;
        payCost(ctx, 'Виплати вкладникам закритого банку', ACC.occupancyCost, cost);
        ctx.emit<ClientsGainedEvent>({ type: BankEvents.clientsGained, count: people, payroll: false });
        reputation(ctx, 0.02);
      });
    },
  },
  {
    id: 'friend',
    weight: (ctx) => (ctx.week > 12 && !ctx.state.isDeputised('corporate') ? 0.6 : 0),
    open: (ctx) => ctx.emit<DirectedLoanEvent>({ type: BankEvents.directedLoan }),
  },
];

export function createShocks(config: ShocksConfig): SimModule {
  return {
    id: 'shocks',
    dependsOn: ['network', 'deposits', 'corporate'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<ShocksState>('shocks', { lastEvent: 0, warHandled: false });

      ctx.bus.on(CoreEvents.weekBegin, () => {
        for (const text of config.headlines(ctx.week, ctx)) ctx.log(text, ctx.macro.stress > 0.4 ? 'critical' : 'info');
        const { year, month, weekOfMonth } = ctx.date;
        if (!state.warHandled && year === 2022 && month === 2 && weekOfMonth === 4) {
          state.warHandled = true;
          state.lastEvent = ctx.week;
          invasion(ctx);
        }
        warnBlackout(ctx);
      }, { priority: PRIORITY.macro + 1 });

      ctx.bus.on(CoreEvents.weekEnd, () => {
        // Довіра без нових причин повільно повертається до середнього рівня.
        ctx.state.adjustReputation((0.55 - ctx.state.reputation) * 0.006);

        if (ctx.week < 6 || ctx.week - state.lastEvent < MIN_GAP) return;
        if (!ctx.rng.chance(0.11 + ctx.macro.stress * 0.06)) return;
        const weights = INCIDENTS.map((i) => i.weight(ctx));
        let roll = ctx.rng.next() * weights.reduce((a, b) => a + b, 0);
        const incident = INCIDENTS.find((_, i) => (roll -= weights[i] ?? 0) <= 0);
        state.lastEvent = ctx.week;
        incident?.open(ctx);
      });
    },
  };
}

function invasion(ctx: SimContext): void {
  // Частина мережі опинилась під окупацією або в зоні бойових дій.
  for (const [region, share] of [['east', 0.5], ['south', 0.25], ['north', 0.2]] as const) {
    ctx.emit<BranchesLostEvent>({ type: BankEvents.branchesLost, region, share });
  }
  panic(ctx, 0.35);
  const cost = sized(ctx, 1, 0.006);
  ctx.openCase(
    {
      kind: 'invasion', area: 'network', from: 'Антикризовий штаб', urgent: true,
      title: '24 лютого. Чи працюють відділення сьогодні?',
      body: 'На сході й півдні частина відділень уже недоступна. В інших містах люди стоять до банкоматів із п’ятої ранку. Команда чекає вашого слова.',
      options: [
        { id: 'work', label: 'Працюємо всюди, де безпечно', hint: `Захист людей, пальне, підвіз готівки: ${describeMoney(cost)}. Це запам’ятають.` },
        { id: 'pause', label: 'Зачинитись на два тижні', hint: 'Безпечніше для людей і каси, важче для довіри.' },
      ],
      deadline: 1,
      fallback: 'pause',
      advice: { option: 'work', text: 'Банк, який видає гроші в такі дні, рятує сам себе.' },
    },
    (option) => {
      if (option === 'work') {
        payCost(ctx, 'Робота мережі в перші тижні вторгнення', ACC.occupancyCost, cost);
        reputation(ctx, 0.09);
        panic(ctx, -0.15);
      } else {
        reputation(ctx, -0.1);
        panic(ctx, 0.2);
      }
    },
  );
}

/** Нагадує про генератори, щойно світло почало зникати. */
function warnBlackout(ctx: SimContext): void {
  if (ctx.macro.blackout > 0 && ctx.calendar.isMonthStart(ctx.week) && !hasProject(ctx, 'generators')) {
    ctx.log(`Відділення без світла ${Math.round(ctx.macro.blackout * 100)}% часу. Без генераторів мережа втрачає продажі`, 'warning');
  }
}
