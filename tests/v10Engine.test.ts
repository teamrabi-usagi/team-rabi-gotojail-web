import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV10,
  buildV10Deck,
  challengeV10,
  createGameStateV10,
  drawV10,
  markReadyForNextGameV10,
  markRoundResultReadV10,
  stopV10,
  V10_BURN,
  V10_TOTAL_ROUNDS,
  v10ChallengerId,
  v10GroupOf,
  v10GuessMatches,
  v10TurnPlayerId,
  type GameStateV10,
  type V10Card,
} from '../src/shared/v10/engine.js';
import { decideV10CpuAction, v10HandCandidates, v10HandHasProb, v10UnseenCounts } from '../src/shared/v10/cpu.js';
import { handBounds, toV10View } from '../src/shared/v10/view.js';
import type { CpuLevel } from '../src/shared/cpu/cpuPlayer.js';
import { seededRng } from './rng.js';

let nextId = 1000;
function card(number: number, bonus = false): V10Card {
  const g = v10GroupOf(number);
  return { id: nextId++, number, stars: g.stars + (bonus ? 1 : 0), bonus, group: g.group };
}

/** 手札(昇順に並べ直す)と山札を差し替える。山札は末尾から引く。 */
function setup(state: GameStateV10, hands: Record<string, number[]>, deck: number[] = [1, 1, 2, 2, 3, 3, 4, 4]): void {
  for (const [id, numbers] of Object.entries(hands)) {
    state.players[id]!.hand = [...numbers].sort((a, b) => a - b).map((n) => card(n));
  }
  state.deck = deck.map((n) => card(n));
}

describe('ver10 deck', () => {
  it('has 53 cards with the owner table (groups, copies, ★, bonus cards)', () => {
    const deck = buildV10Deck();
    expect(deck).toHaveLength(53);
    const count = (n: number): number => deck.filter((c) => c.number === n).length;
    expect([1, 6].map(count)).toEqual([2, 2]);
    expect([7, 10].map(count)).toEqual([3, 3]);
    expect([11, 13].map(count)).toEqual([5, 5]);
    expect([14, 15].map(count)).toEqual([7, 7]);
    const bonus = deck.filter((c) => c.bonus).map((c) => `${c.number}:${c.stars}`);
    expect(bonus).toEqual(['3:2', '5:2', '8:3', '10:3', '11:4', '13:4', '14:5', '15:5']);
    expect(deck.find((c) => c.number === 4)!.stars).toBe(1);
    expect(deck.filter((c) => c.number === 15 && !c.bonus).every((c) => c.stars === 4)).toBe(true);
  });
});

describe('ver10 setup', () => {
  it('burns 5, deals 3 sorted cards each, all handcuffed; first turn rotates by round', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(1));
    expect(state.burned).toHaveLength(V10_BURN);
    expect(state.deck).toHaveLength(53 - V10_BURN - 9);
    for (const id of ['a', 'b', 'c']) {
      const h = state.players[id]!.hand.map((c) => c.number);
      expect(h).toHaveLength(3);
      expect(h).toEqual([...h].sort((x, y) => x - y));
      expect(state.players[id]!.handcuffed).toBe(true);
    }
    expect(v10TurnPlayerId(state)).toBe('a');
    // 全員止めて次の回戦へ: 2回戦は b から。
    stopV10(state, 'a');
    stopV10(state, 'b'); // 残り1人の c は自動で止まる(止めた人に言い当てのチャンスはない)
    expect(state.phase).toBe('round_end');
    advanceFromRoundEndV10(state, seededRng(2));
    expect(state.roundNo).toBe(2);
    expect(v10TurnPlayerId(state)).toBe('b');
  });

  it('hides only the viewer own hand, and the refill put into it', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(3));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [6]);
    state.deck.unshift(card(6)); // 山札が尽きないように
    expect(drawV10(state, 'a', 'b', 0).ok).toBe(true);
    const vb = toV10View(state, 'b');
    expect(vb.players.find((p) => p.playerId === 'b')!.hand).toBeNull();
    expect(vb.players.find((p) => p.playerId === 'a')!.hand!.map((c) => c.number)).toEqual([1, 7, 12]);
    const ev = vb.events[0]!;
    expect(ev.kind === 'draw' && ev.refill === null && ev.refillHidden && ev.refillIndex === 0).toBe(true);
    const vc = toV10View(state, 'c');
    const evc = vc.events[0]!;
    expect(evc.kind === 'draw' && evc.refill?.number).toBe(6);
  });
});

