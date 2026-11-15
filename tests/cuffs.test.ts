import { describe, expect, it } from 'vitest';
import {
  applyReleaseDraw,
  buildReleaseDeck,
  createInitialCuffs,
  cuffLocationsFor,
  RELEASE_CARDS_PER_LOCATION,
  type ReleaseDeckState,
} from '../src/shared/rules/cuffs.js';
import {
  autoFlipExpiredReleaseCards,
  createGameState,
  finishRoundIfReady,
  flipCard,
  flipReleaseCard,
  respondToGuardEvent,
  stop,
  submitLuckyPlacement,
} from '../src/shared/game/engine.js';
import { forcedPosition } from '../src/shared/rules/luckyPlacement.js';
import { toPublicGameState } from '../src/shared/game/publicState.js';
import { normalizeRuleOptions, type RuleOptions } from '../src/shared/types.js';
import { JUDGE_PAUSE_MS, RELEASE_FLIP_TIMEOUT_MS, RELEASE_REVEAL_PAUSE_MS, type GameState } from '../src/shared/game/state.js';
import { cards } from './cardHelpers.js';
import { seededRng } from './rng.js';

const BASE: RuleOptions = { ruleset: 'cuffs', chanceCards: false, fiveCuffs: false };
const WITH_CHANCE: RuleOptions = { ruleset: 'cuffs', chanceCards: true, fiveCuffs: false };
const FIVE: RuleOptions = { ruleset: 'cuffs', chanceCards: false, fiveCuffs: true };

function makePlayerIds(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `p${i}`);
}

function deckOf(drawPile: ReleaseDeckState['drawPile'], discardPile: ReleaseDeckState['discardPile'] = []): ReleaseDeckState {
  return { drawPile, discardPile };
}

describe('normalizeRuleOptions', () => {
  it('falls back to classic for missing or unknown input', () => {
    expect(normalizeRuleOptions(undefined).ruleset).toBe('classic');
    expect(normalizeRuleOptions({ ruleset: 'nope' }).ruleset).toBe('classic');
  });

  it('keeps cuffs options and coerces flags to booleans', () => {
    expect(normalizeRuleOptions({ ruleset: 'cuffs', chanceCards: 'yes', fiveCuffs: true })).toEqual({
      ruleset: 'cuffs',
      chanceCards: false,
      fiveCuffs: true,
    });
  });
});

describe('release deck', () => {
  it('has 4 locations x 4 = 16 cards by default and adds 4 neck cards with five cuffs', () => {
    const base = buildReleaseDeck(false, seededRng(1));
    expect(base.drawPile).toHaveLength(16);
    expect(base.drawPile).not.toContain('neck');

    const five = buildReleaseDeck(true, seededRng(1));
    expect(five.drawPile).toHaveLength(20);
    expect(five.drawPile.filter((c) => c === 'neck')).toHaveLength(RELEASE_CARDS_PER_LOCATION);
    expect(cuffLocationsFor(true)).toHaveLength(5);
  });
});

