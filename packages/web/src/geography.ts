/**
 * Спрощена карта України: шість областей гри великими гранями.
 *
 * Координати — довгота й широта, округлені й записані вручну. Спільні межі —
 * окремі ламані, які беруть обидва сусіди, тому між областями немає щілин.
 */

import type { RegionId } from '@uabanksim/modules';

type Point = readonly [longitude: number, latitude: number];

export const MAP_WIDTH = 1000;
export const MAP_HEIGHT = 670;
const SCALE = 80.5;
/** Градус довготи на широті України коротший за градус широти. */
const project = ([longitude, latitude]: Point): readonly [x: number, y: number] => [
  (longitude - 21.9) * 0.665 * SCALE + 12,
  (52.55 - latitude) * SCALE + 8,
];

const back = (line: readonly Point[]): readonly Point[] => [...line].reverse();

// --- Межі між областями ---------------------------------------------------------

const WEST_ZHYTOMYR: readonly Point[] = [[27.2, 51.62], [27.55, 51.05], [27.2, 50.55], [27.3, 50.2], [27.9, 49.75]];
const WEST_CENTER: readonly Point[] = [[27.9, 49.75], [27.72, 49.2], [27.35, 48.75], [27.4, 48.42]];
const ZHYTOMYR_KYIV: readonly Point[] = [[29.3, 51.38], [29.2, 50.8], [29.62, 50.4], [29.3, 49.9]];
const ZHYTOMYR_CENTER: readonly Point[] = [[29.3, 49.9], [28.9, 49.62], [28.4, 49.72], [27.9, 49.75]];
const KYIV_CHERNIHIV: readonly Point[] = [[30.55, 51.28], [30.55, 51.0], [31.25, 50.78], [31.9, 50.42]];
const KYIV_CENTER: readonly Point[] = [[31.9, 50.42], [32.1, 50.2], [31.75, 49.9], [31.3, 49.85], [30.9, 49.48], [30.4, 49.3], [29.9, 49.2], [29.6, 49.55], [29.3, 49.9]];
const NORTH_CENTER: readonly Point[] = [[31.9, 50.42], [32.7, 50.4], [33.2, 50.55], [33.9, 50.28], [34.45, 50.18], [34.95, 50.12]];
const NORTH_EAST: readonly Point[] = [[34.95, 50.12], [35.25, 50.32], [35.5, 50.44]];
const CENTER_EAST: readonly Point[] = [[34.95, 50.12], [35.15, 49.75], [35.4, 49.3], [34.9, 49.12], [34.3, 48.95], [33.85, 48.85], [33.6, 48.45], [33.3, 48.15], [33.3, 47.85]];
const CENTER_SOUTH: readonly Point[] = [[33.3, 47.85], [32.6, 47.75], [32.0, 47.95], [31.3, 48.12], [30.9, 48.2], [30.2, 48.2], [29.7, 48.15], [29.2, 47.85]];
const EAST_SOUTH: readonly Point[] = [[33.3, 47.85], [33.55, 47.5], [34.0, 47.52], [34.6, 47.62], [34.95, 47.95], [35.4, 48.1], [35.95, 48.02], [36.6, 47.85], [36.95, 47.4], [37.1, 46.88]];

// --- Державний кордон і узбережжя -------------------------------------------------

