/** Обличчя команди й гостей: одні й ті самі люди, намальовані з простих частин. */

import type { Area } from '@uabanksim/core';
import type { Tone } from './text.ts';

interface Look {
  readonly skin: string;
  readonly hair: string;
  /** Зачіска: коротка, довга, каре, пучок, лисина, кучері. */
  readonly cut: 'short' | 'long' | 'bob' | 'bun' | 'bald' | 'curly';
  readonly coat: string;
  readonly back: string;
  readonly extra?: 'glasses' | 'beard' | 'headset' | 'cap' | 'earrings' | 'moustache' | 'shades';
  readonly collar?: 'tie' | 'open';
}

const LOOKS = {
  retail: { skin: '#f3c9a8', hair: '#6b3a22', cut: 'bob', coat: '#b8407f', back: '#f6c9df', extra: 'earrings', collar: 'open' },
  corporate: { skin: '#e7b48e', hair: '#2f2422', cut: 'short', coat: '#26324a', back: '#f2cf8c', extra: 'beard', collar: 'tie' },
  treasury: { skin: '#f7d8bf', hair: '#c98f3c', cut: 'short', coat: '#2f6f9f', back: '#bfe0f2', extra: 'glasses', collar: 'tie' },
  network: { skin: '#f3c9a8', hair: '#a34a28', cut: 'curly', coat: '#3e8a6b', back: '#cfe9c9', collar: 'open' },
  risk: { skin: '#f7d8bf', hair: '#35272d', cut: 'bun', coat: '#4b3a78', back: '#d8cdf0', extra: 'glasses', collar: 'open' },
  board: { skin: '#f0c6a6', hair: '#bdb4bd', cut: 'short', coat: '#5b1b52', back: '#efc7e4', extra: 'moustache', collar: 'tie' },
  press: { skin: '#e7b48e', hair: '#d9a441', cut: 'long', coat: '#c9524a', back: '#ffd9b8', collar: 'open' },
  guard: { skin: '#e7b48e', hair: '#2f2422', cut: 'short', coat: '#33303f', back: '#c4cbe0', extra: 'cap', collar: 'open' },
  calls: { skin: '#f3c9a8', hair: '#4a2c20', cut: 'long', coat: '#2f8a92', back: '#c5ebe6', extra: 'headset', collar: 'open' },
  inspector: { skin: '#f0c6a6', hair: '#6d6470', cut: 'bald', coat: '#26324a', back: '#cfd6e4', extra: 'glasses', collar: 'tie' },
  insider: { skin: '#e7b48e', hair: '#2f2422', cut: 'short', coat: '#14101a', back: '#b7a8a0', extra: 'shades', collar: 'tie' },
  fund: { skin: '#f7d8bf', hair: '#8a5a2c', cut: 'bun', coat: '#75603a', back: '#ecdcb6', extra: 'earrings', collar: 'open' },
  merchant: { skin: '#f0c6a6', hair: '#8a3a22', cut: 'bun', coat: '#a8452f', back: '#f6dfb4', extra: 'earrings', collar: 'open' },
  member1: { skin: '#f7d8bf', hair: '#d9d2d9', cut: 'bob', coat: '#6d2262', back: '#e9d3e5', extra: 'glasses', collar: 'open' },
  member2: { skin: '#e7b48e', hair: '#3a2722', cut: 'bald', coat: '#33303f', back: '#d9dfeb', extra: 'beard', collar: 'tie' },
  member3: { skin: '#f3c9a8', hair: '#7a3f22', cut: 'long', coat: '#2f6f9f', back: '#cfe6f2', extra: 'earrings', collar: 'open' },
  member4: { skin: '#f0c6a6', hair: '#4a3a34', cut: 'curly', coat: '#3e8a6b', back: '#d6ecd2', extra: 'glasses', collar: 'tie' },
  bossKasa: { skin: '#f0c6a6', hair: '#a9a0ab', cut: 'bun', coat: '#1f4f8f', back: '#c9dcf2', extra: 'glasses', collar: 'open' },
  bossAlpen: { skin: '#f7d8bf', hair: '#d9b36a', cut: 'short', coat: '#0b6270', back: '#c5ebe6', extra: 'glasses', collar: 'tie' },
  bossForsazh: { skin: '#e7b48e', hair: '#2f2422', cut: 'curly', coat: '#cf4420', back: '#ffd9b8', extra: 'shades', collar: 'open' },
  bossPixel: { skin: '#f3c9a8', hair: '#4a2c20', cut: 'short', coat: '#33303f', back: '#d3cff0', extra: 'headset', collar: 'open' },
  bossChumak: { skin: '#e7b48e', hair: '#6d6470', cut: 'bald', coat: '#4b7d2a', back: '#e3ecc4', extra: 'moustache', collar: 'open' },
  bossPromin: { skin: '#f0c6a6', hair: '#3a2722', cut: 'short', coat: '#14101a', back: '#f2cf8c', extra: 'beard', collar: 'tie' },
} as const satisfies Readonly<Record<string, Look>>;
export type Person = keyof typeof LOOKS;

