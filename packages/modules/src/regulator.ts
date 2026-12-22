/**
 * НБУ: нормативи, фінмоніторинг, рейтинг CAMELS та інспекції.
 *
 * Регулятор не карає миттєво. Він накопичує увагу, попереджає, приходить з
 * перевіркою — і тоді все, що ви відкладали, з'ясовується одного дня.
 */

import {
  ACC,
  CoreEvents,
  RATIO_LIMITS,
  WEEKS_IN_YEAR,
  add,
  describeMoney,
  max,
  mln,
  ratio,
  scale,
  subtract,
  textParam,
  zero,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { accountingState, formAllowance } from './accounting.ts';
import { clamp, payCost } from './shared.ts';

export type Stance = 'white' | 'balanced' | 'grey';

export const STANCES: Readonly<
  Record<Stance, { readonly title: string; readonly note: string; readonly inflow: number; readonly fees: number; readonly attention: number }>
> = {
  white: { title: 'Жорстко', note: 'Довідки на все, сумнівне блокуємо. Частина бізнесу піде до інших.', inflow: 0.75, fees: 0.9, attention: -0.9 },
  balanced: { title: 'За правилами', note: 'Перевіряємо те, що вимагає закон.', inflow: 1, fees: 1, attention: -0.35 },
  grey: { title: 'Крізь пальці', note: 'Схемні платежі проходять. Комісії зростають, увага НБУ — теж.', inflow: 1.6, fees: 1.5, attention: 2.4 },
};

export interface RegulatorState {
  stance: Stance;
  /** Тижнів поспіль із порушеним Н2. */
  weeksUndercapitalised: number;
  /** До якого тижня призупинено валютну ліцензію. */
  fxSuspendedUntil: number;
  /** Тиждень наступної планової перевірки. */
  nextInspection: number;
  inspectionOpen: boolean;
  fines: Money;
}

const SLICE = 'regulator';
/** Скільки тижнів НБУ терпить Н2 нижче мінімуму. */
export const RECAPITALISATION_WEEKS = 24;

export const regulatorState = (view: Pick<SimView, 'state'>): RegulatorState => view.state.slice<RegulatorState>(SLICE);
export const complianceProfile = (view: Pick<SimView, 'state'>): (typeof STANCES)[Stance] => STANCES[regulatorState(view).stance];
export const fxLicenceSuspended = (view: Pick<SimView, 'state' | 'week'>): boolean => regulatorState(view).fxSuspendedUntil > view.week;

// --- CAMELS --------------------------------------------------------------------

export interface CamelsGrade {
  readonly letter: 'C' | 'A' | 'M' | 'E' | 'L' | 'S';
  readonly title: string;
  /** 1 — сильний, 5 — критичний. */
  readonly score: number;
}

/** Оцінка за порогами: скільки з них не досягнуто. */
const grade = (value: number, thresholds: readonly [number, number, number, number]): number =>
  1 + thresholds.filter((t) => value < t).length;

export function camels(view: SimView): { readonly grades: readonly CamelsGrade[]; readonly total: number } {
  const r = view.ratios();
  const year = view.incomeOver(WEEKS_IN_YEAR);
  const annual = year.weeks > 0 ? ratio(year.netProfit, view.equity()) * (WEEKS_IN_YEAR / year.weeks) : 0;
  const coverage = r.requiredAllowance.minor > 0 ? ratio(r.allowance, r.requiredAllowance) : 1;
  const grades: CamelsGrade[] = [
    { letter: 'C', title: 'Капітал', score: grade(r.h2, [0.2, 0.14, 0.1, 0.05]) },
    { letter: 'A', title: 'Якість активів', score: clamp(grade(-r.nplRatio, [-0.05, -0.12, -0.25, -0.4]) + (coverage < 0.9 ? 1 : 0), 1, 5) },
    { letter: 'M', title: 'Управління', score: grade(-view.state.regulatorAttention, [-20, -40, -60, -80]) },
    { letter: 'E', title: 'Надходження', score: grade(annual, [0.15, 0.06, 0, -0.15]) },
    { letter: 'L', title: 'Ліквідність', score: grade(r.lcr, [2, 1.3, 1, 0.6]) },
    { letter: 'S', title: 'Чутливість до ринку', score: grade(-Math.abs(r.fxPositionRatio), [-0.03, -0.07, -0.1, -0.2]) },
  ];
  return { grades, total: grades.reduce((a, g) => a + g.score, 0) / grades.length };
}

/** Рефінансування дають банку, який має шанс його повернути. */
export function canRefinance(view: SimView): boolean {
  return view.macro.forbearance ? view.ratios().h2 > RATIO_LIMITS.h2Insolvent : camels(view).total <= 3.4;
}

// --- Модуль ----------------------------------------------------------------------

export function createRegulator(): SimModule {
  return {
    id: SLICE,
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<RegulatorState>(SLICE, {
        stance: 'balanced',
        weeksUndercapitalised: 0,
        fxSuspendedUntil: 0,
        nextInspection: ctx.rng.int(20, 40),
        inspectionOpen: false,
        fines: zero(),
      });

      ctx.registerCommand({
        type: 'compliance.stance',
        area: 'risk',
        check: (params) => (textParam(params, 'value') in STANCES ? null : 'Невідомий режим фінмоніторингу'),
        run: (params) => void (state.stance = textParam(params, 'value') as Stance),
      });

      ctx.bus.on(CoreEvents.weekEnd, () => {
        ctx.state.adjustRegulatorAttention(STANCES[state.stance].attention);
        // Прибуток, намальований заниженим резервом, аналітики НБУ теж бачать.
        ctx.state.adjustRegulatorAttention(clamp(0.95 - accountingState(ctx).prudence, 0, 1) * 4);
        superviseRatios(ctx, state);
        if (state.inspectionOpen || ctx.macro.forbearance) return;
        if (ctx.state.regulatorAttention >= 100) announceInspection(ctx, state, false);
        else if (ctx.week >= state.nextInspection) announceInspection(ctx, state, true);
      });
    },
  };
}

