import { describe, expect, it } from 'vitest';
import { v10GroupOf } from '../src/shared/v10/engine.js';
import {
  advanceFromRoundEndV11,
  challengeV11,
  createGameStateV11,
  discardV11,
  drawV11,
  placeV11,
  stopV11,
  V11_TOTAL_ROUNDS,
  v11ChallengerId,
  v11FinalScore,
  v11RoundMultiplier,
  v11GiveTargets,
  v11RoundYears,
  v11ShareOf,
  v11TurnPlayerId,
  type GameStateV11,
  type V11Card,
} from '../src/shared/v11/engine.js';
import { decideV11CpuAction } from '../src/shared/v11/cpu.js';
import { toV11View } from '../src/shared/v11/view.js';
import type { CpuLevel } from '../src/shared/cpu/cpuPlayer.js';
import { seededRng } from './rng.js';

let nextId = 1000;
function card(number: number, bonus = false): V11Card {
  const g = v10GroupOf(number);
  return { id: nextId++, number, stars: g.stars + (bonus ? 1 : 0), bonus, group: g.group };
}

/** 手札と山札を差し替える。山札は末尾から引く(deck の最後が次に引く札)。 */
function setup(state: GameStateV11, hands: Record<string, number[]>, deck: V11Card[] | number[] = [1, 1, 2, 2]): void {
  for (const [id, numbers] of Object.entries(hands)) {
    state.players[id]!.hand = [...numbers].sort((a, b) => a - b).map((n) => card(n));
  }
  state.deck = deck.map((c) => (typeof c === 'number' ? card(c) : c));
}

describe('ver11 share values', () => {
  it('★1→1, ★2→1, ★3→2, ★4→2, ★5→2', () => {
    expect([1, 2, 3, 4, 5].map(v11ShareOf)).toEqual([1, 1, 2, 2, 2]);
  });
});

