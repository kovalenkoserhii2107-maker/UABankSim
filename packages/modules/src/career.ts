/**
 * Кар'єра і кінець каденції.
 *
 * У кар'єрному режимі гравець починає керівником роздрібу: решту напрямів ведуть
 * заступники. Кожне підвищення — довіра ради, перетворена на повноваження.
 */

import {
  ALL_AREAS,
  CoreEvents,
  PRIORITY,
  type Area,
  type SimContext,
  type SimModule,
} from '@uabanksim/core';
import { boardState } from './board.ts';

export const AREA_TITLES: Readonly<Record<Area, string>> = {
  retail: 'Роздріб',
  corporate: 'Корпоративний бізнес',
  treasury: 'Казначейство',
  network: 'Мережа й розвиток',
  risk: 'Ризики та комплаєнс',
  board: 'Відносини з радою',
};

export interface CareerState {
  rank: number;
  readonly ranks: readonly string[];
}

const RANKS = ['Керівник роздрібного бізнесу', 'Заступник голови правління', 'Перший заступник голови', 'Голова правління'] as const;

export function createCareer(): SimModule {
  return {
    id: 'career',
    dependsOn: ['board'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<CareerState>('career', { rank: 0, ranks: RANKS });
      let waiting = false;

      ctx.bus.on(CoreEvents.quarterEnd, () => {
        const board = boardState(ctx);
        if (waiting || state.rank >= RANKS.length - 1 || board.reviews.length < 2 + state.rank * 2) return;
        if (board.confidence < 62 + state.rank * 4) return;
        waiting = true;
        promote(ctx, state, () => (waiting = false));
      }, { priority: PRIORITY.reporting + 1 });
    },
  };
}

function promote(ctx: SimContext, state: CareerState, done: () => void): void {
  const missing = ALL_AREAS.filter((a) => !ctx.state.granted.has(a));
  const last = state.rank === RANKS.length - 2;
  const choices = last ? [] : missing.filter((a) => a === 'corporate' || a === 'network' || a === 'treasury').slice(0, 3);
  ctx.openCase(
    {
      kind: 'promotion',
      area: 'retail',
      from: 'Наглядова рада',
      title: last ? 'Рада пропонує вам очолити банк' : 'Вас підвищують. Який напрям берете?',
      body: last
        ? 'Усі напрями, ризики й розмови з акціонерами — тепер ваші. Разом із відповідальністю за них.'
        : `Нова посада: ${RANKS[state.rank + 1]?.toLowerCase()}. Решту напрямів і далі ведуть колеги.`,
      options: last
        ? [{ id: 'all', label: 'Очолити банк', hint: 'Повний контроль над усіма рішеннями.' }]
        : choices.map((area) => ({ id: area, label: AREA_TITLES[area], hint: 'Рішення напряму переходять до вас.' })),
      deadline: 3,
      fallback: last ? 'all' : (choices[0] as Area),
    },
    (option) => {
      state.rank += 1;
      for (const area of option === 'all' ? ALL_AREAS : [option as Area]) ctx.state.granted.add(area);
      ctx.log(`Нова посада: ${RANKS[state.rank]}`, 'success');
      done();
    },
  );
}

/** Каденція скінчилась: гра підбиває підсумок замість нескінченного бігу. */
export function createTerm(weeks: number): SimModule {
  return {
    id: 'term',
    setup(ctx: SimContext) {
      ctx.state.registerSlice('term', { weeks });
      ctx.bus.on(CoreEvents.weekEnd, () => {
        if (ctx.week + 1 < weeks) return;
        ctx.gameOver({ kind: 'finish', reason: 'horizon', message: 'Ваш контракт добіг кінця. Банк працює.' });
      }, { priority: PRIORITY.reporting + 50 });
    },
  };
}
