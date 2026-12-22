import { describe, expect, it } from 'vitest';
import { ACC, CHART_OF_ACCOUNTS, Journal, credit, debit, mln, money } from '@uabanksim/core';
import { bondsTotal, depositsTotal } from './subledgers.ts';
import { SCENARIO_IDS, deputies, ledgerGap, nobody, play } from './helpers.ts';

describe('журнал', () => {
  it('не приймає проводку, де дебет не дорівнює кредиту', () => {
    const journal = new Journal();
    const entry = (paid: number) => ({
      week: 0, source: 'тест', narrative: 'Внесок', postings: [debit(ACC.nostroNbu, mln(2)), credit(ACC.shareCapital, mln(paid))],
    });
    expect(() => journal.post(entry(1))).toThrow(/баланс|збіга|дорівн|сход/i);
    expect(() => journal.post(entry(2))).not.toThrow();
  });

  it('не дає збалансувати гривню доларом', () => {
    const journal = new Journal();
    expect(() =>
      journal.post({
        week: 0, source: 'тест', narrative: 'Обмін', postings: [debit(ACC.nostroBanks, money(5, 'USD')), credit(ACC.shareCapital, money(5))],
      }),
    ).toThrow(/баланс|збіга|дорівн|сход/i);
  });
});

describe.each(SCENARIO_IDS)('облік у сценарії %s', (id) => {
  it.each([
    ['заступники', deputies],
    ['ніхто', nobody],
  ])('щотижня сходиться, коли банком керують %s', (_, policy) => {
    for (const seed of [1, 2]) {
      play(id, policy, {
        seed,
        each: (sim) => {
          const sheet = sim.balanceSheet();
          const where = `зерно ${seed}, тиждень ${sim.week}`;
          // Округлення курсу може дати кілька копійок на весь баланс.
          expect(Math.abs(sheet.totalAssets.minor - sheet.totalLiabilities.minor - sheet.totalEquity.minor), where).toBeLessThan(50);
          expect(ledgerGap(sim), `портфелі кредитів, ${where}`).toBe(0);
          expect(depositsTotal(sim, 'UAH'), `гривневі вклади, ${where}`).toBe(sim.journal.balance(ACC.termDepositsRetail, 'UAH').minor);
          expect(depositsTotal(sim, 'USD'), `валютні вклади, ${where}`).toBe(sim.journal.balance(ACC.termDepositsRetail, 'USD').minor);
          expect(bondsTotal(sim), `ОВДП, ${where}`).toBe(sim.journal.balance(ACC.governmentBonds).minor);
        },
      });
    }
  });

  it('не лишає від’ємних залишків там, де їх не буває', () => {
    const may = new Set<string>([ACC.nostroNbu, ACC.fxPosition, ACC.fxPositionUah, ACC.retainedEarnings, ACC.currentYearResult]);
    play(id, deputies, {
      seed: 3,
      each: (sim) => {
        for (const { code, name, kind } of CHART_OF_ACCOUNTS) {
          if (may.has(code) || kind === 'income' || kind === 'expense') continue;
          for (const currency of ['UAH', 'USD'] as const) {
            expect(sim.journal.balance(code, currency).minor, `${name} ${currency}, тиждень ${sim.week}`).toBeGreaterThanOrEqual(0);
          }
        }
      },
    });
  });
});

it('капітал змінюється лише на прибуток, внески й дивіденди', () => {
  const sim = play('crisis-2022', deputies, { seed: 5, weeks: 0 });
  const start = sim.equity().minor;
  let profit = 0;
  const injected = (): number => sim.journal.balance(ACC.shareCapital).minor;
  const capital = injected();
  while (sim.state.isAlive) {
    deputies(sim);
    sim.tick();
    profit += sim.incomeOver(1).netProfit.minor;
  }
  const dividends = sim.state.slice<{ totalDividends: { minor: number } }>('board').totalDividends.minor;
  expect(Math.abs(sim.equity().minor - start - profit - (injected() - capital) + dividends)).toBeLessThan(100);
});