describe('ver10 turns', () => {
  it('safe draw keeps the card and refills the target in sorted position', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(4));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [3, 3, 10]);
    expect(drawV10(state, 'a', 'b', 2).ok).toBe(true);
    expect(state.players.a!.kept.map((c) => c.number)).toEqual([14]);
    expect(state.players.b!.hand.map((c) => c.number)).toEqual([2, 9, 10]);
    const ev = state.events[0]!;
    expect(ev.kind === 'draw' && ev.result === 'safe' && ev.refillIndex === 2 && ev.fromIndex === 2).toBe(true);
    expect(v10TurnPlayerId(state)).toBe('b');
  });

  it('is out when the drawn number is in the own hand or kept cards; loses all kept cards', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(5));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [7, 11, 15] }, [3, 3, 3, 3]);
    state.players.a!.kept = [card(14)];
    expect(drawV10(state, 'a', 'c', 0).ok).toBe(true); // 7 は自分の手札にある
    expect(state.players.a!.status).toBe('out');
    expect(state.players.a!.kept).toEqual([]);
    expect(state.discard.map((c) => c.number).sort((x, y) => x - y)).toEqual([7, 14]);
    // アウトしたので言い当てのチャンス。答えるまで手番は進まない。
    expect(v10ChallengerId(state)).toBe('a');
    expect(stopV10(state, 'b')).toMatchObject({ ok: false, code: 'CHALLENGE_PENDING' });
    expect(challengeV10(state, 'a', null).ok).toBe(true);
    expect(v10TurnPlayerId(state)).toBe('b');

    // b は 14 を手元に持っていて、もう一度 14 を抜くとアウト。
    state.players.b!.kept = [card(14)];
    state.players.b!.hand = [card(2), card(9), card(13)];
    state.players.c!.hand = [card(5), card(14), card(15)];
    expect(drawV10(state, 'b', 'c', 1).ok).toBe(true);
    const ev = [...state.events].reverse().find((e) => e.kind === 'draw')!;
    expect(ev.kind === 'draw' && ev.result === 'out' && ev.clashWith === 'kept').toBe(true);
  });

  it('refuses drawing from self, stopped or out players, and acting out of turn', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(6));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] });
    expect(drawV10(state, 'b', 'a', 0)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(drawV10(state, 'a', 'a', 0)).toMatchObject({ ok: false, code: 'INVALID_TARGET' });
    stopV10(state, 'a');
    expect(drawV10(state, 'b', 'a', 0)).toMatchObject({ ok: false, code: 'INVALID_TARGET' });
    expect(drawV10(state, 'b', 'c', 3)).toMatchObject({ ok: false, code: 'INVALID_CARD' });
  });

  it('auto-stops the last one remaining, and everyone remaining when the deck runs out', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(7));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [3]);
    state.players.a!.handcuffed = false;
    state.players.b!.handcuffed = false;
    state.players.c!.handcuffed = false;
    expect(drawV10(state, 'a', 'b', 0).ok).toBe(true); // 最後の1枚を補充 → 山札切れ
    expect(['a', 'b', 'c'].map((id) => state.players[id]!.status)).toEqual(['stopped', 'stopped', 'stopped']);
    expect(state.phase).toBe('round_end');
    expect(state.lastRoundSummary!.players.find((p) => p.playerId === 'a')!.years).toBe(1);

    const s2 = createGameStateV10(['a', 'b', 'c'], seededRng(8));
    setup(s2, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] });
    stopV10(s2, 'a');
    stopV10(s2, 'b');
    const stops = s2.events.filter((e) => e.kind === 'stop');
    expect(stops.at(-1)).toMatchObject({ playerId: 'c', reason: 'lastOne' });
    expect(s2.challengeQueue).toEqual([]);
    expect(s2.phase).toBe('round_end');
  });
});

