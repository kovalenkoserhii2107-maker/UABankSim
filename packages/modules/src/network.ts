/**
 * Мережа, персонал, головний офіс і маркетинг — усе, що коштує грошей щомісяця.
 *
 * Чотири типи точок із ТЗ. Регіональна дирекція дорога і сама не окупається,
 * але без неї в області не можна мати більше чотирьох інших точок, а її каса
 * перерахунку здешевлює готівку. Зарплата відносно ринку повільно, місяцями,
 * зсуває якість персоналу, а та — продажі й ризик у кредитах.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  credit,
  debit,
  describeMoney,
  min,
  mln,
  numberParam,
  scale,
  subtract,
  sum,
  textParam,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { hasProject } from './projects.ts';
import { elbowRoom } from './rivals.ts';
import { BankEvents, atPrices, clamp, raiseCash, spendable, type BankAcquiredEvent, type BranchesGainedEvent, type BranchesLostEvent } from './shared.ts';

export type RegionId = 'kyiv' | 'west' | 'south' | 'center' | 'north' | 'east';
export type BranchType = 'hub' | 'full' | 'universal' | 'kiosk';

export const REGIONS: readonly { readonly id: RegionId; readonly title: string; readonly weight: number }[] = [
  { id: 'kyiv', title: 'Київ', weight: 1.5 },
  { id: 'west', title: 'Захід', weight: 1 },
  { id: 'center', title: 'Центр', weight: 0.95 },
  { id: 'south', title: 'Південь', weight: 1 },
  { id: 'east', title: 'Схід', weight: 1.05 },
  { id: 'north', title: 'Північ', weight: 0.75 },
];

export interface BranchTypeDefinition {
  readonly id: BranchType;
  readonly title: string;
  readonly plural: string;
  readonly note: string;
  /** Млн грн у цінах 2021 року. */
  readonly cost: number;
  readonly rent: number;
  readonly payroll: number;
  readonly fees: number;
  readonly weeks: number;
  /** Внесок у роздрібне охоплення. */
  readonly points: number;
  /** Внесок у роботу з бізнесом. */
  readonly business: number;
}

export const BRANCH_TYPES: readonly BranchTypeDefinition[] = [
  { id: 'hub', title: 'Регіональна дирекція', plural: 'Дирекції', cost: 38, rent: 0.7, payroll: 1.1, fees: 0.5, weeks: 14, points: 5, business: 1,
    note: 'Сейфові комірки, каса перерахунку, великий бізнес. Відкриває область для розвитку.' },
  { id: 'full', title: 'Повноформатне відділення', plural: 'Повноформатні', cost: 9, rent: 0.22, payroll: 0.42, fees: 0.08, weeks: 7, points: 2.4, business: 0.35,
    note: 'Усі продукти, обслуговування малого й середнього бізнесу.' },
  { id: 'universal', title: 'Універсальне відділення', plural: 'Універсальні', cost: 3.2, rent: 0.09, payroll: 0.2, fees: 0.02, weeks: 4, points: 1.1, business: 0,
    note: 'Райцентри: кредити готівкою, вклади, платежі.' },
  { id: 'kiosk', title: 'Легка каса', plural: 'Легкі каси', cost: 0.6, rent: 0.02, payroll: 0.05, fees: 0.09, weeks: 2, points: 0.15, business: 0,
    note: 'Лише обмін валюти й платежі: дрібна, але стабільна комісія.' },
];

export const branchType = (id: string): BranchTypeDefinition | undefined => BRANCH_TYPES.find((t) => t.id === id);

/** Скільки точок область витримує без регіональної дирекції. */
export const WITHOUT_HUB = 4;

export type BranchMap = Record<RegionId, Record<BranchType, number>>;