const BORDER_WEST: readonly Point[] = [
  [27.4, 48.42], [26.65, 48.25], [26.2, 47.98], [25.3, 47.92], [24.9, 47.72], [24.55, 47.95], [23.2, 48.08], [22.9, 48.02], [22.15, 48.4],
  [22.55, 49.08], [22.88, 49.02], [22.7, 49.55], [23.2, 50.05], [23.7, 50.4], [24.1, 50.85], [23.95, 51.25], [23.6, 51.55], [24.4, 51.88],
  [25.3, 51.93], [26.4, 51.85], [27.2, 51.62],
];
const BORDER_ZHYTOMYR: readonly Point[] = [[27.2, 51.62], [27.7, 51.48], [28.3, 51.6], [28.8, 51.5], [29.3, 51.38]];
const BORDER_KYIV: readonly Point[] = [[29.3, 51.38], [30.0, 51.48], [30.55, 51.28]];
const BORDER_NORTH: readonly Point[] = [
  [30.55, 51.28], [30.65, 51.75], [31.2, 52.08], [31.8, 52.1], [32.35, 52.32], [33.2, 52.37], [33.8, 52.33], [34.1, 51.95], [34.4, 51.72],
  [34.1, 51.62], [34.3, 51.25], [35.05, 51.2], [35.15, 50.95], [35.45, 50.65], [35.5, 50.44],
];
const BORDER_EAST: readonly Point[] = [
  [35.5, 50.44], [36.1, 50.42], [36.6, 50.22], [37.45, 50.43], [38.0, 49.92], [38.35, 50.05], [38.95, 49.82], [39.25, 49.88], [39.8, 49.56],
  [40.12, 49.58], [40.15, 49.25], [39.75, 49.02], [40.0, 48.85], [39.8, 48.58], [39.9, 48.28], [39.85, 47.85], [38.9, 47.85], [38.3, 47.58],
  [38.22, 47.1], [37.55, 47.07], [37.1, 46.88],
];
const COAST: readonly Point[] = [
  [37.1, 46.88], [36.75, 46.75], [35.95, 46.65], [35.35, 46.35], [35.0, 46.15], [34.8, 46.17], [34.6, 46.0], [34.85, 45.75], [35.3, 45.35],
  [35.9, 45.45], [36.6, 45.42], [36.45, 45.08], [35.85, 45.0], [35.4, 45.03], [35.0, 44.84], [34.45, 44.7], [34.15, 44.44], [33.75, 44.4],
  [33.4, 44.58], [33.6, 44.92], [33.35, 45.18], [32.9, 45.34], [32.5, 45.36], [32.9, 45.65], [33.55, 45.88], [33.6, 46.14], [33.15, 46.12],
  [32.5, 46.07], [31.95, 46.25], [31.6, 46.3], [31.9, 46.5], [31.4, 46.62], [30.8, 46.55], [30.65, 46.3], [30.15, 45.88], [29.75, 45.6],
  [29.68, 45.22], [29.2, 45.4], [28.75, 45.24], [28.25, 45.45], [28.55, 45.55], [28.95, 46.0], [28.98, 46.45], [29.6, 46.38], [30.1, 46.42],
  [29.9, 46.82], [29.55, 47.3], [29.2, 47.45], [29.2, 47.85],
];
const BORDER_CENTER: readonly Point[] = [[29.2, 47.85], [28.8, 48.1], [28.3, 48.18], [27.8, 48.4], [27.4, 48.42]];

const join = (...lines: readonly (readonly Point[])[]): string => `M${lines.flatMap((line) => line).map((p) => project(p).map((v) => v.toFixed(1)).join(' ')).join('L')}Z`;

export const REGION_PATHS: Readonly<Record<RegionId, string>> = {
  west: join(BORDER_WEST, WEST_ZHYTOMYR, WEST_CENTER),
  north: join(BORDER_ZHYTOMYR, ZHYTOMYR_KYIV, ZHYTOMYR_CENTER, back(WEST_ZHYTOMYR)) + join(BORDER_NORTH, back(NORTH_EAST), back(NORTH_CENTER), back(KYIV_CHERNIHIV)),
  kyiv: join(BORDER_KYIV, KYIV_CHERNIHIV, KYIV_CENTER, back(ZHYTOMYR_KYIV)),
  center: join(back(ZHYTOMYR_CENTER), back(KYIV_CENTER), NORTH_CENTER, CENTER_EAST, CENTER_SOUTH, BORDER_CENTER, back(WEST_CENTER)),
  east: join(NORTH_EAST, BORDER_EAST, back(EAST_SOUTH), back(CENTER_EAST)),
  south: join(EAST_SOUTH, COAST, back(CENTER_SOUTH)),
};

const RIVER: readonly Point[] = [
  [30.55, 51.28], [30.55, 50.8], [30.62, 50.4], [31.2, 49.95], [31.6, 49.6], [32.2, 49.32], [33.0, 49.12], [33.7, 48.88], [34.4, 48.6], [35.05, 48.48],
  [35.15, 47.95], [34.85, 47.5], [34.2, 47.4], [33.6, 46.95], [33.2, 46.75], [32.6, 46.62], [32.0, 46.5],
];
export const RIVER_PATH = `M${RIVER.map((p) => project(p).map((v) => v.toFixed(1)).join(' ')).join('L')}`;

/** Де стоїть позначка області, у частках ширини й висоти карти. */
const anchor = (point: Point): readonly [left: number, top: number] => {
  const [x, y] = project(point);
  return [x / MAP_WIDTH, y / MAP_HEIGHT];
};
export const REGION_ANCHORS: Readonly<Record<RegionId, readonly [left: number, top: number]>> = {
  west: anchor([25.2, 49.55]),
  north: anchor([33.5, 51.5]),
  kyiv: anchor([30.2, 50.35]),
  center: anchor([32.0, 48.95]),
  south: anchor([32.3, 47.15]),
  east: anchor([37.2, 48.75]),
};