describe('ver10 handcuff challenge (out only, 2 of 3 is enough; owner 12/22)', () => {
  /** a が c の左端の札を抜いてアウト(a の手札に同じ数字)になる形を作る。 */
  function outA(state: GameStateV10, aHand: number[]): void {
    setup(state, { a: aHand, b: [2, 9, 14], c: [aHand[0]!, 11, 15] }, [6, 6, 6, 6, 6, 6]);
    expect(drawV10(state, 'a', 'c', 0).ok).toBe(true);
    expect(state.players.a!.status).toBe('out');
  }

  it('counts matches by multiset', () => {
    expect(v10GuessMatches([3, 9, 14], [14, 3, 9])).toBe(3);
    expect(v10GuessMatches([3, 9, 14], [3, 9, 1])).toBe(2);
    expect(v10GuessMatches([3, 3, 14], [3, 5, 6])).toBe(1);
    expect(v10GuessMatches([3, 3, 14], [3, 3, 6])).toBe(2);
    expect(v10GuessMatches([3, 9, 14], [3, 3, 3])).toBe(1);
  });

  it('2 or more right removes the handcuff for good; 1 right has no penalty; stopping gives no chance', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(9));
    outA(state, [3, 9, 14]);
    expect(v10ChallengerId(state)).toBe('a');
    expect(challengeV10(state, 'a', [14, 3])).toMatchObject({ ok: false, code: 'INVALID_GUESS' });
    expect(challengeV10(state, 'a', [3, 9, 1]).ok).toBe(true);
    expect(state.players.a!.handcuffed).toBe(false);
    const ev = [...state.events].reverse().find((e) => e.kind === 'challenge')!;
    expect(ev).toMatchObject({ matches: 2, success: true });
    stopV10(state, 'b'); // c は残り1人で自動で止まる。止めた人にはチャンスなし
    expect(state.challengeQueue).toEqual([]);
    expect(state.phase).toBe('round_end');

    const s2 = createGameStateV10(['a', 'b', 'c'], seededRng(10));
    outA(s2, [3, 9, 14]);
    expect(challengeV10(s2, 'a', [3, 4, 5]).ok).toBe(true);
    expect(s2.players.a!.handcuffed).toBe(true);
  });

  it('doubles the total of uncuffed players at game end', () => {
    const state = createGameStateV10(['a', 'b'], seededRng(11));
    for (let r = 1; r <= V10_TOTAL_ROUNDS; r++) {
      const first = state.roundNo % 2 === 1 ? 'a' : 'b';
      const second = first === 'a' ? 'b' : 'a';
      setup(state, { [first]: [1, 2, 4], [second]: [9, 13, 14] }, [6, 6, 6, 6]);
      drawV10(state, first, second, 2); // 14 ★4 を抜く
      stopV10(state, second); // first は残り1人で自動で止まる
      if (r === 1) state.players.b!.handcuffed = false;
      advanceFromRoundEndV10(state, seededRng(20 + r));
    }
    expect(state.phase).toBe('game_end');
    // a は 1・3回戦で★4、b は 2回戦で★4 だが手錠が外れて2倍。
    expect(state.players.a!.total).toBe(8);
    expect(state.players.b!.total).toBe(4);
    expect(state.winnerIds).toEqual(['a', 'b']);
    expect(markReadyForNextGameV10(state, 'a').ok).toBe(true);
  });

  it('opens the own hand to the player after the guess (hit, miss or pass), not before', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(32));
    const ownHand = (id: string) => toV10View(state, id).players.find((p) => p.playerId === id)!.hand;
    expect(ownHand('a')).toBeNull();
    outA(state, [1, 7, 12]);
    expect(ownHand('a')).toBeNull(); // 答える前は見えない
    challengeV10(state, 'a', null); // パスでもオープン
    expect(ownHand('a')!.map((c) => c.number)).toEqual([1, 7, 12]);
    const ev = [...state.events].reverse().find((e) => e.kind === 'challenge')!;
    expect(ev.kind === 'challenge' && ev.hand.map((c) => c.number)).toEqual([1, 7, 12]);
    expect(ownHand('b')).toBeNull(); // まだ残っている人は見えないまま
  });
});

describe('ver10 hand bounds (position clues)', () => {
  it('narrows the own slots from drawn cards and refill positions', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(12));
    setup(state, { a: [1, 7, 12], b: [5, 9, 14], c: [4, 11, 15] }, [3, 3, 3, 10]);
    drawV10(state, 'a', 'b', 1); // 9 を抜く → 左は9以下、右は9以上。補充10 は真ん中へ(本人には数字は見えない)
    expect(handBounds(state.events, 'b')).toEqual([
      { lo: 1, hi: 9 },
      { lo: 1, hi: 15 },
      { lo: 9, hi: 15 },
    ]);
    drawV10(state, 'b', 'c', 0); // b が c から 4 を抜く(b の手札とは無関係)
    drawV10(state, 'c', 'b', 0); // c が b の左端 5 を抜く → 残りは5以上。補充3 は左端へ
    expect(handBounds(state.events, 'b')).toEqual([
      { lo: 1, hi: 15 },
      { lo: 5, hi: 15 },
      { lo: 9, hi: 15 },
    ]);
  });
});