const HAIR: Readonly<Record<Look['cut'], readonly [behind: string, front: string]>> = {
  short: ['', 'M29 38c-3-18 8-25 21-25s25 7 21 25c-2-7-4-11-8-13-9 3-19 3-27 0-4 3-6 7-7 13z'],
  long: ['M27 74c-5-14-3-28-1-38 2-17 13-24 24-24s22 7 24 24c2 10 4 24-1 38z', 'M30 38c1-15 9-20 20-20s19 5 20 20c-6-3-14-7-18-14-4 7-13 12-22 14z'],
  bob: ['M25 58c-3-10-1-18 0-24 2-15 13-22 25-22s23 7 25 22c1 6 3 14 0 24z', 'M30 40c0-14 8-21 20-21s20 7 20 21c-4-8-8-11-12-13-8 5-18 7-28 13z'],
  bun: ['M50 0a10 9 0 1 1 0 18a10 9 0 1 1 0-18z', 'M29 38c-2-17 8-25 21-25s23 8 21 25c-4-9-11-14-21-14s-17 5-21 14z'],
  bald: ['', 'M29 42c-3-6-2-12 0-16 0 6 1 9 3 11zM71 42c3-6 2-12 0-16 0 6-1 9-3 11z'],
  curly: ['', 'M28 40c-7-4-6-12-1-14-2-8 5-13 11-11 4-7 15-7 19-1 7-3 14 3 13 10 6 3 5 12 1 16-1-6-3-10-7-12-9 3-20 3-29 0-4 3-6 7-7 12z'],
};

const EXTRAS: Readonly<Record<NonNullable<Look['extra']>, (look: Look) => string>> = {
  glasses: () => '<g fill="#ffffff55" stroke="#3a2c40" stroke-width="1.8"><rect x="34" y="37" width="13" height="10" rx="4"/><rect x="53" y="37" width="13" height="10" rx="4"/><path d="M47 41h6"/></g>',
  shades: () => '<path fill="#14101a" d="M32 37h36v5c0 4-3 6-7 6-5 0-8-3-9-7h-4c-1 4-4 7-9 7-4 0-7-2-7-6z"/>',
  beard: (l) => `<path fill="${l.hair}" d="M30 46c2 3 5 5 8 6 6-4 18-4 24 0 3-1 6-3 8-6 1 14-7 24-20 24s-21-10-20-24z"/><path fill="${l.skin}" d="M42 55h16c-2 5-14 5-16 0z"/>`,
  moustache: (l) => `<path fill="${l.hair}" d="M39 55c3-5 8-5 11-3 3-2 8-2 11 3-4 2-8 2-11 0-3 2-7 2-11 0z"/>`,
  headset: () => '<path fill="none" stroke="#33303f" stroke-width="3.5" d="M29 44c-3-38 45-38 42 0"/><rect x="25" y="39" width="7" height="13" rx="3" fill="#33303f"/><rect x="68" y="39" width="7" height="13" rx="3" fill="#33303f"/><path fill="none" stroke="#33303f" stroke-width="2" d="M71 52c0 7-6 9-13 9"/>',
  cap: () => '<path fill="#33303f" d="M27 32c0-15 10-20 23-20s23 5 23 20z"/><path fill="#1c1a26" d="M26 31h48c4 3 4 6 0 6-14-4-34-4-48 0-4 0-4-3 0-6z"/><path fill="#f0b64f" d="M46 19h8v6l-4 3-4-3z"/>',
  earrings: () => '<circle cx="29" cy="52" r="2.4" fill="#f0b64f"/><circle cx="71" cy="52" r="2.4" fill="#f0b64f"/>',
};

