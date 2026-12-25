import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV12,
  buildV12NumberDecks,
  challengeV12,
  createGameStateV12,
  drawV12,
  guardAddJoinV12,
  guardEscapeV12,
  guardKeepV12,
  guardSwapV12,
  pickSecretV12,
  placeV12,
  stopV12,
  V12_TOTAL_ROUNDS,
  V12_UNCUFFED_BONUS,
  v12BalanceTargets,
  v12ChallengerId,
  v12DeckOfNumber,
  v12FinalScore,
  v12GuessHits,
  v12RoundYears,
  v12TurnPlayerId,
  type GameStateV12,
  type V12Card,
  type V12DeckId,
  type V12GuardKind,
} from '../src/shared/v12/engine.js';
import { decideV12CpuAction } from '../src/shared/v12/cpu.js';
import { toV12View } from '../src/shared/v12/view.js';
import type { CpuLevel } from '../src/shared/cpu/cpuPlayer.js';
import { seededRng } from './rng.js';

let nextId = 5000;
function card(n: number): V12Card {
  const d = v12DeckOfNumber(n);
  return { id: nextId++, deck: d.id, number: n, stars: d.stars, guard: null };
}
function guardCard(kind: V12GuardKind, deck: V12DeckId): V12Card {
  return { id: nextId++, deck, number: 0, stars: 0, guard: kind };
}

/** 全員が自分だけ知っている札を取って、手番に入った状態にする。 */
function started(ids: string[], seed = 1): GameStateV12 {
  const rng = seededRng(seed);
  const state = createGameStateV12(ids, rng);
  for (const id of ids) expect(pickSecretV12(state, id, 'light', rng).ok).toBe(true);
  expect(state.phase).toBe('round_active');
  return state;
}

/** 手札と山札を差し替える(山札は末尾から引く)。看守札は入れない。 */
function setup(state: GameStateV12, hands: Record<string, number[]>, decks: Partial<Record<V12DeckId, V12Card[]>> = {}): void {
  for (const [id, ns] of Object.entries(hands)) state.players[id]!.hand = ns.map(card);
  state.decks = {
    light: decks.light ?? [card(1), card(2)],
    normal: decks.normal ?? [card(7), card(8)],
    heavy: decks.heavy ?? [card(12), card(13)],
  };
}

const HANDS = { a: [1, 7, 12], b: [2, 8, 13], c: [3, 9, 14] };

describe('ver12 setup', () => {
  it('3 decks (18/20/24 = 62 cards), one hand card from each deck, secret card, then one guard per deck', () => {
    const decks = buildV12NumberDecks();
    expect([decks.light.length, decks.normal.length, decks.heavy.length]).toEqual([18, 20, 24]);
    const rng = seededRng(3);
    const state = createGameStateV12(['a', 'b', 'c'], rng);
    expect(state.phase).toBe('secret');
    for (const id of ['a', 'b', 'c']) {
      expect(state.players[id]!.hand.map((c) => c.deck)).toEqual(['light', 'normal', 'heavy']);
    }
    expect(drawV12(state, 'a', 'light')).toMatchObject({ ok: false, code: 'INVALID_PHASE' });
    pickSecretV12(state, 'a', 'heavy', rng);
    expect(toV12View(state, 'a').players[0]!.secret).not.toBeNull();
    expect(toV12View(state, 'b').players[0]!.secret).toBeNull(); // 他の人には見えない
    pickSecretV12(state, 'b', 'light', rng);
    pickSecretV12(state, 'c', 'normal', rng);
    expect(state.phase).toBe('round_active');
    const guards = (['light', 'normal', 'heavy'] as const).map((d) => state.decks[d].filter((c) => c.guard !== null).length);
    expect(guards).toEqual([1, 1, 1]);
    const kinds = (['light', 'normal', 'heavy'] as const).flatMap((d) => state.decks[d].filter((c) => c.guard !== null).map((c) => c.guard));
    expect([...kinds].sort()).toEqual(['add', 'escape', 'swap']);
    expect(state.decks.light.length + state.decks.normal.length + state.decks.heavy.length).toBe(62 - 9 - 3 + 3);
  });
});