describe('ver10 CPU', () => {
  it('counts unseen copies and avoids numbers it already keeps', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(13));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] });
    state.players.a!.kept = [card(9)];
    const view = toV10View(state, 'a');
    const unseen = v10UnseenCounts(view);
    expect(unseen[9]).toBe(1); // 3枚のうち b の手札と a の手元
    expect(unseen[1]).toBe(2);
    const cands = v10HandCandidates(unseen, null);
    expect(v10HandHasProb(cands, 15)).toBeGreaterThan(v10HandHasProb(cands, 1));
    for (const level of ['normal', 'hard'] as const) {
      const a = decideV10CpuAction({ playerId: 'a', level, view, rng: seededRng(1) });
      expect(a).not.toBeNull();
      if (a?.type === 'draw') {
        expect(state.players[a.targetId]!.hand[a.index]!.number).not.toBe(9);
      }
    }
  });

  it('CPU-only games finish 3 rounds for 2-6 players at every level', () => {
    const levels: CpuLevel[] = ['easy', 'normal', 'hard'];
    for (let n = 2; n <= 6; n++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const rng = seededRng(100 + n);
      const state = createGameStateV10(ids, rng);
      let guard = 0;
      while (state.phase !== 'game_end' && guard++ < 5000) {
        if (state.phase === 'round_end') {
          advanceFromRoundEndV10(state, rng);
          continue;
        }
        const actor = v10ChallengerId(state) ?? v10TurnPlayerId(state)!;
        const level = levels[ids.indexOf(actor) % 3]!;
        const action = decideV10CpuAction({ playerId: actor, level, view: toV10View(state, actor), rng });
        expect(action).not.toBeNull();
        const r =
          action!.type === 'draw'
            ? drawV10(state, actor, action!.targetId, action!.index)
            : action!.type === 'stop'
              ? stopV10(state, actor)
              : action!.type === 'challenge'
                ? challengeV10(state, actor, action!.guess)
                : { ok: false as const, code: 'x', message: 'x' };
        expect(r.ok).toBe(true);
        // 手札はいつも3枚・昇順。
        for (const id of ids) {
          const h = state.players[id]!.hand.map((c) => c.number);
          expect(h).toEqual([...h].sort((x, y) => x - y));
        }
      }
      expect(state.phase).toBe('game_end');
      expect(state.winnerIds!.length).toBeGreaterThan(0);
      expect(ids.every((id) => state.players[id]!.roundScores.length === 3)).toBe(true);
    }
  });
});

describe('ver10 turn flow and when the handcuff chance comes (owner feedback 12/21)', () => {
  it('a safe draw ends the turn (1 card per turn) and never offers the chance', () => {
    const state = createGameStateV10(['a', 'b', 'c'], seededRng(30));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [6, 6, 6, 6, 6, 6]);
    expect(drawV10(state, 'a', 'b', 0).ok).toBe(true); // 2 はセーフ
    expect(v10ChallengerId(state)).toBeNull();
    expect(state.challengeQueue).toEqual([]);
    expect(v10TurnPlayerId(state)).toBe('b');
    expect(drawV10(state, 'a', 'c', 0)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' }); // 2枚目は引けない
    expect(drawV10(state, 'b', 'c', 2).ok).toBe(true); // 15 セーフ
    expect(drawV10(state, 'c', 'a', 2).ok).toBe(true); // 12 セーフ
    expect(v10TurnPlayerId(state)).toBe('a');
    expect(state.events.some((e) => e.kind === 'challenge')).toBe(false);
    expect(state.challengeQueue).toEqual([]);
  });

  it('offers the chance only on out (once), not on stop; the out is declared by the player drawn from', () => {
    const state = createGameStateV10(['a', 'b', 'c', 'd'], seededRng(31));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15], d: [3, 7, 13] }, [6, 6, 6, 6, 6, 6]);
    stopV10(state, 'a');
    expect(state.challengeQueue).toEqual([]);
    expect(drawV10(state, 'b', 'd', 1).ok).toBe(true); // 7: b の手札にはない → セーフ
    expect(state.challengeQueue).toEqual([]);
    state.players.c!.hand = [card(4), card(13), card(15)];
    expect(drawV10(state, 'c', 'd', 2).ok).toBe(true); // 13 は c の手札にある → アウト
    const out = [...state.events].reverse().find((e) => e.kind === 'draw')!;
    expect(out).toMatchObject({ result: 'out', declaredBy: 'd' });
    expect(state.challengeQueue).toEqual(['c']);
    expect(challengeV10(state, 'c', [4, 13, 15]).ok).toBe(true);
    expect(challengeV10(state, 'c', [4, 13, 15])).toMatchObject({ ok: false, code: 'NO_CHALLENGE' }); // 1回だけ
    expect(state.events.filter((e) => e.kind === 'challenge')).toHaveLength(1);
  });
});