export interface NetworkState {
  readonly branches: BranchMap;
  building: { readonly region: RegionId; readonly type: BranchType; weeks: number }[];
  /** Зарплата відносно ринку: 1 — як у всіх. */
  payLevel: number;
  /** Якість персоналу 0..1: рухається до рівня оплати повільно. */
  staffQuality: number;
  /** Місячний маркетинговий бюджет у поточних гривнях. */
  marketing: Money;
}

export interface NetworkConfig {
  readonly branches: Partial<Record<RegionId, Partial<Record<BranchType, number>>>>;
  /** Головний офіс, млн грн на місяць у цінах 2021 року. */
  readonly headOfficePayroll: number;
  readonly headOfficeOther: number;
  readonly it: number;
  /** Початковий маркетинг, млн грн на місяць. */
  readonly marketing: number;
  readonly staffQuality?: number;
}

const SLICE = 'network';
/** Місяців до повної амортизації. */
const LIFETIME_MONTHS = 84;

export const networkState = (view: Pick<SimView, 'state'>): NetworkState => view.state.slice<NetworkState>(SLICE);

function total(view: Pick<SimView, 'state'>, measure: (type: BranchTypeDefinition, weight: number, region: RegionId) => number): number {
  const { branches } = networkState(view);
  let result = 0;
  for (const region of REGIONS) {
    for (const type of BRANCH_TYPES) result += branches[region.id][type.id] * measure(type, region.weight, region.id);
  }
  return result;
}

export const branchCount = (view: Pick<SimView, 'state'>): number => total(view, () => 1);
export const hubCount = (view: Pick<SimView, 'state'>): number => total(view, (t) => (t.id === 'hub' ? 1 : 0));

/** Частка роботи, яку мережа робить попри відключення світла. */
export function uptime(view: Pick<SimView, 'state' | 'macro'>): number {
  const { blackout } = view.macro;
  if (blackout === 0) return 1;
  // З генераторами приходять і клієнти сусідів, що зачинились.
  return hasProject(view, 'generators') ? 1 + blackout * 0.25 : 1 - blackout * 0.7;
}

export function retailPoints(view: Pick<SimView, 'state' | 'macro'>): number {
  // Де сусідів побільшало, те саме відділення приводить менше людей.
  return total(view, (type, weight, region) => type.points * weight * elbowRoom(view, region)) * uptime(view) * (0.75 + networkState(view).staffQuality * 0.5);
}

export function businessPoints(view: Pick<SimView, 'state' | 'macro'>): number {
  return total(view, (type, weight) => type.business * weight) * uptime(view) * (0.75 + networkState(view).staffQuality * 0.5);
}

/** Місячні витрати мережі й офісу без маркетингу. */
export function monthlyRunningCost(view: SimView, config: NetworkConfig): Money {
  const { payLevel } = networkState(view);
  return atPrices(view, mln(
    (total(view, (t) => t.payroll) + config.headOfficePayroll) * payLevel +
      total(view, (t) => t.rent) + config.headOfficeOther + config.it,
  ));
}

const emptyMap = (): BranchMap =>
  Object.fromEntries(REGIONS.map((r) => [r.id, { hub: 0, full: 0, universal: 0, kiosk: 0 }])) as BranchMap;

