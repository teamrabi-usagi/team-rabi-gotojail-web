import { describe, expect, it } from 'vitest';
import {
  INSERTION_SLOT_COUNT,
  chancePlacementRole,
  forcedPosition,
  insertLuckyCard,
  isAllowedPosition,
  isValidInsertionPosition,
  luckyOwnerSeat,
  luckyRecipientSeat,
} from '../src/shared/rules/luckyPlacement.js';
import type { Card } from '../src/shared/types.js';
import { card, cards, chance } from './cardHelpers.js';

describe('luckyRecipientSeat / luckyOwnerSeat', () => {
  it('wraps around using (seat+1)%n, and is the exact inverse of luckyOwnerSeat', () => {
    for (const n of [2, 3, 4, 5, 6] as const) {
      for (let seat = 0; seat < n; seat++) {
        const recipient = luckyRecipientSeat(seat, n);
        expect(recipient).toBe((seat + 1) % n);
        expect(luckyOwnerSeat(recipient, n)).toBe(seat);
      }
    }
  });

  it('the last seat wraps to seat 0', () => {
    expect(luckyRecipientSeat(4, 5)).toBe(0);
  });
});

describe('forcedPosition', () => {
  it('forces position 0 when the seven cards are all bombs', () => {
    const allBombs: Card[] = cards('bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
    expect(forcedPosition(allBombs)).toBe(0);
  });

  it('is null (free choice) for any hand with at least one safe card', () => {
    const mixed: Card[] = cards('plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
    expect(forcedPosition(mixed)).toBeNull();
  });
});

describe('isValidInsertionPosition / isAllowedPosition', () => {
  const mixed: Card[] = cards('plain', 'plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
  const allBombs: Card[] = cards('bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');

  it('allows 0..7 (INSERTION_SLOT_COUNT slots) for a mixed hand', () => {
    expect(INSERTION_SLOT_COUNT).toBe(8);
    for (let p = 0; p < INSERTION_SLOT_COUNT; p++) {
      expect(isValidInsertionPosition(p)).toBe(true);
      expect(isAllowedPosition(mixed, p)).toBe(true);
    }
    expect(isValidInsertionPosition(-1)).toBe(false);
    expect(isValidInsertionPosition(8)).toBe(false);
    expect(isValidInsertionPosition(1.5)).toBe(false);
  });

  it('only allows position 0 for an all-bomb hand', () => {
    expect(isAllowedPosition(allBombs, 0)).toBe(true);
    for (let p = 1; p < INSERTION_SLOT_COUNT; p++) {
      expect(isAllowedPosition(allBombs, p)).toBe(false);
    }
  });
});

describe('insertLuckyCard', () => {
  it('inserts the lucky card at the given position, growing 7 cards to 8', () => {
    const seven: Card[] = cards('plain', 'plain', 'plain', 'bomb', 'bomb', 'bomb', 'bomb');
    const result = insertLuckyCard(seven, 2);
    expect(result).toEqual([...cards('plain', 'plain'), chance('chance'), ...cards('plain', 'bomb', 'bomb', 'bomb', 'bomb')]);
    expect(result).toHaveLength(8);
    // does not mutate input
    expect(seven).toHaveLength(7);
  });

  it('inserting at position 0 puts the lucky card first', () => {
    const seven: Card[] = cards('plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
    expect(insertLuckyCard(seven, 0)).toEqual([chance('chance'), ...cards('plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb')]);
  });

  it('inserting at position 7 (end) puts the lucky card last', () => {
    const seven: Card[] = cards('plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
    expect(insertLuckyCard(seven, 7)).toEqual([...cards('plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb'), chance('bomb')]);
  });

  it('throws when the position is not allowed (forced-position violation)', () => {
    const allBombs: Card[] = cards('bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
    expect(() => insertLuckyCard(allBombs, 3)).toThrow();
  });

  it('throws for an out-of-range position', () => {
    const seven: Card[] = cards('plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
    expect(() => insertLuckyCard(seven, 8)).toThrow();
    expect(() => insertLuckyCard(seven, -1)).toThrow();
  });
});

describe('chancePlacementRole (ver6: inside the bombs = bomb, right before the bombs = safe)', () => {
  const seven: Card[] = [card('plain', 5), card('plain', 3), card('guard', 1), card('bomb'), card('bomb'), card('bomb'), card('bomb')];

  it('is a real chance while the next card is safe', () => {
    expect([0, 1, 2].map((p) => chancePlacementRole(seven, p))).toEqual(['chance', 'chance', 'chance']);
  });

  it('is a plain safe card between the last safe card and the first bomb', () => {
    expect(chancePlacementRole(seven, 3)).toBe('safe');
  });

  it('is a bomb anywhere after the first bomb (between bombs and at the end)', () => {
    expect([4, 5, 6, 7].map((p) => chancePlacementRole(seven, p))).toEqual(['bomb', 'bomb', 'bomb', 'bomb']);
  });

  it('an all-bomb hand (forced to the front) makes it safe', () => {
    const allBombs: Card[] = cards('bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb');
    expect(insertLuckyCard(allBombs, 0)[0]).toEqual(chance('safe'));
  });

  it('an all-safe hand: before a safe card is a chance, after the last one is safe', () => {
    const allSafe: Card[] = cards('plain', 'plain', 'plain', 'plain', 'plain', 'plain', 'plain');
    expect(chancePlacementRole(allSafe, 6)).toBe('chance');
    expect(chancePlacementRole(allSafe, 7)).toBe('safe');
  });

  it('insertLuckyCard stamps the role on the inserted card', () => {
    expect(insertLuckyCard(seven, 1)[1]).toEqual(chance('chance'));
    expect(insertLuckyCard(seven, 3)[3]).toEqual(chance('safe'));
    expect(insertLuckyCard(seven, 5)[5]).toEqual(chance('bomb'));
  });
});
