/** Гільйошна розетка, як на банкноті: кілька епітрохоїд, накладених одна на одну. */

function curve(radius: number, petals: number, depth: number, turn: number): string {
  const steps = petals * 28;
  const points: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = (i / steps) * Math.PI * 2;
    const r = radius * (1 + depth * Math.cos(petals * t + turn));
    const wobble = radius * depth * 0.55 * Math.sin(petals * t * 2 + turn);
    points.push(`${(Math.cos(t) * r - Math.sin(t) * wobble).toFixed(1)},${(Math.sin(t) * r + Math.cos(t) * wobble).toFixed(1)}`);
  }
  return `<polygon points="${points.join(' ')}"/>`;
}

export function rosette(): string {
  const ring = (radius: number, petals: number, depth: number, copies: number, className: string): string =>
    `<g class="${className}">${Array.from({ length: copies }, (_, i) => curve(radius, petals, depth, (i / copies) * Math.PI * 2)).join('')}</g>`;
  return `<svg class="rosette" viewBox="-200 -200 400 400" aria-hidden="true">
    ${ring(168, 24, 0.09, 8, 'ring ring--outer')}${ring(128, 18, 0.14, 8, 'ring ring--middle')}${ring(84, 12, 0.24, 9, 'ring ring--inner')}
    <circle r="50"/><text y="25" text-anchor="middle">₴</text></svg>`;
}
