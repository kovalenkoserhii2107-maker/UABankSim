/**
 * Облікова політика: резерви й податок.
 *
 * Повзунок обережності — головна спокуса гри. Занижений резерв малює прибуток
 * сьогодні, та борги від цього кращими не стають: різницю або з'їсть списання,
 * або знайде інспекція НБУ — вже разом зі штрафом.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  credit,
  debit,
  max,
  numberParam,
  scale,
  subtract,
  zero,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';

export interface AccountingState {
  /** 1 — стільки резерву, скільки вимагає модель; менше — прикрашаємо. */
  prudence: number;
}

const SLICE = 'accounting';

export const accountingState = (view: Pick<SimView, 'state'>): AccountingState => view.state.slice<AccountingState>(SLICE);

export function createAccounting(config: { readonly prudence?: number; readonly openingAllowance?: number } = {}): SimModule {
  return {
    id: SLICE,
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<AccountingState>(SLICE, { prudence: config.prudence ?? 1 });
      const opening = scale(ctx.ratios().requiredAllowance, config.openingAllowance ?? 0);
      // Резерв старої команди — це збиток минулих років, а не ваш.
      ctx.post('Резерв, сформований попереднім керівництвом', debit(ACC.retainedEarnings, opening), credit(ACC.loanLossAllowance, opening));

      ctx.registerCommand({
        type: 'risk.prudence',
        area: 'risk',
        run: (params) => void (state.prudence = numberParam(params, 'value', 0.5, 1.4)),
      });

      ctx.bus.on(CoreEvents.monthEnd, () => {
        formAllowance(ctx, state.prudence);
        accrueTax(ctx);
      }, { priority: PRIORITY.reporting });
    },
  };
}

export function formAllowance(ctx: SimContext, prudence: number): void {
  const target = scale(ctx.ratios().requiredAllowance, prudence);
  const change = subtract(target, ctx.journal.balance(ACC.loanLossAllowance));
  if (change.minor > 0) {
    ctx.post('Формування резерву під кредити', debit(ACC.provisionCharge, change), credit(ACC.loanLossAllowance, change));
  } else {
    const release = scale(change, -1);
    ctx.post('Розформування резерву під кредити', debit(ACC.loanLossAllowance, release), credit(ACC.provisionRelease, release));
  }
}

/** Податок рахується наростаючим підсумком від початку року й сплачується щомісяця. */
function accrueTax(ctx: SimContext): void {
  const year = ctx.incomeToDate();
  const due = scale(max(zero(), year.profitBeforeTax), ctx.macro.profitTaxRate);
  const change = subtract(due, year.tax);
  if (change.minor > 0) {
    ctx.post('Податок на прибуток', debit(ACC.incomeTax, change), credit(ACC.nostroNbu, change));
  } else {
    // Рік погіршився — переплату зараховують назад.
    ctx.post('Коригування податку на прибуток', debit(ACC.nostroNbu, scale(change, -1)), credit(ACC.incomeTax, scale(change, -1)));
  }
}
