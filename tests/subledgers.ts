import type { Simulation } from '@uabanksim/core';
import { depositsState, treasuryState } from '@uabanksim/modules';

export const depositsTotal = (sim: Simulation, currency: 'UAH' | 'USD'): number =>
  depositsState(sim).cohorts.filter((c) => c.currency === currency).reduce((total, c) => total + c.principal.minor, 0);

export const bondsTotal = (sim: Simulation): number =>
  treasuryState(sim).bonds.reduce((total, b) => total + b.nominal.minor, 0);
