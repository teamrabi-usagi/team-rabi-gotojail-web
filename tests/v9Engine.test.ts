import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV9,
  autoPlayIfTimedOutV9,
  buildV9Deck,
  createGameStateV9,
  markReadyForNextGameV9,
  markRoundResultReadV9,
  submitPlayV9,
  V9_TOTAL_ROUNDS,
  V9_TURN_TIMEOUT_MS,
  v9StarsOf,
  type GameStateV9,
  type V9Card,
  type V9PlayMode,
} from '../src/shared/v9/engine.js';
import { decideV9CpuAction } from '../src/shared/v9/cpu.js';
import { toV9View } from '../src/shared/v9/view.js';
import type { CpuLevel } from '../src/shared/cpu/cpuPlayer.js';
import type { Rng } from '../src/shared/types.js';
import { seededRng } from './rng.js';

let nextId = 1000;
function card(number: number): V9Card {
  return { id: nextId++, number, stars: v9StarsOf(number) };
}

/** 手札を差し替える(各自 [出す札, 残す札])。山札は十分に残す。 */
function setHands(state: GameStateV9, hands: Record<string, number[]>): void {
  for (const [id, numbers] of Object.entries(hands)) {
    state.players[id]!.hand = numbers.map(card);
  }
}

function playAll(state: GameStateV9, plays: Record<string, [number, V9PlayMode]>, rng: Rng = seededRng(1)): void {
  for (const [id, [index, mode]] of Object.entries(plays)) {
    const r = submitPlayV9(state, id, index, mode, 0, rng);
    expect(r).toEqual({ ok: true });
  }
}

function newGame(n = 3): GameStateV9 {
  return createGameStateV9(
    Array.from({ length: n }, (_, i) => `p${i}`),
    seededRng(42),
    0,
  );
}

describe('ver9 deck', () => {
  it('has 40 cards: 1-10 ★2, 11-20 ★3, 21-30 x2 ★4', () => {
    const deck = buildV9Deck();
    expect(deck).toHaveLength(40);
    expect(deck.filter((c) => c.stars === 2)).toHaveLength(10);
    expect(deck.filter((c) => c.stars === 3)).toHaveLength(10);
    expect(deck.filter((c) => c.stars === 4)).toHaveLength(20);
    expect(deck.filter((c) => c.number === 25)).toHaveLength(2);
  });

  it('deals 2 cards each; only the owner sees their hand', () => {
    const s = newGame(4);
    expect(s.deck).toHaveLength(32);
    const v = toV9View(s, 'p1');
    expect(v.myHand).toEqual(s.players.p1!.hand);
    expect(v.players.every((p) => p.handCount === 2)).toBe(true);
    expect(JSON.stringify(v)).not.toContain(JSON.stringify(s.players.p2!.hand[0]));
  });
});