describe('ver12 turns', () => {
  it('placing on yourself: the deck ★; same number in hand or field is out', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { heavy: [card(14), card(15)] });
    drawV12(state, 'a', 'heavy'); // 15
    expect(placeV12(state, 'a', null).ok).toBe(true);
    expect(v12RoundYears(state.players.a!)).toBe(4);
    expect(v12TurnPlayerId(state)).toBe('b');
    drawV12(state, 'b', 'heavy'); // 14 → b の手札にない
    placeV12(state, 'b', null);
    drawV12(state, 'c', 'light'); // 2
    placeV12(state, 'c', null);
    state.decks.light.push(card(1));
    drawV12(state, 'a', 'light'); // 1 は a の手札にある → アウト
    placeV12(state, 'a', null);
    expect(state.players.a!.status).toBe('out');
    expect(v12RoundYears(state.players.a!)).toBe(0);
    expect(state.events.at(-1)).toMatchObject({ result: 'out', cause: 'hand', lostYears: 4 });
    expect(v12ChallengerId(state)).toBe('a');
  });

  it('sharing gives ★1 to both; a received card counts as that player\'s field number', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { heavy: [card(15), card(15)] });
    drawV12(state, 'a', 'heavy');
    expect(placeV12(state, 'a', 'b').ok).toBe(true);
    expect(state.players.a!.tokens).toBe(1);
    expect(v12RoundYears(state.players.a!)).toBe(1);
    expect(v12RoundYears(state.players.b!)).toBe(1);
    expect(state.players.b!.received).toBe(1);
    drawV12(state, 'b', 'heavy'); // もう1枚の15 を自分に → 渡された15とかぶってアウト
    placeV12(state, 'b', null);
    expect(state.players.b!.status).toBe('out');
    expect(state.events.at(-1)).toMatchObject({ result: 'out', cause: 'field' });
  });

  it('giving a number the receiver has (hand or field) is a special out for the giver', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { heavy: [card(13)] });
    state.players.a!.field = [{ card: card(7), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'heavy'); // 13 は b の手札にある
    expect(placeV12(state, 'a', 'b').ok).toBe(true);
    expect(state.players.a!.status).toBe('out');
    expect(state.players.b!.field).toEqual([]);
    expect(state.events.at(-1)).toMatchObject({ result: 'specialOut', cause: 'special', lostYears: 3 });
  });

  it('received counts may differ by at most 1 (among players still in, not counting the giver)', () => {
    const state = started(['a', 'b', 'c', 'd']);
    setup(state, { ...HANDS, d: [4, 10, 15] }, { light: [card(5), card(5), card(6), card(6)] });
    drawV12(state, 'a', 'light');
    placeV12(state, 'a', 'b'); // b:1
    drawV12(state, 'b', 'light');
    expect(v12BalanceTargets(state, 'b').sort()).toEqual(['a', 'c', 'd']);
    placeV12(state, 'b', 'c'); // c:1
    drawV12(state, 'c', 'light');
    expect(v12BalanceTargets(state, 'c').sort()).toEqual(['a', 'd']); // b はもう1枚
    expect(placeV12(state, 'c', 'b')).toMatchObject({ ok: false, code: 'INVALID_TARGET' });
    expect(placeV12(state, 'c', 'd').ok).toBe(true);
    stopV12(state, 'd');
    drawV12(state, 'a', 'normal');
    // d は止めたので数えない。a 以外で残っている b・c はどちらも1枚 → どちらにも渡せる
    expect(v12BalanceTargets(state, 'a').sort()).toEqual(['b', 'c']);
    expect(placeV12(state, 'a', 'd')).toMatchObject({ ok: false, code: 'INVALID_TARGET' });
  });

  it('a drawn card cannot be discarded: place or share only; with nobody to share with, you must place it (even into an out)', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [card(5), card(1)], normal: [], heavy: [] });
    state.players.b!.field = [{ card: card(1), fromId: null, bonus: 0 }];
    state.players.c!.hand = [card(1), card(9), card(14)];
    drawV12(state, 'a', 'light'); // 1: a の手札にある。b は場に1、c は手札に1 → 渡せる相手なし
    expect(stopV12(state, 'a')).toMatchObject({ ok: false, code: 'MUST_PLACE' });
    expect(drawV12(state, 'a', 'light')).toMatchObject({ ok: false, code: 'MUST_PLACE' });
    const view = toV12View(state, 'a');
    expect(view.safeGiveTargets).toEqual([]);
    for (const level of ['easy', 'normal', 'hard'] as const) {
      expect(decideV12CpuAction({ playerId: 'a', level, view, rng: seededRng(2) })).toEqual({ type: 'place', toId: null });
    }
    expect(placeV12(state, 'a', null).ok).toBe(true);
    expect(state.players.a!.status).toBe('out');
    challengeV12(state, 'a', null);
    drawV12(state, 'b', 'light'); // 最後の1枚 → 山札が全部尽きて回戦終了
    placeV12(state, 'b', 'c');
    expect(state.phase).toBe('round_end');
  });
});