describe('applyReleaseDraw', () => {
  const rng = seededRng(2);

  it('unlocks the drawn location if it is still locked, and keeps the card out of the deck', () => {
    const r = applyReleaseDraw(createInitialCuffs(false), deckOf(['rightArm', 'leftArm']), true, rng);
    expect(r.outcome).toBe('unlocked');
    expect(r.cuffs.locked).not.toContain('rightArm');
    expect(r.deck).toEqual({ drawPile: ['leftArm'], discardPile: [] });
  });

  it('holds a duplicate at round end, then exchanges two duplicates for any locked location', () => {
    const cuffs = { locked: ['leftLeg', 'leftArm'] as const, held: [] };
    const first = applyReleaseDraw({ ...cuffs, locked: [...cuffs.locked] }, deckOf(['rightArm', 'rightLeg', 'leftArm']), true, rng);
    expect(first.outcome).toBe('held');
    expect(first.cuffs.held).toEqual(['rightArm']);
    expect(first.exchangedFor).toBeNull();

    const second = applyReleaseDraw(first.cuffs, first.deck, true, rng);
    expect(second.outcome).toBe('held');
    expect(second.cuffs.held).toEqual([]);
    // 山札に残っているのはleftArmだけなので、自然に引けないleftLegを交換で外す。
    expect(second.exchangedFor).toBe('leftLeg');
    expect(second.cuffs.locked).toEqual(['leftArm']);
    expect(second.deck.discardPile).toEqual(['rightArm', 'rightLeg']);
  });

  it('discards a duplicate drawn via a chance card instead of holding it', () => {
    const r = applyReleaseDraw({ locked: ['leftArm'], held: [] }, deckOf(['rightArm']), false, rng);
    expect(r.outcome).toBe('discarded');
    expect(r.cuffs.held).toEqual([]);
    expect(r.deck.discardPile).toEqual(['rightArm']);
  });

  it('reshuffles the discard pile when the draw pile is empty', () => {
    const r = applyReleaseDraw({ locked: ['leftArm'], held: [] }, deckOf([], ['leftArm']), true, rng);
    expect(r.outcome).toBe('unlocked');
    expect(r.cuffs.locked).toEqual([]);
  });

  it('unlocks a location directly when both the draw pile and discard pile are empty', () => {
    const r = applyReleaseDraw({ locked: ['leftArm', 'rightArm'], held: [] }, deckOf([]), true, rng);
    expect(r.outcome).toBe('deckEmpty');
    expect(r.cuffs.locked).toHaveLength(1);
  });
});

describe('cuffs game setup', () => {
  it('skips the chance-card placement in the base rules and starts the round right away', () => {
    const state = createGameState(makePlayerIds(3), seededRng(3), BASE, 1000);
    expect(state.phase).toBe('round_active');
    expect(state.roundEndsAt).toBe(1000 + state.roundTimerSeconds * 1000);
    expect(state.pot).toBe(0);
    for (const id of state.playerOrder) {
      const p = state.players[id]!;
      expect(p.hand).toHaveLength(7);
      expect(p.hand!.some((c) => c.kind === 'lucky')).toBe(false);
      expect(p.cuffs!.locked).toEqual(['rightLeg', 'leftLeg', 'rightArm', 'leftArm']);
    }
    const pub = toPublicGameState(state);
    expect(pub.totalRounds).toBeNull();
    expect(pub.releaseDeck).toEqual({ drawPile: 16, discardPile: 0 });
  });

  it('uses five cuffs including the neck with option B', () => {
    const state = createGameState(makePlayerIds(2), seededRng(4), FIVE, 0);
    expect(state.players.p0!.cuffs!.locked).toContain('neck');
    expect(state.releaseDeck!.drawPile).toHaveLength(20);
  });

  it('keeps the chance-card placement step with option A', () => {
    const state = createGameState(makePlayerIds(3), seededRng(5), WITH_CHANCE, 0);
    expect(state.phase).toBe('round_setup');
    expect(state.players.p0!.hand).toBeNull();
  });
});

/** 手札を差し替えて、①②の判定を決定的に検証する。 */
function rigHands(state: GameState, hands: Record<string, ReturnType<typeof cards>>): void {
  for (const [id, hand] of Object.entries(hands)) {
    const p = state.players[id]!;
    p.mainSeven = hand;
    p.hand = hand;
    p.progress = { hand, flippedCount: 0, busted: false, bustedAtFlipIndex: null, stopped: false, luckyBonusPending: false, weightedSafeCount: 0 };
  }
}

