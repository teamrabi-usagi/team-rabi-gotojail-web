import { describe, expect, it } from 'vitest';
import { compositionFor } from '../src/shared/v7/engine.js';
import { compositionText, outsBreakdownText, outsProgressText } from '../src/shared/v7/labels.js';

describe('ver7 labels', () => {
  it('shows the flipped outs out of 3', () => {
    expect(outsProgressText(0)).toBe('アウト 0/3');
    expect(outsProgressText(2)).toBe('アウト 2/3');
  });

  it('shows how many of the hand outs are double outs', () => {
    expect(outsBreakdownText({ outs: 3, doubleOuts: 0 })).toBe('アウト3枚');
    expect(outsBreakdownText({ outs: 4, doubleOuts: 1 })).toBe('アウト4枚(うち2アウト1枚)');
  });

  it('writes the whole hand: relief years, the guard and the outs', () => {
    expect(compositionText(compositionFor(1, 0))).toBe('減刑1・2・3年 / 看守1枚 / アウト3枚');
    expect(compositionText(compositionFor(2, 3))).toBe('減刑2・3・4年 / 看守1枚 / アウト4枚(うち2アウト2枚)');
    expect(compositionText(compositionFor(1, 0))).not.toContain('undefined');
  });
});
