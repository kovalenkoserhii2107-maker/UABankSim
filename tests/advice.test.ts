import { describe, expect, it } from 'vitest';
import { SCENARIO_IDS, agreeable, play } from './helpers.ts';

const SEEDS = [11, 12, 13, 14];

describe('порадник', () => {
  it.each(SCENARIO_IDS)('%s: хто слухає порадника, той банк не втратить', (id) => {
    const finished = SEEDS.filter((seed) => play(id, agreeable, { seed }).state.outcome?.kind === 'finish');
    expect(finished.length).toBeGreaterThanOrEqual(3);
  });
});