describe('cuffs round end', () => {
  it('waits for the "fewest remaining" / "most discarded" survivors to flip a release card each, excluding busted players', () => {
    const rng = seededRng(6);
    const state = createGameState(makePlayerIds(3), rng, BASE, 0);
    rigHands(state, {
      // p0: 5枚捨てて残り0 -> ①と②の両方(めくるのは1枚だけ)
      p0: cards('plain', 'plain', 'plain', 'plain', 'plain', 'bomb', 'bomb'),
      // p1: 1枚だけ捨てて停止、残り3 -> どちらでもない
      p1: cards('plain', 'plain', 'plain', 'plain', 'bomb', 'bomb', 'bomb'),
      // p2: 爆弾で脱落 -> 判定対象外
      p2: cards('bomb', 'plain', 'plain', 'plain', 'plain', 'plain', 'plain'),
    });

    for (let i = 0; i < 5; i++) flipCard(state, 'p0', rng, 1);
    stop(state, 'p0', rng, 1);
    flipCard(state, 'p1', rng, 1);
    stop(state, 'p1', rng, 1);
    const result = flipCard(state, 'p2', rng, 1);

    expect(result.ok).toBe(true);
    const summary = result.ok ? result.roundSummary : null;
    expect(summary!.cuffResult!.leastRemainingIds).toEqual(['p0']);
    expect(summary!.cuffResult!.mostDiscardedIds).toEqual(['p0']);
    expect(summary!.roundWinnerIds).toEqual(['p0']);

    // まだ誰もめくっていないので、手錠はそのまま。次のラウンドも始まらない。
    expect(state.phase).toBe('round_end');
    expect(state.pendingReleaseDraw!.remainingPlayerIds).toEqual(['p0']);
    expect(state.players.p0!.cuffs!.locked).toHaveLength(4);

    // 該当者以外はめくれない。
    expect(flipReleaseCard(state, 'p1', rng, 2).ok).toBe(false);

    const flipped = flipReleaseCard(state, 'p0', rng, 100);
    expect(flipped.ok).toBe(true);
    expect(flipped.ok ? flipped.drawn.source : null).toBe('roundEnd');
    expect(state.players.p0!.cuffs!.locked).toHaveLength(3);
    // 最後の1枚がめくられたら、結果の演出を挟んで次のラウンドへ。
    expect(state.pendingReleaseDraw).toBeNull();
    expect(state.phase).toBe('round_active');
    expect(state.roundNo).toBe(2);
    expect(state.roundStartsAt).toBe(100 + RELEASE_REVEAL_PAUSE_MS);
  });

  it('holds the next round (no flipping, timer not running) until the judge overlay has finished when nobody flips a release card', () => {
    const rng = seededRng(9);
    const state = createGameState(makePlayerIds(2), rng, BASE, 0);
    // 1ラウンド目は演出が無いので待ち時間なし。
    expect(state.roundStartsAt).toBeNull();
    rigHands(state, {
      p0: cards('bomb', 'plain', 'plain', 'plain', 'plain', 'plain', 'plain'),
      p1: cards('bomb', 'plain', 'plain', 'plain', 'plain', 'plain', 'plain'),
    });

    flipCard(state, 'p0', rng, 10_000);
    flipCard(state, 'p1', rng, 10_000);
    expect(state.pendingReleaseDraw).toBeNull();
    expect(state.roundNo).toBe(2);
    expect(state.roundStartsAt).toBe(10_000 + JUDGE_PAUSE_MS);
    // 前のラウンドの残り時間は、待ち時間が明けてから数え始める。
    expect(state.roundEndsAt).toBe(10_000 + JUDGE_PAUSE_MS + state.roundTimerSeconds * 1000);

    const early = flipCard(state, 'p0', rng, 10_000 + JUDGE_PAUSE_MS - 1);
    expect(early.ok ? null : early.code).toBe('ROUND_NOT_STARTED');
    expect(stop(state, 'p0', rng, 10_000 + 1).ok).toBe(false);

    expect(flipCard(state, 'p0', rng, 10_000 + JUDGE_PAUSE_MS).ok).toBe(true);
  });

  it('ends the game when a player releases their last cuff, sharing the win within the same round', () => {
    const rng = seededRng(7);
    const state = createGameState(makePlayerIds(2), rng, BASE, 0);
    state.players.p0!.cuffs = { locked: ['leftArm'], held: [] };
    state.players.p1!.cuffs = { locked: ['rightArm'], held: [] };
    state.releaseDeck = { drawPile: ['leftArm', 'rightArm'], discardPile: [] };
    rigHands(state, {
      p0: cards('plain', 'plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb'),
      p1: cards('plain', 'plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb'),
    });
    for (const id of ['p0', 'p1']) {
      flipCard(state, id, rng, 1);
      flipCard(state, id, rng, 1);
      stop(state, id, rng, 1);
    }
    expect(state.pendingReleaseDraw!.remainingPlayerIds).toEqual(['p0', 'p1']);

    flipReleaseCard(state, 'p0', rng, 2);
    // 1人目で手錠が全部外れても、同じラウンドの残りの人がめくり終わるまで待つ(同率優勝のため)。
    expect(state.phase).toBe('round_end');
    flipReleaseCard(state, 'p1', rng, 3);
    expect(state.phase).toBe('game_end');
    expect(state.winnerIds).toEqual(['p0', 'p1']);
  });

  it('flips the remaining release cards automatically once the deadline passes', () => {
    const rng = seededRng(10);
    const state = createGameState(makePlayerIds(2), rng, BASE, 0);
    rigHands(state, {
      p0: cards('plain', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb', 'bomb'),
      p1: cards('bomb', 'plain', 'plain', 'plain', 'plain', 'plain', 'plain'),
    });
    flipCard(state, 'p0', rng, 1);
    stop(state, 'p0', rng, 1);
    flipCard(state, 'p1', rng, 1);
    const deadline = state.pendingReleaseDraw!.deadline;
    expect(deadline).toBe(1 + JUDGE_PAUSE_MS + RELEASE_FLIP_TIMEOUT_MS);

    expect(autoFlipExpiredReleaseCards(state, rng, deadline - 1)).toEqual([]);
    const auto = autoFlipExpiredReleaseCards(state, rng, deadline);
    expect(auto).toHaveLength(1);
    expect(auto[0]!.ok && auto[0]!.drawn.auto).toBe(true);
    expect(state.players.p0!.cuffs!.locked).toHaveLength(3);
    expect(state.roundNo).toBe(2);
  });
});

describe('cuffs chance card (option A)', () => {
  function startWithChance(seed: number): { state: GameState; rng: ReturnType<typeof seededRng> } {
    const rng = seededRng(seed);
    const state = createGameState(makePlayerIds(2), rng, WITH_CHANCE, 0);
    for (const id of state.playerOrder) {
      const owner = state.players[id]!;
      const recipient = state.players[state.playerOrder[(owner.seat + 1) % 2]!]!;
      submitLuckyPlacement(state, id, forcedPosition(recipient.mainSeven) ?? 0, 0);
    }
    expect(state.phase).toBe('round_active');
    return { state, rng };
  }

  it('pauses the round until the player flips the release card, then resumes the timer with the remaining time', () => {
    const { state, rng } = startWithChance(8);
    rigHands(state, { p0: cards('lucky', 'plain', 'bomb') });
    state.players.p0!.cuffs = { locked: ['leftArm', 'rightArm'], held: [] };
    state.releaseDeck = { drawPile: ['leftArm'], discardPile: [] };
    const endsAt = state.roundEndsAt!;

    flipCard(state, 'p0', rng, 1000);
    flipCard(state, 'p0', rng, 2000);
    expect(state.pendingReleaseDraw).toMatchObject({ source: 'chance', remainingPlayerIds: ['p0'] });
    expect(state.roundEndsAt).toBeNull();
    expect(flipCard(state, 'p1', rng, 2500).ok).toBe(false);

    const result = flipReleaseCard(state, 'p0', rng, 9000);
    expect(result.ok && result.drawn.outcome).toBe('unlocked');
    expect(state.players.p0!.cuffs!.locked).toEqual(['rightArm']);
    expect(state.pendingReleaseDraw).toBeNull();
    expect(state.roundEndsAt).toBe(9000 + (endsAt - 2000));
  });

  it('wins mid-round when the chance release card removes the last cuff', () => {
    const { state, rng } = startWithChance(11);
    rigHands(state, { p0: cards('lucky', 'plain', 'bomb') });
    state.players.p0!.cuffs = { locked: ['leftArm'], held: [] };
    state.releaseDeck = { drawPile: ['leftArm'], discardPile: [] };

    flipCard(state, 'p0', rng, 1);
    flipCard(state, 'p0', rng, 2);
    const result = flipReleaseCard(state, 'p0', rng, 3);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.roundSummary!.cuffResult!.endedByChance).toBe(true);
    expect(state.phase).toBe('game_end');
    expect(state.winnerIds).toEqual(['p0']);
  });

  it('runs the guard event after the release card when the card after the chance was a guard card', () => {
    const { state, rng } = startWithChance(12);
    rigHands(state, { p0: cards('lucky', 'guard', 'bomb') });
    state.players.p0!.cuffs = { locked: ['leftArm', 'rightArm'], held: [] };

    expect(flipCard(state, 'p0', rng, 1).ok).toBe(true);
    const second = flipCard(state, 'p0', rng, 2);
    expect(second.ok && second.guardEvent).toBeNull();
    expect(state.pendingGuardEvent).toBeNull();

    const result = flipReleaseCard(state, 'p0', rng, 3);
    expect(result.ok && result.guardEvent).not.toBeNull();
    expect(state.pendingGuardEvent).not.toBeNull();
  });
});