describe('ver12 guards', () => {
  it('① add: pay the lowest field card, draw, keep → ★ + 2 (or out on the same number); others may pass', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [card(4), guardCard('add', 'light')], heavy: [card(15), card(14)] });
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(10), fromId: 'c', bonus: 0 }];
    state.players.b!.field = [{ card: card(11), fromId: null, bonus: 0 }];
    // c は場が空なので参加できない
    drawV12(state, 'a', 'light');
    expect(state.phase).toBe('guard');
    expect(state.guard!.eligibleIds).toEqual(['a', 'b']);
    expect(guardAddJoinV12(state, 'c', 'heavy')).toMatchObject({ ok: false, code: 'NOT_ELIGIBLE' });
    expect(guardAddJoinV12(state, 'a', 'heavy').ok).toBe(true); // 14 を引く。払うのは渡された10(★1)
    expect(toV12View(state, 'a').guard!.mine!.drawn!.number).toBe(14);
    expect(toV12View(state, 'b').guard!.mine!.drawn).toBeNull(); // 他人の引いた札は見えない
    expect(guardKeepV12(state, 'a', true).ok).toBe(true);
    expect(guardAddJoinV12(state, 'b', null).ok).toBe(true); // 参加しない
    expect(state.phase).toBe('round_active');
    expect(state.players.a!.field.map((f) => f.card.number)).toEqual([9, 14]);
    expect(v12RoundYears(state.players.a!)).toBe(3 + 4 + 2);
    const rec = state.lastGuard!;
    expect(rec.kind).toBe('add');
    expect(rec.results.map((r) => r.outcome)).toEqual(['safe', 'pass']);
    expect(v12TurnPlayerId(state)).toBe('b'); // 引いた人の手番はイベントで終わる
  });

  it('② swap: everyone in drops the lowest field card and blindly places a card from a deck they pick', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [card(5), guardCard('swap', 'light')], normal: [card(10)], heavy: [card(13), card(15)] });
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(4), fromId: null, bonus: 0 }];
    stopV12(state, 'a'); // a は止めたので対象外
    drawV12(state, 'b', 'light');
    expect(state.guard!.eligibleIds).toEqual(['b', 'c']);
    guardSwapV12(state, 'b', 'heavy'); // 15 → セーフ
    guardSwapV12(state, 'c', 'heavy'); // b が先に15を引いたので c は13(c の手札にない → セーフ)
    expect(state.players.b!.field.map((f) => f.card.number)).toEqual([15]);
    expect(state.players.c!.field.map((f) => f.card.number)).toEqual([13]);
    expect(state.players.a!.field.length).toBe(2); // 止めた人は変わらない
    expect(state.lastGuard!.results.map((r) => r.outcome)).toEqual(['safe', 'safe']);
  });

  it('② swap can make you out', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [guardCard('swap', 'light')], heavy: [card(12)] });
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(5), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'light');
    guardSwapV12(state, 'a', 'heavy'); // 12 は a の手札 → アウト
    guardSwapV12(state, 'b', 'normal');
    guardSwapV12(state, 'c', 'normal');
    expect(state.players.a!.status).toBe('out');
    expect(state.lastGuard!.results[0]).toMatchObject({ outcome: 'out', lostYears: 3 });
    expect(v12ChallengerId(state)).toBe('a');
  });

  it('③ escape: pay a field card and name 2 hand numbers to remove the handcuff', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { normal: [card(10), guardCard('escape', 'normal')] });
    state.players.a!.field = [{ card: card(5), fromId: null, bonus: 0 }];
    state.players.b!.field = [{ card: card(6), fromId: null, bonus: 0 }];
    state.players.c!.handcuffed = false; // 外れている人は参加できない
    state.players.c!.field = [{ card: card(4), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'normal');
    expect(state.guard!.eligibleIds).toEqual(['a', 'b']);
    expect(guardEscapeV12(state, 'a', [7, 1]).ok).toBe(true); // 当たり
    expect(guardEscapeV12(state, 'b', [2, 9]).ok).toBe(true); // 9 は外れ
    expect(state.players.a!.handcuffed).toBe(false);
    expect(state.players.b!.handcuffed).toBe(true);
    expect(state.players.a!.field).toEqual([]); // 払った
    expect(state.lastGuard!.results.map((r) => r.outcome)).toEqual(['escaped', 'failed']);
  });
});