describe('ver9 resolution', () => {
  it('face-up fresh number scores ★; already face-up number scores 0', () => {
    const s = newGame();
    setHands(s, { p0: [5, 1], p1: [15, 2], p2: [25, 3] });
    playAll(s, { p0: [0, 'face'], p1: [0, 'face'], p2: [0, 'face'] });
    expect([s.players.p0!.roundYears, s.players.p1!.roundYears, s.players.p2!.roundYears]).toEqual([2, 3, 4]);
    setHands(s, { p0: [25, 1], p1: [4, 2], p2: [6, 3] });
    playAll(s, { p0: [0, 'face'], p1: [0, 'face'], p2: [0, 'face'] });
    expect(s.players.p0!.roundYears).toBe(2); // 25 は出ていた → 0年
    expect(s.lastTurn!.plays[0]!.outcome).toBe('seen');
  });

  it('same number face-up by 2+ players in the same turn: all 0', () => {
    const s = newGame();
    setHands(s, { p0: [22, 1], p1: [22, 2], p2: [7, 3] });
    playAll(s, { p0: [0, 'face'], p1: [0, 'face'], p2: [0, 'face'] });
    expect(s.players.p0!.roundYears).toBe(0);
    expect(s.players.p1!.roundYears).toBe(0);
    expect(s.players.p2!.roundYears).toBe(2);
    expect(s.lastTurn!.plays[0]!.outcome).toBe('clash');
  });

  it('a trap is 0 now, stays hidden, then springs: owner gets ★×2, the victim 0, and the trap is gone', () => {
    const s = newGame();
    setHands(s, { p0: [27, 1], p1: [8, 2], p2: [9, 3] });
    playAll(s, { p0: [0, 'trap'], p1: [0, 'face'], p2: [0, 'face'] });
    expect(s.players.p0!.roundYears).toBe(0);
    expect(s.traps).toHaveLength(1);
    // 他人からは誰の罠か・枚数だけ。
    const v1 = toV9View(s, 'p1');
    expect(v1.players[0]!.hiddenTraps).toBe(1);
    expect(v1.myTraps).toEqual([]);
    expect(v1.lastTurn!.plays[0]!.card).toBeNull();
    expect(toV9View(s, 'p0').myTraps).toEqual([27]);

    setHands(s, { p0: [1, 4], p1: [27, 5], p2: [10, 6] });
    playAll(s, { p0: [1, 'face'], p1: [0, 'face'], p2: [0, 'face'] });
    expect(s.players.p0!.roundYears).toBe(2 + 8);
    expect(s.players.p1!.roundYears).toBe(2);
    expect(s.traps).toHaveLength(0);
    expect(s.lastTurn!.springs).toEqual([{ ownerId: 'p0', victimId: 'p1', number: 27, years: 8 }]);
    expect(s.lastTurn!.plays[1]!.outcome).toBe('trapped');
    expect(toV9View(s, 'p2').table.some((t) => t.outcome === 'sprungTrap' && t.card.number === 27)).toBe(true);
  });

  it('a trap counts as an out number only via springing (face on a fresh number elsewhere still scores)', () => {
    const s = newGame();
    setHands(s, { p0: [12, 1], p1: [13, 2], p2: [14, 3] });
    playAll(s, { p0: [0, 'trap'], p1: [0, 'face'], p2: [0, 'face'] });
    expect(s.players.p1!.roundYears).toBe(3);
  });

  it('face and trap of the same number in the same turn: the trap wins', () => {
    const s = newGame();
    setHands(s, { p0: [24, 1], p1: [24, 2], p2: [3, 5] });
    playAll(s, { p0: [0, 'trap'], p1: [0, 'face'], p2: [0, 'face'] });
    expect(s.players.p0!.roundYears).toBe(8);
    expect(s.players.p1!.roundYears).toBe(0);
    expect(s.traps).toHaveLength(0);
    expect(toV9View(s, 'p2').lastTurn!.plays[0]!.card?.number).toBe(24);
  });

  it('playing my own trap number face-up gives the normal ★ (not doubled) and removes the trap', () => {
    const s = newGame();
    setHands(s, { p0: [26, 26], p1: [1, 2], p2: [3, 4] });
    playAll(s, { p0: [0, 'trap'], p1: [0, 'face'], p2: [0, 'face'] });
    playAll(s, { p0: [0, 'face'], p1: [0, 'face'], p2: [0, 'face'] });
    expect(s.players.p0!.roundYears).toBe(4);
    expect(s.lastTurn!.plays[0]!.outcome).toBe('ownTrap');
    expect(s.traps).toHaveLength(0);
  });

  it('trap limit: 2 per round (1 with 6 players); trapping is refused at the limit', () => {
    const s = newGame(3);
    for (let t = 0; t < 2; t++) {
      setHands(s, { p0: [1 + t, 9], p1: [11 + t, 8], p2: [21 + t, 7] });
      playAll(s, { p0: [0, 'trap'], p1: [0, 'face'], p2: [0, 'face'] });
    }
    expect(toV9View(s, 'p0').canTrap).toBe(false);
    expect(submitPlayV9(s, 'p0', 0, 'trap', 0, seededRng(1))).toMatchObject({ ok: false, code: 'TRAP_LIMIT' });

    const six = newGame(6);
    expect(toV9View(six, 'p0').trapLimit).toBe(1);
    expect(submitPlayV9(six, 'p0', 0, 'trap', 0, seededRng(1)).ok).toBe(true);
    // 解決されるまで選び直せる。罠の数はまだ増えない。
    expect(submitPlayV9(six, 'p0', 1, 'face', 0, seededRng(1)).ok).toBe(true);
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) submitPlayV9(six, id, 0, 'face', 0, seededRng(1));
    expect(six.players.p0!.trapsUsed).toBe(0);
  });

  it('times out after 60s: undecided players play their higher-★ card face-up', () => {
    const s = newGame();
    setHands(s, { p0: [3, 23], p1: [15, 4], p2: [5, 6] });
    submitPlayV9(s, 'p2', 0, 'face', 0, seededRng(1));
    expect(autoPlayIfTimedOutV9(s, V9_TURN_TIMEOUT_MS - 1, seededRng(1))).toBe(false);
    expect(autoPlayIfTimedOutV9(s, V9_TURN_TIMEOUT_MS, seededRng(1))).toBe(true);
    const plays = s.lastTurn!.plays;
    expect(plays.map((p) => [p.card.number, p.mode, p.auto])).toEqual([
      [23, 'face', true],
      [15, 'face', true],
      [5, 'face', false],
    ]);
  });
});

