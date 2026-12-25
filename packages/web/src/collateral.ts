/**
 * Застава: машина або будинок, поділені на гроші клієнта й гроші банку.
 *
 * Що більша частина клієнта, то спокійніше банкові: її видно ще до цифр.
 */

import type { SecuredProduct } from '@uabanksim/modules';

const SHAPES: Readonly<Record<SecuredProduct, { readonly body: string; readonly details: string }>> = {
  car: {
    body: 'M10 62V48c0-7 5-10 13-12l13-3 15-17c3-3 7-5 12-5h26c6 0 10 2 13 6l13 16c14 2 20 7 20 17v12z',
    details: '<path class="asset__glass" d="M45 33l12-14c2-2 4-3 7-3h8v17zM78 16h11c3 0 6 1 8 4l9 13H78z"/><circle class="asset__wheel" cx="37" cy="62" r="11"/><circle class="asset__wheel" cx="106" cy="62" r="11"/><path class="asset__line" d="M75 34v24M68 42h5"/>',
  },
  home: {
    body: 'M72 4l50 32h-9v38H31V36h-9z',
    details: '<path class="asset__glass" d="M41 42h16v14H41zM87 42h16v14H87zM66 18h12v10H66z"/><path class="asset__door" d="M64 48h16v26H64z"/><path class="asset__line" d="M49 42v14M95 42v14"/>',
  },
};

/** @param down частка ціни, яку вносить клієнт. */
export function asset(product: SecuredProduct, down: number): string {
  const { body, details } = SHAPES[product];
  const clip = `asset-${product}-${Math.round(down * 100)}`;
  const line = 74 - 70 * down;
  // Машину ділимо зліва направо, будинок — знизу вгору.
  const share = product === 'car' ? `<rect width="${(10 + 115 * down).toFixed(1)}" height="80"/>` : `<rect y="${line.toFixed(1)}" width="144" height="80"/>`;
  return `<svg class="asset" viewBox="0 0 144 80" aria-hidden="true"><clipPath id="${clip}">${share}</clipPath><path class="asset__bank" d="${body}"/><path class="asset__client" clip-path="url(#${clip})" d="${body}"/>${details}</svg>`;
}

