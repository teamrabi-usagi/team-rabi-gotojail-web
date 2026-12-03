import { describe, expect, it } from 'vitest';
import { createPlayerRoundProgress, flipNext, stopFlipping, type PlayerRoundProgress } from '../src/shared/rules/flip.js';
import {
  competitionRanks,
  decideWinners,
  FINAL_ROUND_MULTIPLIER,
  resolveRound,
  roundMultiplier,
  TOTAL_ROUNDS,
} from '../src/shared/rules/roundResolution.js';
import type { Card } from '../src/shared/types.js';
import { card, chance } from './cardHelpers.js';

/** safe枚のセーフの後にボム2枚が並ぶ手札。 */
function hand(safe: number): Card[] {
  return [...Array.from({ length: safe }, () => card('plain', 1)), card('bomb'), card('bomb')];
}

function flipTimes(cardsInHand: readonly Card[], times: number): PlayerRoundProgress {
  let progress = createPlayerRoundProgress(cardsInHand);
  for (let i = 0; i < times; i++) {
    progress = flipNext(progress).progress;
  }
  return progress;
}

/** 残りremaining枚のセーフを残してやめた生存者。 */
function survivor(remaining: number): PlayerRoundProgress {
  return stopFlipping(flipTimes(hand(remaining + 1), 1));
}

/** セーフを1枚めくったあとボムを引いた人。 */
function busted(): PlayerRoundProgress {
  return flipTimes([card('plain', 1), card('bomb')], 2);
}

describe('roundMultiplier', () => {
  it('is 1 for rounds 1-3 and 3 for the final (4th) round', () => {
    expect([1, 2, 3, 4].map(roundMultiplier)).toEqual([1, 1, 1, FINAL_ROUND_MULTIPLIER]);
    expect(TOTAL_ROUNDS).toBe(4);
    expect(FINAL_ROUND_MULTIPLIER).toBe(3);
  });
});

describe('competitionRanks', () => {
  it('ranks ascending, ties share a rank and skip the next (1,1,3)', () => {
    expect(competitionRanks([2, 0, 0, 5])).toEqual([3, 1, 1, 4]);
    expect(competitionRanks([1, 1, 1])).toEqual([1, 1, 1]);
    expect(competitionRanks([])).toEqual([]);
  });
});

describe('resolveRound', () => {
  it('ranks survivors by fewest remaining safe cards; rank r receives r-1', () => {
    const result = resolveRound(
      [
        { playerId: 'a', progress: survivor(2) },
        { playerId: 'b', progress: survivor(0) },
        { playerId: 'c', progress: survivor(1) },
      ],
      1,
    );
    expect(result.map((r) => [r.playerId, r.rank, r.remainingSafe, r.received])).toEqual([
      ['a', 3, 2, 2],
      ['b', 1, 0, 0],
      ['c', 2, 1, 1],
    ]);
  });

  it('ties share the rank and the next rank is skipped (1,1,3)', () => {
    const result = resolveRound(
      [
        { playerId: 'a', progress: survivor(1) },
        { playerId: 'b', progress: survivor(1) },
        { playerId: 'c', progress: survivor(3) },
        { playerId: 'd', progress: survivor(4) },
      ],
      2,
    );
    expect(result.map((r) => r.rank)).toEqual([1, 1, 3, 4]);
    expect(result.map((r) => r.received)).toEqual([0, 0, 2, 3]);
  });

  it('a busted player receives (players-1) regardless of how many survivors there are', () => {
    const result = resolveRound(
      [
        { playerId: 'a', progress: busted() },
        { playerId: 'b', progress: survivor(3) },
        { playerId: 'c', progress: busted() },
        { playerId: 'd', progress: survivor(0) },
      ],
      1,
    );
    expect(result.map((r) => [r.rank, r.received])).toEqual([
      [null, 3],
      [2, 1],
      [null, 3],
      [1, 0],
    ]);
  });

  it('everyone busted: everyone receives (players-1)', () => {
    const result = resolveRound(
      [
        { playerId: 'a', progress: busted() },
        { playerId: 'b', progress: busted() },
        { playerId: 'c', progress: busted() },
      ],
      3,
    );
    expect(result.map((r) => r.received)).toEqual([2, 2, 2]);
  });

  it('the final round multiplies everything by 3', () => {
    const result = resolveRound(
      [
        { playerId: 'a', progress: survivor(0) },
        { playerId: 'b', progress: survivor(2) },
        { playerId: 'c', progress: busted() },
      ],
      4,
    );
    expect(result.map((r) => r.received)).toEqual([0, 3, 6]);
  });

  it('counts an unflipped chance card as safe, but not a bomb-role one', () => {
    const withSafeChance = stopFlipping(createPlayerRoundProgress([chance('safe'), card('bomb')]));
    const withBombChance = stopFlipping(createPlayerRoundProgress([card('bomb'), chance('bomb')]));
    const result = resolveRound(
      [
        { playerId: 'a', progress: withSafeChance },
        { playerId: 'b', progress: withBombChance },
      ],
      1,
    );
    expect(result.map((r) => [r.remainingSafe, r.rank, r.received])).toEqual([
      [1, 2, 1],
      [0, 1, 0],
    ]);
  });
});

