/**
 * 1人のプレイヤーの「めくり」進行の純粋ロジック(bust/stop/チャンス効果)。
 * 典拠: docs/RULE_SPEC.md §5 / §7。
 */

import { actsAsBomb, type Card } from '../types.js';

export interface PlayerRoundProgress {
  /** 8枚(7枚のメインカード+チャンス1枚、挿入後)。固定のめくり順。 */
  readonly hand: readonly Card[];
  readonly flippedCount: number;
  readonly busted: boolean;
  readonly bustedAtFlipIndex: number | null;
  readonly stopped: boolean;
  /** 直前にめくったのが(チャンス扱いの)チャンスカードで、まだ効果が消費されていない。 */
  readonly luckyBonusPending: boolean;
}

export function createPlayerRoundProgress(hand: readonly Card[]): PlayerRoundProgress {
  return {
    hand,
    flippedCount: 0,
    busted: false,
    bustedAtFlipIndex: null,
    stopped: false,
    luckyBonusPending: false,
  };
}

export function canFlip(progress: PlayerRoundProgress): boolean {
  return !progress.busted && !progress.stopped && progress.flippedCount < progress.hand.length;
}

export type FlipOutcome = 'safe' | 'bomb';

export interface FlipResult {
  readonly progress: PlayerRoundProgress;
  readonly outcome: FlipOutcome;
  readonly flippedCard: Card;
  /** 直前がチャンスで、この札がセーフだった(刑期を1枚返せる)。 */
  readonly chanceRewarded: boolean;
}

export function flipNext(progress: PlayerRoundProgress): FlipResult {
  if (progress.busted || progress.stopped) {
    throw new Error('flipNext(): player has already busted or stopped');
  }
  if (progress.flippedCount >= progress.hand.length) {
    throw new Error('flipNext(): no cards left to flip');
  }

  const index = progress.flippedCount;
  const card = progress.hand[index] as Card;
  const flippedCount = progress.flippedCount + 1;

  // ボム、またはボムの中に差し込まれたチャンスカード。
  if (actsAsBomb(card)) {
    return {
      progress: {
        ...progress,
        flippedCount,
        busted: true,
        bustedAtFlipIndex: index,
        luckyBonusPending: false,
      },
      outcome: 'bomb',
      flippedCard: card,
      chanceRewarded: false,
    };
  }

  return {
    progress: {
      ...progress,
      flippedCount,
      // チャンス扱いのチャンスカードだけが、次のセーフ札で効果を発揮する(ボムの直前に入れたものはただのセーフ)。
      luckyBonusPending: card.kind === 'lucky' && card.chanceRole === 'chance',
    },
    outcome: 'safe',
    flippedCard: card,
    chanceRewarded: progress.luckyBonusPending,
  };
}

export function stopFlipping(progress: PlayerRoundProgress): PlayerRoundProgress {
  if (progress.busted || progress.stopped) {
    throw new Error('stopFlipping(): player has already busted or stopped');
  }
  return { ...progress, stopped: true, luckyBonusPending: false };
}

/** 残っている(未オープンの)セーフ札の枚数(ボム扱いのチャンスは含まない)。ラウンドの順位付けに使う。 */
export function remainingSafeCount(progress: PlayerRoundProgress): number {
  return progress.hand.slice(progress.flippedCount).filter((c) => !actsAsBomb(c)).length;
}