describe('ver11 turns', () => {
  it('keeps hands in dealt order (not sorted); the guess still ignores order', () => {
    let unsorted = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const s = createGameStateV11(['a', 'b', 'c'], seededRng(seed));
      for (const id of ['a', 'b', 'c']) {
        const h = s.players[id]!.hand.map((c) => c.number);
        if (h.some((n, i) => i > 0 && n < h[i - 1]!)) unsorted++;
      }
    }
    expect(unsorted).toBeGreaterThan(0);
    const state = createGameStateV11(['a', 'b', 'c'], seededRng(50));
    state.players.a!.hand = [card(12), card(3), card(7)];
    state.players.a!.status = 'out';
    state.challengeQueue = ['a'];
    expect(challengeV11(state, 'a', [3, 7, 1]).ok).toBe(true); // 順番は問わない。2つ合えば外れる
    expect(state.players.a!.handcuffed).toBe(false);
    expect(state.players.a!.hand.map((c) => c.number)).toEqual([12, 3, 7]); // 並べ替えない
  });

  it('deals 3 fixed cards each, burns 5; draw then place, 1 card per turn', () => {
    const state = createGameStateV11(['a', 'b', 'c'], seededRng(1));
    expect(state.burned).toHaveLength(5);
    expect(state.deck).toHaveLength(53 - 5 - 9);
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [3, 3, 13]);
    expect(placeV11(state, 'a', null)).toMatchObject({ ok: false, code: 'NO_CARD' });
    expect(drawV11(state, 'a').ok).toBe(true);
    expect(drawV11(state, 'a')).toMatchObject({ ok: false, code: 'MUST_PLACE' });
    expect(stopV11(state, 'a')).toMatchObject({ ok: false, code: 'MUST_PLACE' });
    expect(placeV11(state, 'a', null).ok).toBe(true); // 13 ★3 を自分に
    expect(v11RoundYears(state.players.a!)).toBe(3);
    expect(v11TurnPlayerId(state)).toBe('b');
    expect(state.players.b!.hand.map((c) => c.number)).toEqual([2, 9, 14]); // 手札は変わらない
  });

  it('giving: both get the share value; cannot give to someone with the same number, or to stopped players', () => {
    const state = createGameStateV11(['a', 'b', 'c'], seededRng(2));
    const fourteen = card(14, true); // ★5 → 山分け 各2
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [card(3), card(3), fourteen]);
    drawV11(state, 'a');
    expect(v11GiveTargets(state, 'a', fourteen)).toEqual(['c']); // b は手札に14がある
    expect(placeV11(state, 'a', 'b')).toMatchObject({ ok: false, code: 'INVALID_TARGET' });
    expect(placeV11(state, 'a', 'c').ok).toBe(true);
    expect(state.players.a!.tokens).toBe(2);
    expect(state.players.c!.kept).toEqual([{ card: fourteen, fromId: 'a' }]);
    expect(v11RoundYears(state.players.c!)).toBe(2);
    const ev = state.events.at(-1)!;
    expect(ev).toMatchObject({ kind: 'place', toId: 'c', result: 'given', share: 2 });

    stopV11(state, 'b');
    expect(v11TurnPlayerId(state)).toBe('c');
    drawV11(state, 'c'); // 3
    expect(placeV11(state, 'c', 'b')).toMatchObject({ ok: false, code: 'INVALID_TARGET' }); // 止めた人には渡せない
    expect(toV11View(state, 'c').giveTargets).toEqual(['a']);
  });

  it('placing on yourself is out when the number is in your hand or your kept cards (including received ones); loses everything', () => {
    const state = createGameStateV11(['a', 'b', 'c'], seededRng(3));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [3, 3, 6, 13, 13]);
    drawV11(state, 'a');
    placeV11(state, 'a', 'b'); // 13 を b へ: a トークン2、b に渡された 13
    drawV11(state, 'b');
    expect(placeV11(state, 'b', null).ok).toBe(true); // 13 を自分に → 渡された13とかぶってアウト
    expect(state.players.b!.status).toBe('out');
    expect(v11RoundYears(state.players.b!)).toBe(0);
    expect(state.events.at(-1)).toMatchObject({ result: 'out', clashWith: 'kept', lostYears: 2 });
    expect(v11ChallengerId(state)).toBe('b'); // アウトの人だけチャンス
    expect(drawV11(state, 'c')).toMatchObject({ ok: false, code: 'CHALLENGE_PENDING' });
    expect(challengeV11(state, 'b', [2, 9, 1]).ok).toBe(true); // 2つ合えば外れる
    expect(state.players.b!.handcuffed).toBe(false);
    expect(toV11View(state, 'b').players.find((p) => p.playerId === 'b')!.hand).not.toBeNull(); // 答えたらオープン

    drawV11(state, 'c'); // 6
    expect(placeV11(state, 'c', null).ok).toBe(true);
    stopV11(state, 'a');
    expect(state.challengeQueue).toEqual([]); // 止めた人にはチャンスなし
    // 残り1人(c)でも続けられる。渡す相手がいないので自分に置くしかない。
    expect(v11TurnPlayerId(state)).toBe('c');
    state.deck = [card(4), card(5)];
    drawV11(state, 'c');
    expect(toV11View(state, 'c').giveTargets).toEqual([]);
    expect(placeV11(state, 'c', null).ok).toBe(true); // 5 は c の手札にない
    drawV11(state, 'c'); // 4 は手札にある → アウト。山札も尽きる
    placeV11(state, 'c', null);
    expect(state.players.c!.status).toBe('out');
    challengeV11(state, 'c', null);
    expect(state.phase).toBe('round_end');
  });

  it('when the deck runs out, everyone remaining stops', () => {
    const state = createGameStateV11(['a', 'b'], seededRng(4));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14] }, [6]);
    drawV11(state, 'a');
    placeV11(state, 'a', null);
    expect(state.players.a!.status).toBe('stopped');
    expect(state.players.b!.status).toBe('stopped');
    expect(state.phase).toBe('round_end');
    expect(state.lastRoundSummary!.players[0]).toMatchObject({ playerId: 'a', years: 1 });
  });

  it('adds a fixed +★5 (not ×2) for uncuffed players at game end; start player rotates by round', () => {
    const state = createGameStateV11(['a', 'b'], seededRng(5));
    for (let r = 1; r <= V11_TOTAL_ROUNDS; r++) {
      const first = r % 2 === 1 ? 'a' : 'b';
      expect(v11TurnPlayerId(state)).toBe(first);
      setup(state, { a: [1, 2, 4], b: [1, 2, 4] }, [3, 15]);
      drawV11(state, first);
      placeV11(state, first, null); // 15 ★4
      stopV11(state, first === 'a' ? 'b' : 'a');
      stopV11(state, first);
      if (r === 1) state.players.b!.handcuffed = false;
      advanceFromRoundEndV11(state, seededRng(10 + r));
    }
    expect(state.phase).toBe('game_end');
    // a は 1回戦★4 + 3回戦★4×2、b は 2回戦★4 + 手錠の+★5。
    expect(state.players.a!.roundScores).toEqual([4, 0, 4]); // 素点
    expect(state.players.a!.total).toBe(12);
    expect(state.players.b!.total).toBe(4);
    expect(v11FinalScore(state.players.a!)).toBe(12);
    expect(v11FinalScore(state.players.b!)).toBe(9); // 4 + 5
    expect(state.winnerIds).toEqual(['a']);
  });

  it('doubles only the 3rd round; the +★5 for uncuffed players is not doubled', () => {
    expect([1, 2, 3].map(v11RoundMultiplier)).toEqual([1, 1, 2]);
    const state = createGameStateV11(['a', 'b'], seededRng(6));
    for (let r = 1; r <= V11_TOTAL_ROUNDS; r++) {
      const first = r % 2 === 1 ? 'a' : 'b';
      expect(toV11View(state, 'b').roundMultiplier).toBe(r === 3 ? 2 : 1);
      setup(state, { a: [1, 2, 4], b: [1, 2, 4] }, [3, 13]);
      drawV11(state, first);
      placeV11(state, first, null); // 13 ★3
      stopV11(state, first === 'a' ? 'b' : 'a');
      stopV11(state, first);
      if (r === 3) {
        state.players.a!.handcuffed = false;
        const row = state.lastRoundSummary!.players.find((p) => p.playerId === 'a')!;
        expect(row).toMatchObject({ years: 3, multiplier: 2, weightedYears: 6 });
      }
      advanceFromRoundEndV11(state, seededRng(20 + r));
    }
    // a: 1回戦3 + 3回戦3×2 = 9、手錠が外れて +5 → 14(+5 は倍にならない)。b: 2回戦3。
    expect(state.players.a!.total).toBe(9);
    expect(v11FinalScore(state.players.a!)).toBe(14);
    expect(v11FinalScore(state.players.b!)).toBe(3);
  });
});