describe('resolveRound: chance placed among the bombs', () => {
  const bombChanceSurvivor = () => stopFlipping(flipTimes([card('plain', 1), card('bomb'), chance('bomb'), card('bomb')], 1));
  const bombChanceBusted = () => flipTimes([card('plain', 1), card('bomb'), chance('bomb')], 2);

  it('gives 1 extra return to a survivor still holding it, never to the busted', () => {
    const result = resolveRound(
      [
        { playerId: 'a', progress: bombChanceSurvivor() },
        { playerId: 'b', progress: bombChanceBusted() },
        { playerId: 'c', progress: survivor(1) },
      ],
      1,
    );
    expect(result.map((r) => [r.rank, r.received, r.bombChanceReturn])).toEqual([
      [1, 0, 1],
      [null, 2, 0],
      [2, 1, 0],
    ]);
  });

  it('is not multiplied in the final round', () => {
    const result = resolveRound(
      [
        { playerId: 'a', progress: survivor(0) },
        // 残りセーフ1枚で2位 -> (2-1)*3 = 3枚受け取り、返すのは1枚のまま。
        { playerId: 'b', progress: stopFlipping(flipTimes([card('plain', 2), card('plain', 1), card('bomb'), chance('bomb')], 1)) },
      ],
      4,
    );
    expect(result.map((r) => [r.received, r.bombChanceReturn])).toEqual([
      [0, 0],
      [3, 1],
    ]);
  });

  it('does not apply to a safe-role chance (all-safe hand, inserted at the end, or right before the bombs)', () => {
    const allSafeEnd = stopFlipping(createPlayerRoundProgress([card('plain', 2), card('plain', 1), chance('safe')]));
    const result = resolveRound([{ playerId: 'a', progress: allSafeEnd }], 1);
    expect(result[0]!.bombChanceReturn).toBe(0);
  });
});

describe('decideWinners', () => {
  it('fewest sentence tokens wins', () => {
    expect(
      decideWinners([
        { playerId: 'a', sentence: 5, finalRoundReceived: 0 },
        { playerId: 'b', sentence: 4, finalRoundReceived: 6 },
      ]),
    ).toEqual(['b']);
  });

  it('a tie is broken by fewer tokens received in the final round (= better final-round rank)', () => {
    expect(
      decideWinners([
        { playerId: 'a', sentence: 7, finalRoundReceived: 3 },
        { playerId: 'b', sentence: 7, finalRoundReceived: 0 },
        { playerId: 'c', sentence: 9, finalRoundReceived: 0 },
      ]),
    ).toEqual(['b']);
  });

  it('still tied after the tiebreak: shared victory', () => {
    expect(
      decideWinners([
        { playerId: 'a', sentence: 7, finalRoundReceived: 3 },
        { playerId: 'b', sentence: 7, finalRoundReceived: 3 },
        { playerId: 'c', sentence: 8, finalRoundReceived: 0 },
      ]),
    ).toEqual(['a', 'b']);
  });
});
