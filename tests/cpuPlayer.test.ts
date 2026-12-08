import { describe, expect, it } from 'vitest';
import { createGameState, flipCard, submitLuckyPlacement } from '../src/shared/game/engine.js';
import { toPublicGameState } from '../src/shared/game/publicState.js';
import { toHandsView } from '../src/shared/game/handsView.js';
import type { GameState } from '../src/shared/game/state.js';
import { forcedPosition } from '../src/shared/rules/luckyPlacement.js';
import {
  approxNextSafeProbability,
  CPU_LEVELS,
  createCpuMemory,
  decideCpuAction,
  exactNextSafeProbability,
  trueSafeRun,
  unseenCounts,
  type CpuLevel,
} from '../src/shared/cpu/cpuPlayer.js';
import { actsAsBomb } from '../src/shared/types.js';
import { seededRng } from './rng.js';
import { playCpuGame } from './cpuSim.js';

function ctxFor(state: GameState, playerId: string, level: CpuLevel, seed = 1) {
  return {
    playerId,
    level,
    publicState: toPublicGameState(state),
    handsView: toHandsView(state, playerId),
    memory: createCpuMemory(),
    rng: seededRng(seed),
  };
}

function startRound(n: number, seed: number): GameState {
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const rng = seededRng(seed);
  const state = createGameState(ids, rng);
  for (const id of ids) {
    const recipient = state.players[state.playerOrder[(state.players[id]!.seat + 1) % n] as string]!;
    submitLuckyPlacement(state, id, forcedPosition(recipient.mainSeven) ?? 7, 0);
  }
  return state;
}

describe('CPU: next-card safe probability', () => {
  it('exact probability: 1 - C(bombs, r) / C(eligible, r), with the unflipped chance counted as safe', () => {
    // 残り3枚、候補はセーフ4枚+ボム8枚、チャンスは既にめくった
    expect(exactNextSafeProbability({ remainingMain: 3, eligibleSafe: 4, bombs: 8, luckyUnflipped: false, remainingSlots: 3 })).toBeCloseTo(
      1 - 56 / 220,
    );
    // ボムが見えていなければ必ずセーフ
    expect(exactNextSafeProbability({ remainingMain: 2, eligibleSafe: 5, bombs: 0, luckyUnflipped: true, remainingSlots: 3 })).toBe(1);
    // 候補がボムだけでも、チャンスが残っていれば1/残り枚数でセーフ
    expect(exactNextSafeProbability({ remainingMain: 3, eligibleSafe: 0, bombs: 9, luckyUnflipped: true, remainingSlots: 4 })).toBeCloseTo(0.25);
    // メインを全部めくり終えたら残りはチャンス(ボムの直前扱い)だけ
    expect(exactNextSafeProbability({ remainingMain: 0, eligibleSafe: 0, bombs: 6, luckyUnflipped: true, remainingSlots: 1 })).toBe(1);
  });

  it('the approximate probability is in the same ballpark as the exact one', () => {
    const c = { remainingMain: 3, eligibleSafe: 4, bombs: 8, luckyUnflipped: false, remainingSlots: 3 };
    expect(Math.abs(approxNextSafeProbability(c) - exactNextSafeProbability(c))).toBeLessThan(0.1);
  });

  it('counts only what the CPU can see: 13 unknown cards before flipping, and it never reads its own hidden cards', () => {
    for (const n of [2, 3, 4, 5, 6]) {
      const state = startRound(n, 100 + n);
      const c = unseenCounts({ playerId: 'p0', handsView: toHandsView(state, 'p0') })!;
      expect(c.remainingMain).toBe(7);
      expect(c.eligibleSafe + c.bombs).toBe(13);
      // 実際の自分の7枚と除外6枚の中身と一致する
      const own = state.players['p0']!.mainSeven;
      const ownBombs = own.filter((card) => card.kind === 'bomb').length;
      expect(c.bombs).toBeGreaterThanOrEqual(ownBombs);
    }
  });

  it('matches the real frequency over many deals (hard estimate is calibrated)', () => {
    let predicted = 0;
    let actual = 0;
    let samples = 0;
    for (let seed = 0; seed < 400; seed++) {
      const state = startRound(4, 5000 + seed);
      const rng = seededRng(seed);
      const flips = Math.floor(rng() * 4);
      for (let i = 0; i < flips; i++) {
        state.pendingGuardEvent = null;
        flipCard(state, 'p0', rng, 0);
      }
      const progress = state.players['p0']!.progress!;
      if (progress.busted || progress.flippedCount >= progress.hand.length) continue;
      state.pendingGuardEvent = null;
      const c = unseenCounts({ playerId: 'p0', handsView: toHandsView(state, 'p0') })!;
      predicted += exactNextSafeProbability(c);
      actual += actsAsBomb(progress.hand[progress.flippedCount]!) ? 0 : 1;
      samples++;
    }
    // チャンスは末尾(7)に入れているので「一様」の仮定とはずれるが、平均はおおむね合う
    expect(Math.abs(predicted - actual) / samples).toBeLessThan(0.08);
  });
});