describe('ver11 discard (owner 12/22)', () => {
  it('can always discard (even when someone could take it); no ★, card goes to the public discard', () => {
    const state = createGameStateV11(['a', 'b', 'c'], seededRng(40));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 14] }, [3, 3, 6, 14]);
    drawV11(state, 'a'); // 14: b も c も手札に14 → 渡せる相手なし
    expect(toV11View(state, 'a').giveTargets).toEqual([]);
    expect(discardV11(state, 'a').ok).toBe(true);
    expect(state.players.a!.kept).toEqual([]);
    expect(state.players.a!.tokens).toBe(0);
    expect(state.discard.map((c) => c.number)).toEqual([14]);
    expect(state.events.at(-1)).toMatchObject({ kind: 'place', playerId: 'a', result: 'discarded' });
    expect(v11TurnPlayerId(state)).toBe('b');

    drawV11(state, 'b'); // 6: a と c に渡せるが、捨ててもよい
    expect(toV11View(state, 'b').giveTargets).toEqual(['a', 'c']);
    expect(discardV11(state, 'b').ok).toBe(true);
    expect(state.players.b!.tokens).toBe(0);
    expect(state.discard.map((c) => c.number)).toEqual([14, 6]);
    expect(discardV11(state, 'c')).toMatchObject({ ok: false, code: 'NO_CARD' });
    drawV11(state, 'c'); // 3
    expect(placeV11(state, 'c', null).ok).toBe(true); // 置くこともできる
  });

  it('can discard when everyone else has stopped; placing is still allowed', () => {
    const state = createGameStateV11(['a', 'b'], seededRng(41));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14] }, [3, 3, 5, 6]);
    stopV11(state, 'a');
    drawV11(state, 'b'); // 6
    expect(discardV11(state, 'b').ok).toBe(true);
    drawV11(state, 'b'); // 5
    expect(placeV11(state, 'b', null).ok).toBe(true);
    expect(v11RoundYears(state.players.b!)).toBe(1); // 5(★1)
  });

  it('CPU (normal/hard) picks the best of place / give / discard(0)', () => {
    const state = createGameStateV11(['a', 'b', 'c'], seededRng(43));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [card(3), card(3), card(15, true)]);
    state.players.a!.kept = [10, 11, 13].map((n) => ({ card: card(n), fromId: null }));
    drawV11(state, 'a'); // 15 ★5: c は手札に15 → b にだけ渡せる。置くと★5×(1−危険) − 危険×★8
    const view = toV11View(state, 'a');
    for (const level of ['normal', 'hard'] as const) {
      const a = decideV11CpuAction({ playerId: 'a', level, view, rng: seededRng(1) });
      // 15 は7枚中5枚が見えていない → 手札にある見込みがあり、今の★8 を失う危険が大きいので、置くより渡す(各★2)
      expect(a).toEqual({ type: 'place', toId: 'b' });
    }
  });

  it('CPU (normal/hard) discards when nobody can take it and placing would be a sure out', () => {
    const state = createGameStateV11(['a', 'b'], seededRng(42));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14] }, [3, 3, 13]);
    state.players.a!.kept = [{ card: card(13), fromId: null }, { card: card(15), fromId: null }];
    state.players.b!.status = 'stopped'; // b はもう止めている
    expect(v11TurnPlayerId(state)).toBe('a');
    drawV11(state, 'a'); // 13: 手元にもう13 → 置くとアウト確実
    for (const level of ['normal', 'hard'] as const) {
      expect(decideV11CpuAction({ playerId: 'a', level, view: toV11View(state, 'a'), rng: seededRng(1) })).toEqual({ type: 'discard' });
    }
  });
});