describe('full cuffs game simulation', () => {
  it('always ends with a fully released winner, for every player count and option combination', () => {
    for (const options of [BASE, WITH_CHANCE, FIVE, { ruleset: 'cuffs', chanceCards: true, fiveCuffs: true } as RuleOptions]) {
      for (const n of [2, 3, 4, 5]) {
        const ids = makePlayerIds(n);
        const rng = seededRng(100 + n);
        let now = 0;
        const state = createGameState(ids, rng, options, now);

        let guard = 0;
        while (state.phase !== 'game_end') {
          if (++guard > 5000) throw new Error('simulation stalled');
          now += 1;
          if (state.phase === 'round_setup') {
            for (const id of ids) {
              const owner = state.players[id]!;
              const recipient = state.players[state.playerOrder[(owner.seat + 1) % n]!]!;
              if (recipient.hand === null) {
                expect(submitLuckyPlacement(state, id, forcedPosition(recipient.mainSeven) ?? 0, now).ok).toBe(true);
              }
            }
            continue;
          }
          // ジャッジ演出の待ち時間中はめくれないので、時計を進める。
          if (state.roundStartsAt !== null && now < state.roundStartsAt) {
            now = state.roundStartsAt;
          }
          if (state.pendingReleaseDraw !== null) {
            const next = state.pendingReleaseDraw.remainingPlayerIds[0]!;
            expect(flipReleaseCard(state, next, rng, now).ok).toBe(true);
            continue;
          }
          if (state.pendingGuardEvent !== null) {
            expect(respondToGuardEvent(state, state.pendingGuardEvent.targetPlayerId, 2, rng, now).ok).toBe(true);
            continue;
          }
          // 慎重寄りの戦略: 3枚めくったらやめる。
          const actor = ids.find((id) => {
            const pr = state.players[id]!.progress;
            return pr !== null && !pr.busted && !pr.stopped && pr.flippedCount < pr.hand.length;
          });
          if (actor === undefined) {
            finishRoundIfReady(state, rng, now, true);
            continue;
          }
          const pr = state.players[actor]!.progress!;
          if (pr.flippedCount >= 3) {
            expect(stop(state, actor, rng, now).ok).toBe(true);
          } else {
            expect(flipCard(state, actor, rng, now).ok).toBe(true);
          }
        }

        expect(state.winnerIds!.length).toBeGreaterThan(0);
        for (const id of state.winnerIds!) {
          expect(state.players[id]!.cuffs!.locked).toEqual([]);
        }
        for (const id of ids) {
          if (!state.winnerIds!.includes(id)) {
            expect(state.players[id]!.cuffs!.locked.length).toBeGreaterThan(0);
          }
        }
      }
    }
  });
});