describe('ver12 handcuff and scoring', () => {
  it('challenge after out: 2 hand numbers remove the handcuff; stopping gives no chance', () => {
    expect(v12GuessHits([card(1), card(7), card(12)], [12, 1])).toBe(true);
    expect(v12GuessHits([card(1), card(7), card(12)], [1, 1])).toBe(false);
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [card(1)] });
    stopV12(state, 'a');
    expect(state.challengeQueue).toEqual([]);
    drawV12(state, 'b', 'light'); // 1 を b に → b の手札にない
    placeV12(state, 'b', null);
    state.decks.normal.push(card(9));
    drawV12(state, 'c', 'normal'); // 9 は c の手札 → アウト
    placeV12(state, 'c', null);
    expect(challengeV12(state, 'c', [9])).toMatchObject({ ok: false, code: 'INVALID_GUESS' });
    expect(challengeV12(state, 'c', [9, 14]).ok).toBe(true);
    expect(state.players.c!.handcuffed).toBe(false);
    expect(toV12View(state, 'c').players[2]!.hand).not.toBeNull(); // 答えたらオープン
  });

  it('final = R1 + R2 + R3×2 + ★7 if uncuffed (not doubled)', () => {
    const rng = seededRng(9);
    const state = createGameStateV12(['a', 'b', 'c'], rng);
    for (let r = 1; r <= V12_TOTAL_ROUNDS; r++) {
      for (const id of ['a', 'b', 'c']) pickSecretV12(state, id, 'light', rng);
      setup(state, HANDS, { light: [], normal: [], heavy: [card(15)] });
      const first = v12TurnPlayerId(state)!;
      drawV12(state, first, 'heavy');
      placeV12(state, first, null); // ★4 → 山札が全部尽きて回戦終了
      expect(state.phase).toBe('round_end');
      if (r === 3) {
        expect(state.lastRoundSummary!.players.find((p) => p.playerId === first)).toMatchObject({ years: 4, multiplier: 2, weightedYears: 8 });
      }
      advanceFromRoundEndV12(state, rng);
    }
    // 1回戦 a、2回戦 b、3回戦 c が★4
    expect(state.players.a!.total).toBe(4);
    expect(state.players.c!.total).toBe(8);
    state.players.a!.handcuffed = false;
    expect(v12FinalScore(state.players.a!)).toBe(4 + V12_UNCUFFED_BONUS);
    expect(v12FinalScore(state.players.c!)).toBe(8);
  });
});

describe('ver12 CPU', () => {
  it('CPU-only games finish 3 rounds for 3-6 players at every level', () => {
    const levels: CpuLevel[] = ['easy', 'normal', 'hard'];
    for (let n = 3; n <= 6; n++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const rng = seededRng(300 + n);
      const state = createGameStateV12(ids, rng);
      let guard = 0;
      while (state.phase !== 'game_end' && guard++ < 20000) {
        if (state.phase === 'round_end') {
          advanceFromRoundEndV12(state, rng);
          continue;
        }
        let acted = false;
        for (const id of ids) {
          const level = levels[ids.indexOf(id) % 3]!;
          const a = decideV12CpuAction({ playerId: id, level, view: toV12View(state, id), rng });
          if (a === null) continue;
          const r =
            a.type === 'secret'
              ? pickSecretV12(state, id, a.deck, rng)
              : a.type === 'draw'
                ? drawV12(state, id, a.deck)
                : a.type === 'place'
                  ? placeV12(state, id, a.toId)
                  : a.type === 'stop'
                      ? stopV12(state, id)
                      : a.type === 'challenge'
                        ? challengeV12(state, id, a.guess)
                        : a.type === 'guardAddJoin'
                          ? guardAddJoinV12(state, id, a.deck)
                          : a.type === 'guardKeep'
                            ? guardKeepV12(state, id, a.keep)
                            : a.type === 'guardSwap'
                              ? guardSwapV12(state, id, a.deck)
                              : a.type === 'guardEscape'
                                ? guardEscapeV12(state, id, a.guess)
                                : { ok: false as const, code: 'x', message: 'x' };
          expect(r).toEqual({ ok: true });
          acted = true;
          break;
        }
        expect(acted).toBe(true);
      }
      expect(state.phase).toBe('game_end');
      expect(ids.every((id) => state.players[id]!.roundScores.length === 3)).toBe(true);
    }
  });

  it('normal/hard never make a special out, and share instead of placing a sure out', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { heavy: [card(15)] });
    state.players.a!.field = [{ card: card(15), fromId: null, bonus: 0 }];
    state.players.b!.field = [{ card: card(15), fromId: null, bonus: 0 }]; // b には渡せない(同じ数字)
    drawV12(state, 'a', 'heavy');
    for (const level of ['normal', 'hard'] as const) {
      expect(decideV12CpuAction({ playerId: 'a', level, view: toV12View(state, 'a'), rng: seededRng(1) })).toEqual({ type: 'place', toId: 'c' });
    }
  });
});