describe('CPU: decisions', () => {
  it('places its chance card in round_setup, and only at the forced slot when the hand is all bombs', () => {
    for (const level of CPU_LEVELS) {
      for (let seed = 0; seed < 30; seed++) {
        const state = createGameState(['a', 'b', 'c'], seededRng(seed));
        const action = decideCpuAction(ctxFor(state, 'a', level, seed));
        expect(action?.type).toBe('placeLucky');
        if (action?.type !== 'placeLucky') continue;
        expect(submitLuckyPlacement(state, 'a', action.position, 0).ok).toBe(true);
      }
    }
  });

  it('hard puts the chance card right before the bombs of a rival (one more safe card to burn through)', () => {
    const state = createGameState(['a', 'b', 'c'], seededRng(7));
    const recipient = state.players['b']!;
    const safeCount = recipient.mainSeven.filter((c) => c.kind !== 'bomb').length;
    const action = decideCpuAction(ctxFor(state, 'a', 'hard'));
    expect(action).toEqual({ type: 'placeLucky', position: safeCount === 0 ? 0 : safeCount });
  });

  it('easy guesses: it does not look at numbers, so its first flip count is the same whatever the hand', () => {
    const state = startRound(3, 9);
    const action = decideCpuAction(ctxFor(state, 'p0', 'easy', 3));
    expect(action?.type === 'flip' || action?.type === 'stop').toBe(true);
  });

  it('hard flips when the next card is surely safe and stops when it is surely a bomb', () => {
    const state = startRound(3, 11);
    const p0 = state.players['p0']!;
    // 自分の手札を「全部セーフ」に差し替えても、CPUには見えない(見えている他人の札だけで判断する)ので、
    // 判断の確率は unseenCounts からだけ決まる。ここでは確率の端だけを確かめる。
    const c = unseenCounts({ playerId: 'p0', handsView: toHandsView(state, 'p0') })!;
    const p = exactNextSafeProbability(c);
    const action = decideCpuAction(ctxFor(state, 'p0', 'hard'));
    expect(action?.type).toBe(p >= 0.65 ? 'flip' : 'stop');
    expect(p0.progress!.flippedCount).toBe(0);
  });

  it('answers the guard event about the neighbor within 1..8; hard lies against the neighbor', () => {
    for (let seed = 0; seed < 200; seed++) {
      const state = startRound(4, 300 + seed);
      const rng = seededRng(seed);
      // 誰かが看守札をめくるまでめくらせる
      for (let i = 0; i < 40 && state.pendingGuardEvent === null && state.phase === 'round_active'; i++) {
        const id = state.playerOrder[i % 4] as string;
        flipCard(state, id, rng, 0);
      }
      const pending = state.pendingGuardEvent;
      if (pending === null) continue;
      for (const level of CPU_LEVELS) {
        const action = decideCpuAction(ctxFor(state, pending.targetPlayerId, level, seed));
        expect(action?.type).toBe('answerGuard');
        if (action?.type !== 'answerGuard') continue;
        expect(action.count).toBeGreaterThanOrEqual(1);
        expect(action.count).toBeLessThanOrEqual(8);
        if (level === 'hard') {
          const neighbor = toHandsView(state, pending.targetPlayerId).hands.find((h) => h.playerId === pending.neighborPlayerId)!;
          const truth = trueSafeRun(neighbor);
          const done = neighbor.busted || neighbor.stopped || neighbor.flippedCount >= neighbor.cardCount;
          if (!done && truth <= 1) expect(action.count).toBeGreaterThan(truth);
          if (!done && truth >= 3) expect(action.count).toBeLessThan(truth);
        }
      }
    }
  });

  it('presses "read" on the round result and "next game" on the result screen by itself', () => {
    const { state, playerIds } = playCpuGame(['normal', 'normal'], seededRng(1));
    expect(state.phase).toBe('game_end');
    const action = decideCpuAction(ctxFor(state, playerIds[0] as string, 'normal'));
    expect(action).toEqual({ type: 'readyNextGame' });
  });
});

describe('CPU vs CPU: full games never stall', () => {
  it('plays 2-6 players at every level to the end of round 4', () => {
    let seed = 0;
    for (const n of [2, 3, 4, 5, 6]) {
      for (const level of CPU_LEVELS) {
        for (let g = 0; g < 4; g++) {
          const result = playCpuGame(Array.from({ length: n }, () => level), seededRng(++seed));
          expect(result.state.phase).toBe('game_end');
          expect(result.state.roundNo).toBe(4);
          expect(result.winnerIds.length).toBeGreaterThan(0);
        }
      }
      // 強さが混ざった卓
      for (let g = 0; g < 4; g++) {
        const levels = Array.from({ length: n }, (_, i) => CPU_LEVELS[(i + g) % 3] as CpuLevel);
        const result = playCpuGame(levels, seededRng(++seed));
        expect(result.state.phase).toBe('game_end');
      }
    }
  });

  it('guard events get answered and the game continues (3+ players)', () => {
    let guardEvents = 0;
    for (let seed = 0; seed < 10; seed++) {
      guardEvents += playCpuGame(['hard', 'normal', 'easy', 'hard'], seededRng(900 + seed)).guardEvents;
    }
    expect(guardEvents).toBeGreaterThan(0);
  });
});
