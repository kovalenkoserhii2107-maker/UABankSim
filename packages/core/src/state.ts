/**
 * Стан банку поза Головною книгою.
 *
 * У книзі лежать гроші; тут — те, що грошима не є, але керує їх рухом: довіра,
 * впізнаваність, увага регулятора. Кожен модуль тримає власний стан у зрізі
 * (`slice`), тому ядро не знає ні про кредити, ні про відділення.
 */

import { ALL_AREAS, type Area } from './commands.ts';

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export interface SimulationStateInit {
  readonly bankName: string;
  readonly reputation?: number;
  readonly brandAwareness?: number;
  readonly granted?: readonly Area[];
}

export interface GameOutcome {
  readonly kind: 'defeat' | 'finish';
  readonly reason: 'capital' | 'liquidity' | 'shareholders' | 'licence' | 'horizon';
  readonly message: string;
  readonly week: number;
}

export class SimulationState {
  readonly bankName: string;
  /** Довіра клієнтів, 0..1. */
  #reputation: number;
  /** Впізнаваність бренду, 0..1. */
  #brandAwareness: number;
  /** Увага НБУ, 0..100. На 100 регулятор приходить без запрошення. */
  #regulatorAttention = 0;
  #outcome: GameOutcome | null = null;
  /** Напрями, якими гравець має право керувати. У кар'єрі розширюються. */
  readonly granted: Set<Area>;
  /** Напрями, які гравець сам доручив заступникам (автопілоту). */
  readonly delegated = new Set<Area>();
  readonly #slices = new Map<string, unknown>();

  constructor(init: SimulationStateInit) {
    this.bankName = init.bankName;
    this.#reputation = clamp01(init.reputation ?? 0.5);
    this.#brandAwareness = clamp01(init.brandAwareness ?? 0.2);
    this.granted = new Set(init.granted ?? ALL_AREAS);
  }

  /** Чи веде напрям заступник: гравець його не має або сам віддав. */
  isDeputised(area: Area): boolean {
    return !this.granted.has(area) || this.delegated.has(area);
  }

  get reputation(): number {
    return this.#reputation;
  }

  get brandAwareness(): number {
    return this.#brandAwareness;
  }

  get regulatorAttention(): number {
    return this.#regulatorAttention;
  }

  get outcome(): GameOutcome | null {
    return this.#outcome;
  }

  get isAlive(): boolean {
    return this.#outcome === null;
  }

  adjustReputation(delta: number): void {
    this.#reputation = clamp01(this.#reputation + delta);
  }

  adjustBrandAwareness(delta: number): void {
    this.#brandAwareness = clamp01(this.#brandAwareness + delta);
  }

  adjustRegulatorAttention(delta: number): void {
    this.#regulatorAttention = Math.min(100, Math.max(0, this.#regulatorAttention + delta));
  }

  /** Перший результат остаточний: банк не можна закрити двічі. */
  finish(outcome: GameOutcome): void {
    this.#outcome ??= outcome;
  }

  registerSlice<T>(key: string, initial: T): T {
    if (this.#slices.has(key)) throw new Error(`Зріз стану "${key}" вже зареєстрований`);
    this.#slices.set(key, initial);
    return initial;
  }

  slice<T>(key: string): T {
    if (!this.#slices.has(key)) {
      throw new Error(`Зріз стану "${key}" не зареєстрований — модуль не підключено до сценарію`);
    }
    return this.#slices.get(key) as T;
  }

  hasSlice(key: string): boolean {
    return this.#slices.has(key);
  }
}
