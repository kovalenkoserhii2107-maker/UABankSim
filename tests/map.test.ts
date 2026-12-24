import { describe, expect, it } from 'vitest';
import { REGIONS } from '@uabanksim/modules';
import { CITIES, REGION_PATHS, cityAt } from '../packages/web/src/geography.ts';

describe('карта', () => {
  it('кожне місто лежить у своїй області', () => {
    for (const region of REGIONS) {
      const outlines = REGION_PATHS[region.id].split('M').filter(Boolean).map((part) => part.replace('Z', '').split('L').map((p) => p.split(' ').map(Number) as [number, number]));
      for (const [name, at] of CITIES[region.id]) {
        const [x, y] = cityAt(at);
        const inside = outlines.some((points) =>
          points.reduce((odd, [x1, y1], i) => {
            const [x2, y2] = points[(i + 1) % points.length] as [number, number];
            return y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !odd : odd;
          }, false),
        );
        expect(inside, `${name}: ${region.title}`).toBe(true);
      }
    }
  });
});