export function createNetwork(config: NetworkConfig): SimModule {
  return {
    id: SLICE,
    setup(ctx: SimContext) {
      const branches = emptyMap();
      for (const [region, types] of Object.entries(config.branches)) Object.assign(branches[region as RegionId], types);
      const state = ctx.state.registerSlice<NetworkState>(SLICE, {
        branches,
        building: [],
        payLevel: 1,
        staffQuality: config.staffQuality ?? 0.5,
        marketing: mln(config.marketing),
      });

      const target = (params: Parameters<typeof textParam>[0]): { region: RegionId; type: BranchTypeDefinition } | null => {
        const region = REGIONS.find((r) => r.id === textParam(params, 'region'));
        const type = branchType(textParam(params, 'type'));
        return region && type ? { region: region.id, type } : null;
      };

      ctx.registerCommand({
        type: 'network.open',
        area: 'network',
        check: (params) => {
          const t = target(params);
          if (!t) return 'Невідомий регіон або тип відділення';
          const existing = state.branches[t.region];
          const pending = state.building.filter((b) => b.region === t.region);
          if (t.type.id === 'hub') {
            if (existing.hub + pending.filter((b) => b.type === 'hub').length > 0) return 'Дирекція в регіоні вже є';
          } else if (existing.hub === 0) {
            const others = existing.full + existing.universal + existing.kiosk + pending.filter((b) => b.type !== 'hub').length;
            if (others >= WITHOUT_HUB) return `Без дирекції в регіоні — не більше ${WITHOUT_HUB} точок`;
          }
          const cost = atPrices(ctx, mln(t.type.cost));
          return spendable(ctx).minor < cost.minor ? `Бракує вільних коштів: потрібно ${describeMoney(cost)}` : null;
        },
        run: (params) => {
          const t = target(params);
          if (!t) return;
          const cost = atPrices(ctx, mln(t.type.cost));
          raiseCash(ctx, cost);
          ctx.post(`Будівництво: ${t.type.title}`, debit(ACC.fixedAssets, cost), credit(ACC.nostroNbu, cost));
          state.building.push({ region: t.region, type: t.type.id, weeks: t.type.weeks });
        },
      });

      ctx.registerCommand({
        type: 'network.close',
        area: 'network',
        check: (params) => {
          const t = target(params);
          if (!t || state.branches[t.region][t.type.id] === 0) return 'Немає чого закривати';
          return branchCount(ctx) <= 1 ? 'Останнє відділення закрити не можна' : null;
        },
        run: (params) => {
          const t = target(params);
          if (!t) return;
          state.branches[t.region][t.type.id] -= 1;
          const severance = atPrices(ctx, mln(t.type.payroll * 2));
          raiseCash(ctx, severance);
          ctx.post('Вихідна допомога персоналу', debit(ACC.staffCost, severance), credit(ACC.nostroNbu, severance));
          disposeAssets(ctx, atPrices(ctx, mln(t.type.cost * 0.5)), 'Вибуття закритого відділення');
        },
      });

      ctx.registerCommand({
        type: 'network.pay',
        area: 'network',
        run: (params) => void (state.payLevel = numberParam(params, 'level', 0.8, 1.4)),
      });

      ctx.registerCommand({
        type: 'network.marketing',
        area: 'network',
        run: (params) => void (state.marketing = mln(numberParam(params, 'mln', 0, 200))),
      });

      ctx.bus.on(CoreEvents.weekBegin, () => {
        for (const site of state.building) site.weeks -= 1;
        for (const site of state.building.filter((s) => s.weeks <= 0)) {
          state.branches[site.region][site.type] += 1;
          const region = REGIONS.find((r) => r.id === site.region)?.title ?? '';
          ctx.log(`Відкрито: ${branchType(site.type)?.title.toLowerCase()}, ${region}`, 'success');
        }
        state.building = state.building.filter((s) => s.weeks > 0);
        // За чверть року якість проходить близько половини шляху до нового рівня.
        const target = clamp(0.5 + (state.payLevel - 1) * 1.25, 0.1, 1);
        state.staffQuality += (target - state.staffQuality) * 0.05;
      }, { priority: PRIORITY.market });

      ctx.bus.on(CoreEvents.weekEnd, () => {
        // Без реклами бренд забувають: третина впізнаваності за рік.
        ctx.state.adjustBrandAwareness(-0.008 * ctx.state.brandAwareness);
      });

      ctx.bus.on(CoreEvents.monthEnd, () => closeMonth(ctx, state, config), { priority: PRIORITY.accrual });

      ctx.bus.on<BranchesGainedEvent>(BankEvents.branchesGained, ({ region, branch, count, price }) => {
        raiseCash(ctx, price);
        ctx.post('Придбання відділень закритого банку', debit(ACC.fixedAssets, price), credit(ACC.nostroNbu, price));
        state.branches[region as RegionId][branch as BranchType] += count;
        ctx.log(`Відділення закритого банку тепер ваші: ${count}, ${REGIONS.find((r) => r.id === region)?.title ?? ''}`, 'success');
      });
      ctx.bus.on<BankAcquiredEvent>(BankEvents.bankAcquired, ({ branches, property }) => {
        ctx.post('Приміщення купленого банку', debit(ACC.fixedAssets, property), credit(ACC.nostroNbu, property));
        for (const { id } of REGIONS) state.branches[id].universal += branches[id] ?? 0;
      });
      ctx.bus.on<BranchesLostEvent>(BankEvents.branchesLost, ({ region, share }) => {
        let lost = 0;
        for (const type of BRANCH_TYPES) {
          const gone = Math.round(state.branches[region as RegionId][type.id] * share);
          state.branches[region as RegionId][type.id] -= gone;
          lost += gone * type.cost * 0.5;
        }
        disposeAssets(ctx, atPrices(ctx, mln(lost)), 'Втрачені відділення та обладнання');
      });
    },
  };
}

