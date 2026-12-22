/**
 * Команди — єдиний спосіб, у який гравець (або автопілот) змінює банк.
 *
 * Модуль реєструє команду разом із її перевіркою. Інтерфейс, консоль, автопілот
 * і тести викликають той самий `simulation.dispatch(...)`, тож обійти правило
 * неможливо, а журнал команд разом із зерном генератора повністю відтворює гру.
 * Саме тому збереження — це не знімок стану, а список рішень.
 */

/** Сфера відповідальності: у кар'єрному режимі гравець отримує їх поступово. */
export type Area = 'retail' | 'corporate' | 'treasury' | 'network' | 'risk' | 'board';

export const ALL_AREAS: readonly Area[] = ['retail', 'corporate', 'treasury', 'network', 'risk', 'board'];

export type ParamValue = string | number | boolean;
export type CommandParams = Readonly<Record<string, ParamValue>>;

export interface Command {
  readonly type: string;
  readonly params: CommandParams;
}

export interface LoggedCommand extends Command {
  /** Скільки тижнів уже відіграно на момент рішення. */
  readonly tick: number;
}

export interface CommandSpec {
  readonly type: string;
  readonly area: Area;
  /**
   * Повертає пояснення відмови або `null`, якщо команда допустима. Викликається
   * і перед виконанням, і з інтерфейсу — щоб одразу показати, чому не можна.
   */
  readonly check?: (params: CommandParams) => string | null;
  readonly run: (params: CommandParams) => void;
}

export type CommandResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** Число з параметрів у заданих межах; нечисло — помилка виклику. */
export function numberParam(params: CommandParams, name: string, min: number, max: number): number {
  const value = params[name];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Параметр "${name}" має бути числом`);
  }
  return Math.min(max, Math.max(min, value));
}

export function textParam(params: CommandParams, name: string): string {
  const value = params[name];
  if (typeof value !== 'string') throw new TypeError(`Параметр "${name}" має бути рядком`);
  return value;
}