const MOUTH: Readonly<Record<Tone, string>> = { good: 'M42 57q8 8 16 0', plain: 'M43 58h14', warn: 'M43 60q7 -4 14 0', bad: 'M42 62q8 -8 16 0' };
const BROWS: Readonly<Record<Tone, string>> = { good: 'M35 34q5-3 10 0M55 34q5-3 10 0', plain: 'M35 34h10M55 34h10', warn: 'M35 35l10-2M55 33l10 2', bad: 'M35 36l10-5M55 31l10 5' };

/** Погруддя в колі; вираз обличчя — за станом справ. */
export function portrait(who: Person, mood: Tone = 'plain', className = ''): string {
  const look: Look = LOOKS[who];
  const [behind, front] = HAIR[look.cut];
  return `<svg class="portrait ${className}" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" fill="${look.back}"/>
    ${behind ? `<path fill="${look.hair}" d="${behind}"/>` : ''}<path fill="${look.coat}" d="M10 104c0-20 14-27 30-29h20c16 2 30 9 30 29z"/><path fill="${look.skin}" d="M41 60h18v14c0 8-18 8-18 0z"/><path fill="#00000022" d="M41 66c5 5 13 5 18 0v4c-5 4-13 4-18 0z"/>
    ${look.collar === 'tie' ? '<path fill="#fff" d="M40 73l10 12 10-12 5 4-9 17H44l-9-17z"/><path fill="#c9524a" d="M47 84h6l3 20H44z"/>' : '<path fill="#fff" d="M40 73l10 14 10-14 4 3-14 22-14-22z"/>'}
    <circle cx="29" cy="45" r="5" fill="${look.skin}"/><circle cx="71" cy="45" r="5" fill="${look.skin}"/><path fill="${look.skin}" d="M29 38c0-16 9-22 21-22s21 6 21 22c0 18-8 30-21 30S29 56 29 38z"/>
    <path fill="none" stroke="#3a2c40" stroke-width="2.2" stroke-linecap="round" d="${BROWS[mood]}"/><circle cx="40.5" cy="42" r="2.5" fill="#2a1a24"/><circle cx="59.5" cy="42" r="2.5" fill="#2a1a24"/><path fill="none" stroke="#00000033" stroke-width="2" stroke-linecap="round" d="M50 44v7h-3"/>
    ${look.extra && look.extra !== 'glasses' && look.extra !== 'shades' ? EXTRAS[look.extra](look) : ''}<path fill="none" stroke="#7a2f3a" stroke-width="2.4" stroke-linecap="round" d="${MOUTH[mood]}"/>
    ${look.extra === 'cap' ? '' : `<path fill="${look.hair}" d="${front}"/>`}${look.extra === 'glasses' || look.extra === 'shades' ? EXTRAS[look.extra](look) : ''}${look.extra === 'headset' ? EXTRAS.headset(look) : ''}</svg>`;
}

const SENDERS: Readonly<Record<string, Person>> = {
  smear: 'press', cyber: 'guard', fraud: 'calls', sponsorship: 'press', poaching: 'network', 'rival-collapse': 'fund', 'rival-promo': 'press', takeover: 'inspector', merger: 'guard', 'housing-program': 'member4', refinance: 'press', invasion: 'guard',
  'chain-tender': 'merchant', 'chain-renewal': 'merchant', miscoding: 'risk', chargeback: 'calls',
  inspection: 'inspector', promotion: 'board', restructuring: 'risk', 'credit-committee': 'corporate', 'directed-loan': 'insider', payroll: 'corporate', dividends: 'board',
};
export const sender = (kind: string): Person => SENDERS[kind] ?? 'board';
export const head = (area: Area): Person => area;

/** Рада за столом: чим вища довіра, тим більше усміхнених. */
export function boardTable(confidence: number): string {
  const members: readonly Person[] = ['member1', 'member2', 'board', 'member3', 'member4'];
  // Перші змінюють думку крайні, голова ради — останнім.
  const order = [2, 3, 1, 4, 0];
  const mood = (seat: number): Tone => {
    const step = order.indexOf(seat) * 20;
    return confidence >= step + 15 ? 'good' : confidence >= step ? 'plain' : 'bad';
  };
  return `<div class="board-table" aria-hidden="true">${members.map((m, i) => portrait(m, mood(i))).join('')}<i></i></div>`;
}
