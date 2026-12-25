/**
 * Справи — ситуації, що лягають на стіл голови правління і вимагають вибору.
 *
 * Повзунки задають політику, справи перевіряють її на міцність. У кожної є
 * строк: не вирішив — спрацює варіант за замовчуванням, і зазвичай він не
 * найкращий. Бездіяльність — теж рішення.
 */

import type { Area } from './commands.ts';

export interface CaseOption {
  readonly id: string;
  readonly label: string;
  /** Що станеться — чесно, але без гарантій. */
  readonly hint: string;
}

export interface CaseSpec {
  readonly kind: string;
  readonly area: Area;
  /** Хто приніс питання. */
  readonly from: string;
  /** Про кого справа, якщо це знайомий персонаж. */
  readonly actor?: string;
  readonly title: string;
  readonly body: string;
  readonly facts?: readonly (readonly [label: string, value: string])[];
  readonly options: readonly CaseOption[];
  /** Скільки тижнів є на рішення. */
  readonly deadline: number;
  /** Варіант, який спрацює сам, якщо строк вийде. */
  readonly fallback: string;
  /** Думка профільного заступника. Ним же керується автопілот. */
  readonly advice?: { readonly option: string; readonly text: string };
  readonly urgent?: boolean;
}

export interface OpenCase extends CaseSpec {
  readonly id: number;
  readonly openedWeek: number;
  /** Перший тиждень, на початку якого рішення вже прийматимуть без вас. */
  readonly expiresWeek: number;
}

export type CaseResolution = (option: string, how: 'decision' | 'timeout') => void;
