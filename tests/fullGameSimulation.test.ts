import { describe, expect, it } from 'vitest';
import { advanceFromRoundEnd, createGameState, flipCard, respondToGuardEvent, stop, submitLuckyPlacement } from '../src/shared/game/engine.js';
import { forcedPosition } from '../src/shared/rules/luckyPlacement.js';
import { finalStandingRanks } from '../src/shared/rules/roundResolution.js';
import { STARTING_SENTENCE, TOTAL_ROUNDS, type GameState, type RoundResolvedSummary } from '../src/shared/game/state.js';
import type { Rng } from '../src/shared/types.js';
import { seededRng } from './rng.js';

function makePlayerIds(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `p${i}`);
}

/** 差し込み位置はランダム(強制位置があればそこ)。3通りの扱いがまんべんなく出るようにする。 */
function placeAllLuckyCards(state: GameState, ids: readonly string[], rng: Rng, now: number): void {
  for (const id of ids) {
    const owner = state.players[id]!;
    const recipientId = state.playerOrder[(owner.seat + 1) % ids.length] as string;
    const forced = forcedPosition(state.players[recipientId]!.mainSeven);
    const result = submitLuckyPlacement(state, id, forced ?? Math.floor(rng() * 8), now);
    expect(result.ok).toBe(true);
  }
}

describe('full 4-round game simulation', () => {
  it('always plays exactly 4 rounds, sentence = 4 + received - chance returns, and the winner is the best final standing', () => {
    for (const n of [2, 3, 4, 5, 6] as const) {
      for (let seed = 0; seed < 5; seed++) {
        const ids = makePlayerIds(n);
        const rng = seededRng(1000 * n + seed);
        const state = createGameState(ids, rng);
        const chanceReturnedTotal = new Map<string, number>(ids.map((id) => [id, 0]));
        const addBombReturns = (summary: RoundResolvedSummary | null): void => {
          for (const p of summary?.players ?? []) {
            chanceReturnedTotal.set(p.playerId, chanceReturnedTotal.get(p.playerId)! + p.bombChanceReturned);
          }
        };

        let now = 0;
        placeAllLuckyCards(state, ids, rng, now);

        let roundsPlayed = 1;
        while (state.phase !== 'game_end') {
          for (const id of ids) {
            const player = state.players[id]!;
            // めくる枚数はランダムに決める(爆発・やめる・使い切るが混ざるように)。
            const target = Math.floor(rng() * 9);
            while (state.phase === 'round_active' && player.progress !== null && player.progress.flippedCount < target) {
              if (player.progress.busted || player.progress.stopped || player.progress.flippedCount >= player.hand!.length) break;
              now += 1;
              const result = flipCard(state, id, rng, now);
              expect(result.ok).toBe(true);
              if (result.ok) {
                chanceReturnedTotal.set(id, chanceReturnedTotal.get(id)! + result.chanceReturned);
                addBombReturns(result.roundSummary);
              }
              if (state.pendingGuardEvent !== null) {
                now += 1;
                const responded = respondToGuardEvent(state, state.pendingGuardEvent.targetPlayerId, 3, now);
                expect(responded.ok).toBe(true);
                if (responded.ok) addBombReturns(responded.roundSummary);
              }
            }
            if (state.phase === 'round_active' && player.progress !== null && !player.progress.busted && !player.progress.stopped && player.progress.flippedCount < player.hand!.length) {
              now += 1;
              const stopped = stop(state, id, now);
              expect(stopped.ok).toBe(true);
              if (stopped.ok) addBombReturns(stopped.roundSummary);
            }
            if (state.phase !== 'round_active') break;
          }

          if (state.phase === 'round_end') {
            // 全員が結果を読んだ扱いで先へ進める(最終ラウンドの後は結果発表)。
            expect(state.lastRoundSummary?.roundNo).toBe(state.roundNo);
            expect(advanceFromRoundEnd(state, rng).ok).toBe(true);
          }
          if (state.phase === 'round_setup') {
            roundsPlayed += 1;
            now += 1;
            placeAllLuckyCards(state, ids, rng, now);
          }
        }

        expect(state.roundNo).toBe(TOTAL_ROUNDS);
        expect(roundsPlayed).toBe(TOTAL_ROUNDS);

        for (const id of ids) {
          const p = state.players[id]!;
          expect(p.receivedByRound).toHaveLength(TOTAL_ROUNDS);
          expect(p.sentence).toBeGreaterThanOrEqual(0);
          // 0枚のときに返せなかった分があるので「以上」ではなく、記録した返却枚数でぴったり合う。
          const received = p.receivedByRound.reduce((acc, r) => acc + r, 0);
          expect(p.sentence).toBe(STARTING_SENTENCE + received - chanceReturnedTotal.get(id)!);
          // 1〜3ラウンドは0〜(n-1)枚、最終ラウンドは3の倍数で0〜3(n-1)枚。
          p.receivedByRound.slice(0, 3).forEach((r) => expect(r).toBeLessThanOrEqual(n - 1));
          expect(p.receivedByRound[3]! % 3).toBe(0);
        }

        const standings = ids.map((id) => ({
          playerId: id,
          sentence: state.players[id]!.sentence,
          finalRoundReceived: state.players[id]!.receivedByRound[3]!,
        }));
        const ranks = finalStandingRanks(standings);
        expect(state.winnerIds).toEqual(ids.filter((_, i) => ranks[i] === 1));
      }
    }
  });
});