/** Списує активи за залишковою вартістю, але не більше, ніж є на балансі. */
function disposeAssets(ctx: SimContext, amount: Money, narrative: string): void {
  const net = subtract(ctx.journal.balance(ACC.fixedAssets), ctx.journal.balance(ACC.accumulatedDepreciation));
  const written = min(amount, net);
  ctx.post(narrative, debit(ACC.otherLoss, written), credit(ACC.fixedAssets, written));
}

function closeMonth(ctx: SimContext, state: NetworkState, config: NetworkConfig): void {
  const priced = (value: number): Money => atPrices(ctx, mln(value));

  const payroll = scale(priced(total(ctx, (t) => t.payroll) + config.headOfficePayroll), state.payLevel);
  ctx.post('Нарахування заробітної плати', debit(ACC.staffCost, payroll), credit(ACC.payrollPayable, payroll));
  ctx.post('Виплата заробітної плати', debit(ACC.payrollPayable, payroll), credit(ACC.nostroNbu, payroll));

  const costs = [
    debit(ACC.occupancyCost, priced(total(ctx, (t) => t.rent) + config.headOfficeOther)),
    debit(ACC.itCost, priced(config.it)),
    debit(ACC.marketingCost, state.marketing),
  ];
  ctx.post('Операційні витрати за місяць', ...costs, credit(ACC.nostroNbu, sum(costs.map((c) => c.amount))));

  const fees = scale(priced(total(ctx, (t) => t.fees)), uptime(ctx));
  ctx.post('Сейфові комірки, обмін валюти, платежі', debit(ACC.nostroNbu, fees), credit(ACC.feeIncomeRko, fees));

  const gross = ctx.journal.balance(ACC.fixedAssets);
  const left = subtract(gross, ctx.journal.balance(ACC.accumulatedDepreciation));
  const wear = min(scale(gross, 1 / LIFETIME_MONTHS), left);
  ctx.post('Амортизація основних засобів', debit(ACC.depreciation, wear), credit(ACC.accumulatedDepreciation, wear));

  ctx.state.adjustBrandAwareness(awarenessGain(ctx, state.marketing));
}

/**
 * Скільки впізнаваності дає місяць реклами. Віддача спадна; що відоміший бренд,
 * то дорожчий кожен відсоток; а банку, якому не вірять, реклама не допоможе.
 */
export function awarenessGain(view: Pick<SimView, 'macro' | 'state'>, budget: Money): number {
  const real = budget.minor / 1e8 / view.macro.marketSize;
  if (real <= 0) return 0;
  const { brandAwareness, reputation } = view.state;
  return 0.028 * Math.sqrt(real) * (1 - brandAwareness) * clamp(reputation / 0.6, 0.15, 1.2);
}