function fine(ctx: SimContext, state: RegulatorState, reason: string, amount: Money): void {
  if (amount.minor <= 0) return;
  payCost(ctx, `Штраф НБУ: ${reason}`, ACC.penalties, amount);
  state.fines = add(state.fines, amount);
}

function superviseRatios(ctx: SimContext, state: RegulatorState): void {
  const ratios = ctx.ratios();
  if (ratios.h2 < RATIO_LIMITS.h2Insolvent || ratios.regulatoryCapital.minor <= 0) {
    return ctx.gameOver({
      kind: 'defeat',
      reason: 'capital',
      message: 'Норматив капіталу впав нижче третини мінімального. НБУ визнав банк неплатоспроможним.',
    });
  }
  const undercapitalised = ratios.breaches.some((b) => b.code === 'H1' || b.code === 'H2');
  // Під час воєнних послаблень годинник стоїть, але й не відмотується.
  if (undercapitalised && !ctx.macro.forbearance) state.weeksUndercapitalised += 1;
  if (!undercapitalised) state.weeksUndercapitalised = 0;
  if (state.weeksUndercapitalised === 1) {
    ctx.log(`НБУ вимагає відновити капітал за ${RECAPITALISATION_WEEKS} тижні, інакше відкличе ліцензію`, 'critical');
  }
  if (state.weeksUndercapitalised > RECAPITALISATION_WEEKS) {
    return ctx.gameOver({
      kind: 'defeat',
      reason: 'licence',
      message: `Банк ${RECAPITALISATION_WEEKS} тижні не міг відновити капітал. НБУ відкликав ліцензію.`,
    });
  }

  if (ctx.macro.forbearance) return;
  ctx.state.adjustRegulatorAttention(ratios.breaches.length * 1.5);
  if (!ctx.calendar.isMonthEnd(ctx.week)) return;
  for (const breach of ratios.breaches) {
    if (breach.code === 'H1' || breach.code === 'H2') continue;
    fine(ctx, state, breach.message, scale(ratios.regulatoryCapital, 0.002));
    ctx.log(`${breach.message}. НБУ виписав штраф`, 'warning');
  }
}

