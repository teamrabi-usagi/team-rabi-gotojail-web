import { describe, expect, it } from 'vitest';
import type { V7Card } from '../src/shared/v7/engine.js';
import { flippedOutNames, flippedOutsText, outsBreakdownText } from '../src/shared/v7/labels.js';

const out = (art: number): V7Card => ({ kind: 'out', art });

describe('ver7 labels', () => {
  it('lists the flipped out kinds in flip order, skipping relief/guard and face-down cards', () => {
    const cards: (V7Card | null)[] = [out(2), { kind: 'relief', years: 3 }, null, out(1), { kind: 'guard' }];
    expect(flippedOutNames(cards, [3, 1, 0, 4])).toEqual(['警報', '番犬']);
    expect(flippedOutsText(cards, [3, 1, 0, 4])).toBe('めくったアウト：警報・番犬');
  });

  it('says なし before any out is flipped, and never prints undefined', () => {
    const text = flippedOutsText([null, { kind: 'relief', years: 1 }], [1]);
    expect(text).toBe('めくったアウト：なし');
    expect(text).not.toContain('undefined');
  });

  it('splits the hand outs into the base 4 and the received ones', () => {
    expect(outsBreakdownText(4)).toBe('アウト4枚(基本4＋もらった0)');
    expect(outsBreakdownText(6)).toBe('アウト6枚(基本4＋もらった2)');
    expect(outsBreakdownText(3)).toBe('アウト3枚(基本3＋もらった0)');
  });
});