describe('ver11 CPU', () => {
  it('normal/hard give rather than place a card they already keep; hard gives to the lowest scorer', () => {
    const state = createGameStateV11(['a', 'b', 'c'], seededRng(6));
    setup(state, { a: [1, 7, 12], b: [2, 9, 14], c: [4, 11, 15] }, [3, 3, 10]);
    state.players.a!.kept = [{ card: card(10), fromId: null }];
    state.players.b!.total = 20;
    drawV11(state, 'a'); // 10 (手元にもう10がある → 置くとアウト)
    for (const level of ['normal', 'hard'] as const) {
      const action = decideV11CpuAction({ playerId: 'a', level, view: toV11View(state, 'a'), rng: seededRng(1) });
      expect(action?.type).toBe('place');
      expect(action?.type === 'place' && action.toId).not.toBeNull();
      if (level === 'hard') expect(action).toEqual({ type: 'place', toId: 'c' });
    }
  });

  it('CPU-only games finish 3 rounds for 2-6 players at every level', () => {
    const levels: CpuLevel[] = ['easy', 'normal', 'hard'];
    for (let n = 2; n <= 6; n++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const rng = seededRng(200 + n);
      const state = createGameStateV11(ids, rng);
      let guard = 0;
      while (state.phase !== 'game_end' && guard++ < 5000) {
        if (state.phase === 'round_end') {
          advanceFromRoundEndV11(state, rng);
          continue;
        }
        const actor = v11ChallengerId(state) ?? v11TurnPlayerId(state)!;
        const level = levels[ids.indexOf(actor) % 3]!;
        const action = decideV11CpuAction({ playerId: actor, level, view: toV11View(state, actor), rng })!;
        expect(action).not.toBeNull();
        const r =
          action.type === 'draw'
            ? drawV11(state, actor)
            : action.type === 'place'
              ? placeV11(state, actor, action.toId)
              : action.type === 'discard'
                ? discardV11(state, actor)
              : action.type === 'stop'
                ? stopV11(state, actor)
                : action.type === 'challenge'
                  ? challengeV11(state, actor, action.guess)
                  : { ok: false as const, code: 'x', message: 'x' };
        expect(r.ok).toBe(true);
      }
      expect(state.phase).toBe('game_end');
      expect(ids.every((id) => state.players[id]!.roundScores.length === 3)).toBe(true);
    }
  });
});
