/**
 * Проєкти — разові інвестиції з ефектом, що лишається назавжди.
 *
 * Скорочена версія "дерева прокачки" з ТЗ: застосунок, власний процесинг,
 * власна інкасація, генератори. Кожен проєкт коштує грошей одразу, місяці до
 * запуску і щомісяця після — а окупається лише на масштабі.
 */

import {
  ACC,
  CoreEvents,
  PRIORITY,
  credit,
  debit,
  describeMoney,
  mln,
  scale,
  textParam,
  type Money,
  type SimContext,
  type SimModule,
  type SimView,
} from '@uabanksim/core';
import { atPrices, raiseCash, spendable } from './shared.ts';
import { branchCount, hubCount } from './network.ts';

export type ProjectId = 'bureau' | 'app' | 'app-banking' | 'app-diia' | 'app-bonds' | 'processing' | 'cash-service' | 'generators';

export interface ProjectDefinition {
  readonly id: ProjectId;
  readonly title: string;
  readonly effect: string;
  /** Млн грн у цінах 2021 року. */
  readonly cost: number;
  readonly monthlyCost: number;
  readonly weeks: number;
  readonly requires?: ProjectId;
  readonly requiresHub?: true;
  /** Коли технологія чи право з'явились в Україні. */
  readonly availableFrom?: readonly [year: number, month: number];
  /** Вартість рахується за кожне відділення. */
  readonly perBranch?: true;
}

export const PROJECTS: readonly ProjectDefinition[] = [
  { id: 'bureau', title: 'Бюро кредитних історій', cost: 3, monthlyCost: 0.15, weeks: 4,
    effect: 'Відсіює тих, хто вже не платить іншим: дефолтів у роздробі на 22% менше.' },
  { id: 'app', title: 'Мобільний застосунок', cost: 14, monthlyCost: 0.5, weeks: 16,
    effect: 'Баланс і перекази в телефоні. Клієнти приходять і без відділення поруч.' },
  { id: 'app-banking', title: 'Вклади й кредити в застосунку', cost: 22, monthlyCost: 0.8, weeks: 20, requires: 'app',
    effect: 'Продажі без черги: охоплення помітно зростає.' },
  { id: 'app-diia', title: 'Реєстрація через «Дію»', cost: 12, monthlyCost: 0.4, weeks: 12, requires: 'app-banking', availableFrom: [2020, 10],
    effect: 'Рахунок за три хвилини. Найдешевший канал нових клієнтів.' },
  { id: 'app-bonds', title: 'Військові облігації в застосунку', cost: 6, monthlyCost: 0.2, weeks: 6, requires: 'app-banking', availableFrom: [2022, 9],
    effect: 'Комісія з кожного клієнта і довіра: люди тримають гроші у вас, а не йдуть.' },
  { id: 'processing', title: 'Власний процесинг', cost: 55, monthlyCost: 1.6, weeks: 28,
    effect: 'Картка перестає коштувати грошей: обслуговування клієнта дешевшає вп’ятеро. Вигідно від ~150 тис. клієнтів.' },
  { id: 'cash-service', title: 'Власна інкасація', cost: 28, monthlyCost: 0.7, weeks: 14, requiresHub: true,
    effect: 'Броньовані авто замість підрядника: перевезення готівки дешевше на 70%.' },
  { id: 'generators', title: 'Генератори і Starlink', cost: 0.3, monthlyCost: 0.015, weeks: 3, perBranch: true,
    effect: 'Відділення працюють без світла — і забирають клієнтів у тих, хто зачинився.' },
];

export interface ProjectsState {
  readonly done: Set<ProjectId>;
  readonly running: Map<ProjectId, number>;
}

const SLICE = 'projects';

export const projectsState = (view: Pick<SimView, 'state'>): ProjectsState => view.state.slice<ProjectsState>(SLICE);
export const hasProject = (view: Pick<SimView, 'state'>, id: ProjectId): boolean =>
  view.state.hasSlice(SLICE) && projectsState(view).done.has(id);

/** Скільки "точок продажу" заміняє застосунок. */
export function digitalPoints(view: Pick<SimView, 'state'>): number {
  return (
    (hasProject(view, 'app') ? 4 : 0) +
    (hasProject(view, 'app-banking') ? 9 : 0) +
    (hasProject(view, 'app-diia') ? 14 : 0) +
    (hasProject(view, 'app-bonds') ? 3 : 0)
  );
}

export const definitionOf = (id: ProjectId): ProjectDefinition =>
  PROJECTS.find((p) => p.id === id) as ProjectDefinition;

export function projectCost(view: SimView, project: ProjectDefinition): Money {
  return atPrices(view, mln(project.cost * (project.perBranch ? Math.max(1, branchCount(view)) : 1)));
}

function monthlyCost(view: SimView, project: ProjectDefinition): Money {
  return atPrices(view, mln(project.monthlyCost * (project.perBranch ? branchCount(view) : 1)));
}

export function createProjects(initial: readonly ProjectId[] = []): SimModule {
  return {
    id: SLICE,
    dependsOn: ['network'],
    setup(ctx: SimContext) {
      const state = ctx.state.registerSlice<ProjectsState>(SLICE, { done: new Set(initial), running: new Map() });

      ctx.registerCommand({
        type: 'project.start',
        area: 'network',
        check: (params) => {
          const project = definitionOf(textParam(params, 'id') as ProjectId);
          if (!project) return 'Такого проєкту немає';
          if (state.done.has(project.id)) return 'Уже працює';
          if (state.running.has(project.id)) return 'Уже в роботі';
          if (project.requires && !state.done.has(project.requires)) return `Спершу: ${definitionOf(project.requires).title}`;
          if (project.requiresHub && hubCount(ctx) === 0) return 'Потрібна регіональна дирекція з касою перерахунку';
          if (project.availableFrom) {
            const [year, month] = project.availableFrom;
            if (ctx.date.year * 12 + ctx.date.month < year * 12 + month) return `Стане можливим у ${year} році`;
          }
          const cost = projectCost(ctx, project);
          return spendable(ctx).minor < cost.minor ? `Бракує вільних коштів: потрібно ${describeMoney(cost)}` : null;
        },
        run: (params) => {
          const project = definitionOf(textParam(params, 'id') as ProjectId);
          const cost = projectCost(ctx, project);
          raiseCash(ctx, cost);
          ctx.post(`Проєкт «${project.title}»`, debit(ACC.fixedAssets, cost), credit(ACC.nostroNbu, cost));
          state.running.set(project.id, project.weeks);
          ctx.log(`Стартував проєкт «${project.title}», ${project.weeks} тижнів`, 'info');
        },
      });

      ctx.bus.on(CoreEvents.weekBegin, () => {
        for (const [id, weeks] of [...state.running]) {
          if (weeks > 1) {
            state.running.set(id, weeks - 1);
            continue;
          }
          state.running.delete(id);
          state.done.add(id);
          ctx.log(`Проєкт «${definitionOf(id).title}» запущено`, 'success');
        }
      }, { priority: PRIORITY.market });

      ctx.bus.on(CoreEvents.monthEnd, () => {
        for (const id of state.done) {
          const cost = scale(monthlyCost(ctx, definitionOf(id)), 1);
          ctx.post(`Утримання: ${definitionOf(id).title}`, debit(ACC.itCost, cost), credit(ACC.nostroNbu, cost));
        }
      }, { priority: PRIORITY.accrual });
    },
  };
}
