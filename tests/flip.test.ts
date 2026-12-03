import { describe, expect, it } from 'vitest';
import {
  canFlip,
  createPlayerRoundProgress,
  flipNext,
  remainingSafeCount,
  stopFlipping,
} from '../src/shared/rules/flip.js';
import type { Card } from '../src/shared/types.js';
import { card, cards, chance } from './cardHelpers.js';

describe('flipNext', () => {
  it('a plain safe card is safe and does not arm the chance effect', () => {
    const progress = createPlayerRoundProgress(cards('plain', 'bomb'));
    const result = flipNext(progress);
    expect(result.outcome).toBe('safe');
    expect(result.flippedCard.kind).toBe('plain');
    expect(result.chanceRewarded).toBe(false);
    expect(result.progress.luckyBonusPending).toBe(false);
    expect(result.progress.flippedCount).toBe(1);
  });

  it('a bomb busts the player and records the flip index', () => {
    const progress = createPlayerRoundProgress(cards('plain', 'bomb'));
    const afterPlain = flipNext(progress).progress;
    const result = flipNext(afterPlain);
    expect(result.outcome).toBe('bomb');
    expect(result.progress.busted).toBe(true);
    expect(result.progress.bustedAtFlipIndex).toBe(1);
    expect(canFlip(result.progress)).toBe(false);
  });

  it('a chance-role card arms the effect, and the next safe flip is rewarded once', () => {
    const hand: readonly Card[] = [chance('chance'), card('plain', 2), card('plain', 1), card('bomb')];
    const afterChance = flipNext(createPlayerRoundProgress(hand));
    expect(afterChance.outcome).toBe('safe');
    expect(afterChance.chanceRewarded).toBe(false);
    expect(afterChance.progress.luckyBonusPending).toBe(true);

    const afterPlain = flipNext(afterChance.progress);
    expect(afterPlain.chanceRewarded).toBe(true);
    expect(afterPlain.progress.luckyBonusPending).toBe(false);

    expect(flipNext(afterPlain.progress).chanceRewarded).toBe(false);
  });

  it('the chance effect is lost if the very next flip is a bomb', () => {
    const afterChance = flipNext(createPlayerRoundProgress([chance('chance'), card('bomb')]));
    const afterBomb = flipNext(afterChance.progress);
    expect(afterBomb.outcome).toBe('bomb');
    expect(afterBomb.chanceRewarded).toBe(false);
  });

  it('a safe-role chance card (just before the bombs) is a plain safe card with no effect', () => {
    const afterChance = flipNext(createPlayerRoundProgress([chance('safe'), card('bomb')]));
    expect(afterChance.outcome).toBe('safe');
    expect(afterChance.progress.luckyBonusPending).toBe(false);
  });

  it('a bomb-role chance card (among the bombs) explodes', () => {
    const result = flipNext(createPlayerRoundProgress([chance('bomb'), card('bomb')]));
    expect(result.outcome).toBe('bomb');
    expect(result.progress.busted).toBe(true);
    expect(result.progress.bustedAtFlipIndex).toBe(0);
  });

  it('throws when flipping after bust', () => {
    const hand: readonly Card[] = cards('bomb');
    const busted = flipNext(createPlayerRoundProgress(hand)).progress;
    expect(() => flipNext(busted)).toThrow();
  });

  it('throws when flipping after stop', () => {
    const hand: readonly Card[] = cards('plain', 'plain');
    const stopped = stopFlipping(createPlayerRoundProgress(hand));
    expect(() => flipNext(stopped)).toThrow();
  });

  it('throws when there are no cards left to flip', () => {
    const hand: readonly Card[] = cards('plain');
    const afterAll = flipNext(createPlayerRoundProgress(hand)).progress;
    expect(() => flipNext(afterAll)).toThrow();
  });
});

describe('stopFlipping', () => {
  it('marks the player as stopped without penalizing already-flipped progress', () => {
    const hand: readonly Card[] = cards('plain', 'plain', 'bomb');
    const afterOne = flipNext(createPlayerRoundProgress(hand)).progress;
    const stopped = stopFlipping(afterOne);
    expect(stopped.stopped).toBe(true);
    expect(stopped.busted).toBe(false);
    expect(stopped.flippedCount).toBe(1);
    expect(canFlip(stopped)).toBe(false);
  });
});

describe('remainingSafeCount', () => {
  it('counts unflipped chance cards as safe unless they are bomb-role', () => {
    expect(remainingSafeCount(createPlayerRoundProgress([card('plain', 1), chance('safe'), card('bomb')]))).toBe(2);
    expect(remainingSafeCount(createPlayerRoundProgress([chance('chance'), card('plain', 1), card('bomb')]))).toBe(2);
    expect(remainingSafeCount(createPlayerRoundProgress([card('plain', 1), card('bomb'), chance('bomb')]))).toBe(1);
  });

  it('counts only unflipped safe-type cards', () => {
    const hand: readonly Card[] = cards('plain', 'plain', 'lucky', 'bomb', 'bomb');
    let progress = createPlayerRoundProgress(hand);
    expect(remainingSafeCount(progress)).toBe(3);

    progress = flipNext(progress).progress; // flips 'plain'
    expect(remainingSafeCount(progress)).toBe(2);
  });

  it('is 0 once all safe cards have been flipped, even if bombs remain unflipped', () => {
    const hand: readonly Card[] = cards('plain', 'bomb', 'bomb');
    const progress = flipNext(createPlayerRoundProgress(hand)).progress;
    expect(remainingSafeCount(progress)).toBe(0);
  });
});
