import { describe, expect, it } from 'vitest';
import { SCENARIO_IDS, deputies, nobody, play } from './helpers.ts';

const SEEDS = [11, 12, 13, 14];

describe('складність', () => {
  it.each(SCENARIO_IDS)('%s: обережні заступники доводять банк до кінця', (id) => {
    const finished = SEEDS.filter((seed) => play(id, deputies, { seed }).state.outcome?.kind === 'finish');
    expect(finished.length).toBeGreaterThanOrEqual(3);
  });

  it.each(SCENARIO_IDS)('%s: бездіяльність закінчується поразкою', (id) => {
    const lost = SEEDS.filter((seed) => play(id, nobody, { seed }).state.outcome?.kind === 'defeat');
    expect(lost.length).toBeGreaterThanOrEqual(3);
  });
});