// --- Інспекції ---------------------------------------------------------------------

function announceInspection(ctx: SimContext, state: RegulatorState, planned: boolean): void {
  state.inspectionOpen = true;
  state.nextInspection = ctx.week + WEEKS_IN_YEAR + ctx.rng.int(-6, 6);
  const ratios = ctx.ratios();
  const hole = max(zero(), subtract(ratios.requiredAllowance, ratios.allowance));
  ctx.openCase(
    {
      kind: 'inspection',
      area: 'risk',
      from: 'Департамент банківського нагляду НБУ',
      title: planned ? 'За два тижні — планова інспекція' : 'НБУ виходить із позаплановою перевіркою',
      body:
        (planned ? 'Щорічна перевірка кредитного портфеля та фінмоніторингу. ' : 'Накопичились питання до банку. ') +
        'Можна навести лад самостійно, а можна показати все як є.',
      facts: [
        ['Недосформований резерв', hole.minor > 0 ? describeMoney(hole) : 'немає'],
        ['Увага регулятора', `${Math.round(ctx.state.regulatorAttention)} зі 100`],
        ['Фінмоніторинг', STANCES[state.stance].title],
      ],
      options: [
        { id: 'prepare', label: 'Навести лад до перевірки', hint: 'Доформувати резерви зараз і закрити сумнівних клієнтів. Без штрафу за добровільність.' },
        { id: 'as-is', label: 'Показати як є', hint: 'Якщо порушень немає, це найдешевше.' },
      ],
      deadline: 2,
      fallback: 'as-is',
      advice:
        hole.minor > 0 || state.stance === 'grey'
          ? { option: 'prepare', text: 'Вони це знайдуть. Дешевше виправити самим.' }
          : { option: 'as-is', text: 'Нам нема чого ховати.' },
      urgent: !planned,
    },
    (option) => {
      state.inspectionOpen = false;
      if (option === 'prepare') {
        ctx.dispatch({ type: 'risk.prudence', params: { value: 1 } });
        formAllowance(ctx, 1);
        if (state.stance === 'grey') state.stance = 'balanced';
        ctx.state.adjustRegulatorAttention(-20);
      }
      inspect(ctx, state);
    },
  );
}

function inspect(ctx: SimContext, state: RegulatorState): void {
  const ratios = ctx.ratios();
  const findings: string[] = [];
  const hole = max(zero(), subtract(ratios.requiredAllowance, ratios.allowance));
  if (hole.minor > ratios.requiredAllowance.minor * 0.05 && hole.minor > mln(1).minor) {
    findings.push(`діра в резервах ${describeMoney(hole)}`);
    ctx.dispatch({ type: 'risk.prudence', params: { value: 1 } });
    formAllowance(ctx, 1);
    fine(ctx, state, 'викривлення звітності', scale(hole, 0.25));
  }
  const attention = ctx.state.regulatorAttention;
  if (state.stance === 'grey' || attention > 60) {
    findings.push('порушення фінмоніторингу');
    fine(ctx, state, 'фінансовий моніторинг', scale(max(zero(), ctx.equity()), (attention / 100) * 0.1));
    if (attention > 80) {
      state.fxSuspendedUntil = ctx.week + WEEKS_IN_YEAR / 2;
      findings.push('валютну ліцензію призупинено на пів року');
    }
    if (state.stance === 'grey') state.stance = 'balanced';
  }
  if (findings.length === 0) {
    ctx.log('Інспекція НБУ завершилась без зауважень', 'success');
    ctx.state.adjustReputation(0.01);
    ctx.state.adjustRegulatorAttention(-25);
    return;
  }
  ctx.log(`Акт інспекції НБУ: ${findings.join('; ')}`, 'critical');
  ctx.state.adjustReputation(-0.06);
  ctx.state.adjustRegulatorAttention(-attention * 0.6);
}