describe('ver9 rounds and game end', () => {
  it('ends the round when someone cannot refill to 2, discards hands, and reshuffles all 40 next round', () => {
    const rng = seededRng(5);
    const s = createGameStateV9(['a', 'b', 'c', 'd', 'e', 'f'], rng, 0);
    let turns = 0;
    while (s.phase === 'round_active') {
      for (const id of s.playerOrder) submitPlayV9(s, id, 0, 'face', 0, rng);
      turns++;
    }
    expect(turns).toBe(5); // 6人: 40-12=28 → 4回引いて残り4枚で終わり
    expect(s.phase).toBe('round_end');
    expect(Object.values(s.players).every((p) => p.hand.length === 0)).toBe(true);
    for (const id of s.playerOrder) markRoundResultReadV9(s, id);
    advanceFromRoundEndV9(s, rng, 0);
    expect(s.roundNo).toBe(2);
    expect(s.table).toEqual([]);
    expect(s.traps).toEqual([]);
    expect(s.deck.length + s.playerOrder.length * 2).toBe(40);

    const three = createGameStateV9(['a', 'b', 'c'], rng, 0);
    let t3 = 0;
    while (three.phase === 'round_active') {
      for (const id of three.playerOrder) submitPlayV9(three, id, 0, 'face', 0, rng);
      t3++;
    }
    expect(t3).toBe(12);
  });

  it('sums 3 rounds; the highest total wins and ties are co-winners', () => {
    const rng = seededRng(9);
    const s = createGameStateV9(['a', 'b', 'c'], rng, 0);
    for (let r = 1; r <= V9_TOTAL_ROUNDS; r++) {
      while (s.phase === 'round_active') {
        for (const id of s.playerOrder) submitPlayV9(s, id, 0, 'face', 0, rng);
      }
      expect(s.phase).toBe('round_end');
      advanceFromRoundEndV9(s, rng, 0);
    }
    expect(s.phase).toBe('game_end');
    for (const id of s.playerOrder) {
      const p = s.players[id]!;
      expect(p.roundScores).toHaveLength(3);
      expect(p.total).toBe(p.roundScores.reduce((a, b) => a + b, 0));
    }
    // 同点優勝
    s.players.a!.total = 20;
    s.players.b!.total = 20;
    s.players.c!.total = 10;
    s.phase = 'round_end';
    s.roundNo = V9_TOTAL_ROUNDS;
    advanceFromRoundEndV9(s, rng, 0);
    expect(s.winnerIds).toEqual(['a', 'b']);
    expect(markReadyForNextGameV9(s, 'a').ok).toBe(true);
  });
});

function playV9CpuGame(levels: readonly CpuLevel[], rng: Rng): GameStateV9 {
  const ids = levels.map((_, i) => `cpu${i}`);
  const state = createGameStateV9(ids, rng, 0);
  for (let steps = 0; state.phase !== 'game_end'; steps++) {
    if (steps > 2000) throw new Error(`stalled: phase ${state.phase}, round ${state.roundNo}`);
    let acted = false;
    ids.forEach((id, i) => {
      const action = decideV9CpuAction({ playerId: id, level: levels[i]!, view: toV9View(state, id), rng });
      if (action === null) return;
      acted = true;
      if (action.type === 'play') {
        expect(submitPlayV9(state, id, action.index, action.mode, 0, rng)).toEqual({ ok: true });
      } else if (action.type === 'readRoundResult') {
        markRoundResultReadV9(state, id);
      }
    });
    if (state.phase === 'round_end' && ids.every((id) => state.roundResultReadyIds.includes(id))) {
      advanceFromRoundEndV9(state, rng, 0);
    } else if (!acted) {
      throw new Error(`nobody can act: phase ${state.phase}`);
    }
  }
  return state;
}

describe('ver9 CPU games', () => {
  const mixes: CpuLevel[][] = [
    ['easy', 'normal', 'hard'],
    ['hard', 'hard', 'normal', 'easy'],
    ['normal', 'hard', 'easy', 'hard', 'normal'],
    ['easy', 'easy', 'normal', 'normal', 'hard', 'hard'],
  ];
  for (const levels of mixes) {
    it(`${levels.length} CPUs play 3 rounds to the end`, () => {
      for (let seed = 1; seed <= 10; seed++) {
        const s = playV9CpuGame(levels, seededRng(seed * 31 + levels.length));
        expect(s.phase).toBe('game_end');
        expect(s.winnerIds!.length).toBeGreaterThan(0);
        expect(Object.values(s.players).every((p) => p.roundScores.length === 3)).toBe(true);
      }
    });
  }

  it('hard beats easy on average over many 5-player games', () => {
    const levels: CpuLevel[] = ['hard', 'easy', 'normal', 'easy', 'normal'];
    let hard = 0;
    let easy = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const s = playV9CpuGame(levels, seededRng(seed));
      hard += s.players.cpu0!.total;
      easy += s.players.cpu1!.total;
    }
    expect(hard).toBeGreaterThan(easy);
  });
});
