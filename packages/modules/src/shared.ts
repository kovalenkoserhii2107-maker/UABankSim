/** Спільні події та дрібні операції, якими користуються кілька модулів. */

import {
  ACC,
  credit,
  debit,
  max,
  min,
  scale,
  subtract,
  zero,
  type Money,
  type SimContext,
  type SimEvent,
  type SimView,
} from '@uabanksim/core';

export const BankEvents = {
  /** Банк отримав клієнтів гуртом: зарплатний проєкт, виплати за чужий банк. */
  clientsGained: 'bank:clients-gained',
  /** Подія, що лякає вкладників. */
  panicShock: 'bank:panic-shock',
  /** Відділення знищені або втрачені. */
  branchesLost: 'bank:branches-lost',
  /** Придбано готові відділення закритого банку. */
  branchesGained: 'bank:branches-gained',
  /** Ставку за вкладами підняли у відповідь на чужу акцію. */
  rateMatch: 'bank:rate-match',
  /** Акціонери просять видати кредит "своїм". */
  directedLoan: 'bank:directed-loan',
  /** Куплено чужий банк цілком. */
  bankAcquired: 'bank:acquired',
  /** Зміна довіри ради директорів. */
  confidence: 'bank:confidence',
} as const;

export interface ClientsGainedEvent extends SimEvent {
  readonly type: typeof BankEvents.clientsGained;
  readonly count: number;
  /** Зарплатні клієнти: дохід підтверджений, ризик нижчий. */
  readonly payroll: boolean;
}

export interface PanicShockEvent extends SimEvent {
  readonly type: typeof BankEvents.panicShock;
  /** Додається до паніки; від'ємне — заспокоює. */
  readonly delta: number;
}

export interface BranchesLostEvent extends SimEvent {
  readonly type: typeof BankEvents.branchesLost;
  readonly region: string;
  readonly share: number;
}

export interface BranchesGainedEvent extends SimEvent {
  readonly type: typeof BankEvents.branchesGained;
  readonly region: string;
  readonly branch: string;
  readonly count: number;
  readonly price: Money;
}

/** Кожен модуль забирає свою частину чужого балансу. Суми — млн грн, `termUsd` — млн доларів. */
export interface BankAcquiredEvent extends SimEvent {
  readonly type: typeof BankEvents.bankAcquired;
  readonly id: string;
  readonly clients: number;
  readonly deposits: { readonly termUah: number; readonly termUsd: number; readonly current: number; readonly rate: number };
  readonly loans: { readonly performing: number; readonly npl: number; readonly rate: number; readonly pd: number };
  readonly branches: Readonly<Record<string, number>>;
  readonly property: Money;
}

export interface RateMatchEvent extends SimEvent {
  readonly type: typeof BankEvents.rateMatch;
  /** Частка ринкової ставки, до якої прив'язуємо свою. */
  readonly ratio: number;
}

export interface DirectedLoanEvent extends SimEvent {
  readonly type: typeof BankEvents.directedLoan;
}

export interface ConfidenceEvent extends SimEvent {
  readonly type: typeof BankEvents.confidence;
  readonly delta: number;
}

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Гроші, які можна витратити просто зараз: коррахунок і депсертифікати. */
export function spendable(view: Pick<SimView, 'journal'>): Money {
  const nostro = view.journal.balance(ACC.nostroNbu);
  return max(zero(), { ...nostro, minor: nostro.minor + view.journal.balance(ACC.nbuCertificates).minor });
}

/**
 * Перед платежем, який ініціює гравець, продає рівно стільки сертифікатів,
 * скільки бракує на коррахунку: казначейство відпрацює лише наприкінці тижня.
 */
export function raiseCash(ctx: SimContext, amount: Money): void {
  const shortage = subtract(amount, ctx.journal.balance(ACC.nostroNbu));
  const sold = min(max(zero(), shortage), ctx.journal.balance(ACC.nbuCertificates));
  ctx.post('Продаж депозитних сертифікатів НБУ', debit(ACC.nostroNbu, sold), credit(ACC.nbuCertificates, sold));
}

/** Разова витрата з коррахунку. */
export function payCost(ctx: SimContext, narrative: string, account: string, amount: Money): void {
  raiseCash(ctx, amount);
  ctx.post(narrative, debit(account, amount), credit(ACC.nostroNbu, amount));
}

/**
 * Списання боргу. Спершу працює резерв; чого він не покрив — збиток сьогодні.
 */
export function writeOff(ctx: SimContext, narrative: string, loanAccount: string, amount: Money, rate = 1): void {
  const inUah = amount.currency === 'UAH' ? amount : { minor: Math.round(amount.minor * rate), currency: 'UAH' as const };
  const covered = min(inUah, ctx.journal.balance(ACC.loanLossAllowance));
  const loss = [debit(ACC.loanLossAllowance, covered), debit(ACC.provisionCharge, subtract(inUah, covered))];
  if (amount.currency === 'UAH') {
    ctx.post(narrative, ...loss, credit(loanAccount, amount));
    return;
  }
  // Валютний борг гаситься гривневим резервом через валютну позицію.
  ctx.post(narrative, debit(ACC.fxPosition, amount), credit(loanAccount, amount));
  ctx.post(narrative, ...loss, credit(ACC.fxPositionUah, inUah));
}

/** Вартість у гривні 2021 року → у цінах поточного тижня. */
export function atPrices(view: Pick<SimView, 'macro'>, amount: Money): Money {
  return scale(amount, view.macro.marketSize);
}
