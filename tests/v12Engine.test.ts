import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV12,
  buildV12NumberDecks,
  challengeV12,
  createGameStateV12,
  drawV12,
  guardAddJoinV12,
  guardEscapeV12,
  guardSwapV12,
  guardSwapKeepV12,
  placeV12,
  stopV12,
  V12_TOTAL_ROUNDS,
  V12_UNCUFFED_BONUS,
  v12BalanceTargets,
  v12GiveTargets,
  v12ChallengerId,
  v12DeckOfNumber,
  v12FinalScore,
  v12GuessHits,
  v12RoundYears,
  v12TurnPlayerId,
  v12Winners,
  decidePardonV12,
  V12_PARDON_BONUS,
  v12UprightBonus,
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
  return { id: nextId++, deck: d.id, number: n, stars: d.stars, guard: false };
}
function guardCard(deck: V12DeckId): V12Card {
  return { id: nextId++, deck, number: 0, stars: 0, guard: true };
}

function started(ids: string[], seed = 1): GameStateV12 {
  const state = createGameStateV12(ids, seededRng(seed));
  expect(state.phase).toBe('round_active');
  return state;
}

/**
 * 手札と山札を差し替える(山札は末尾から引く)。看守札は入れない。events で看守イベント山(末尾から引く)も差し替える。
 * 2〜3人の見逃しはここでは使い済みにする(見逃しのテストでは pardon=true)。
 */
function setup(
  state: GameStateV12,
  hands: Record<string, number[]>,
  decks: Partial<Record<V12DeckId, V12Card[]>> = {},
  events: V12GuardKind[] = ['add', 'swap', 'escape'],
  pardon = false,
): void {
  for (const [id, ns] of Object.entries(hands)) state.players[id]!.hand = ns.map(card);
  for (const p of Object.values(state.players)) p.pardonUsed = !pardon;
  state.decks = {
    light: decks.light ?? [card(1), card(2)],
    normal: decks.normal ?? [card(7), card(8)],
    heavy: decks.heavy ?? [card(12), card(13)],
  };
  state.eventDeck = [...events];
}

const HANDS = { a: [1, 7, 12], b: [2, 8, 13], c: [3, 9, 14] };

describe('ver12 setup', () => {
  it('3 decks (18/20/24 = 62 cards), one hand card from each deck, one guard per deck, and a 3-card event deck', () => {
    const decks = buildV12NumberDecks();
    expect([decks.light.length, decks.normal.length, decks.heavy.length]).toEqual([18, 20, 24]);
    const state = createGameStateV12(['a', 'b', 'c'], seededRng(3));
    expect(state.phase).toBe('round_active'); // 自分だけ知っている札の準備はない
    for (const id of ['a', 'b', 'c']) {
      expect(state.players[id]!.hand.map((c) => c.deck)).toEqual(['light', 'normal', 'heavy']);
    }
    const guards = (['light', 'normal', 'heavy'] as const).map((d) => state.decks[d].filter((c) => c.guard).length);
    expect(guards).toEqual([1, 1, 1]);
    expect([...state.eventDeck].sort()).toEqual(['add', 'escape', 'swap']);
    expect(state.decks.light.length + state.decks.normal.length + state.decks.heavy.length).toBe(62 - 9 + 3);
  });
});

describe('ver12 turns', () => {
  it('placing on yourself: the deck ★; same number in hand or an own (upright) card is out', () => {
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

  it('sharing gives ★1 to both; placing a number you received sideways (or placed upright) is an out', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { heavy: [card(13), card(15), card(15)] });
    drawV12(state, 'a', 'heavy');
    expect(placeV12(state, 'a', 'b').ok).toBe(true);
    expect(state.players.a!.tokens).toBe(1);
    expect(v12RoundYears(state.players.a!)).toBe(1);
    expect(v12RoundYears(state.players.b!)).toBe(1);
    expect(state.players.b!.received).toBe(1);
    drawV12(state, 'b', 'heavy'); // 15 を自分に → 横向きに渡された15とかぶってアウト
    placeV12(state, 'b', null);
    expect(state.players.b!.status).toBe('out');
    expect(state.events.at(-1)).toMatchObject({ result: 'out', cause: 'field' });
    challengeV12(state, 'b', null);
    // 縦に置いた札とかぶってもアウト
    drawV12(state, 'c', 'heavy'); // 13
    placeV12(state, 'c', null);
    state.decks.heavy.push(card(13));
    stopV12(state, 'a');
    drawV12(state, 'c', 'heavy'); // もう1枚の13
    placeV12(state, 'c', null);
    expect(state.players.c!.status).toBe('out');
  });

  it('a number the receiver has (hand, upright or sideways field card) cannot be shared (no special out); only players still in', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { heavy: [card(15), card(15), card(13)] });
    drawV12(state, 'a', 'heavy'); // 13 は b の手札にある → b には渡せない
    expect(v12GiveTargets(state, 'a', state.pendingCard!)).toEqual(['c']);
    expect(toV12View(state, 'a').giveTargets).toEqual(['c']);
    expect(placeV12(state, 'a', 'b')).toMatchObject({ ok: false, code: 'SAME_NUMBER' });
    expect(state.players.a!.status).toBe('active'); // 特殊アウトはない
    expect(placeV12(state, 'a', 'c').ok).toBe(true);
    // a の場に横向きの15がある(渡された札も数字として数える)
    state.players.a!.field = [{ card: card(15), fromId: 'c', bonus: 0 }];
    drawV12(state, 'b', 'heavy'); // 15: 枚数の差で渡せるのは a だけだが、a の場に15 → 渡せる相手なし
    expect(v12BalanceTargets(state, 'b')).toEqual(['a']);
    expect(toV12View(state, 'b').giveTargets).toEqual([]);
    expect(placeV12(state, 'b', 'a')).toMatchObject({ ok: false, code: 'SAME_NUMBER' });
    expect(placeV12(state, 'b', null).ok).toBe(true); // 自分に置くしかない
    stopV12(state, 'c');
    stopV12(state, 'a');
    state.decks.heavy.push(card(13));
    drawV12(state, 'b', 'heavy');
    expect(v12BalanceTargets(state, 'b')).toEqual([]); // 止めた a・c には渡せない
    expect(placeV12(state, 'b', 'c')).toMatchObject({ ok: false, code: 'INVALID_TARGET' });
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

  it('a drawn card cannot be discarded; with nobody left to share with, you must place it (even into an out)', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [card(5), card(1)], normal: [], heavy: [] });
    state.players.b!.status = 'stopped';
    state.players.c!.status = 'stopped';
    drawV12(state, 'a', 'light'); // 1: a の手札にある。ほかに続けている人がいない
    expect(stopV12(state, 'a')).toMatchObject({ ok: false, code: 'MUST_PLACE' });
    const view = toV12View(state, 'a');
    expect(view.balanceTargets).toEqual([]);
    for (const level of ['easy', 'normal', 'hard'] as const) {
      expect(decideV12CpuAction({ playerId: 'a', level, view, rng: seededRng(2) })).toEqual({ type: 'place', toId: null });
    }
    expect(placeV12(state, 'a', null).ok).toBe(true);
    expect(state.players.a!.status).toBe('out');
  });
});

describe('ver12 guards (guard card → draw from the event deck)', () => {
  it('each guard card draws the next event; the 3 events of a round never repeat', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [guardCard('light')], normal: [guardCard('normal')], heavy: [guardCard('heavy')] }, ['escape', 'swap', 'add']);
    const kinds: V12GuardKind[] = [];
    // 看守札を引いても手番は終わらないので、a が続けて3枚引く。
    for (const [id, deck] of [['a', 'light'], ['a', 'normal'], ['a', 'heavy']] as const) {
      expect(drawV12(state, id, deck).ok).toBe(true);
      if (state.guard !== null) {
        kinds.push(state.guard.kind);
        for (const e of state.guard.eligibleIds) {
          if (state.guard?.kind === 'add') guardAddJoinV12(state, e, null);
          else if (state.guard?.kind === 'swap') guardSwapV12(state, e, null);
          else if (state.guard?.kind === 'escape') guardEscapeV12(state, e, null);
        }
      } else {
        kinds.push(state.lastGuard!.kind);
      }
    }
    expect(kinds).toEqual(['add', 'swap', 'escape']);
    expect(state.eventDeck).toEqual([]);
  });

  it('① add: anyone not stopped joins without paying (out players too); a safe card goes to the field with ★ + 1, an out player scores ★1 only', () => {
    const state = started(['a', 'b', 'c', 'd']);
    setup(state, { ...HANDS, d: [4, 10, 15] }, { light: [card(4), guardCard('light')], heavy: [card(15), card(14)], normal: [card(10), card(11)] }, ['add']);
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(10), fromId: 'c', bonus: 0 }];
    state.players.b!.field = [{ card: card(11), fromId: null, bonus: 0 }];
    state.players.d!.status = 'out'; // アウト中(場は空)
    state.players.c!.status = 'stopped'; // 止めた人は参加しない
    drawV12(state, 'a', 'light');
    expect(state.phase).toBe('guard');
    expect(state.guard!.kind).toBe('add');
    expect(state.guard!.eligibleIds).toEqual(['a', 'b', 'd']);
    expect(guardAddJoinV12(state, 'c', 'heavy')).toMatchObject({ ok: false, code: 'NOT_ELIGIBLE' });
    expect(guardAddJoinV12(state, 'a', 'heavy').ok).toBe(true); // 場の札は払わない
    expect(toV12View(state, 'a').guard!.mine!.drawn).toBeNull(); // 本人にもまだ見えない
    expect(guardAddJoinV12(state, 'b', null).ok).toBe(true); // 参加しない
    expect(guardAddJoinV12(state, 'd', 'normal').ok).toBe(true); // 11(d の手札にない)
    expect(state.phase).toBe('round_active');
    expect(state.players.a!.field.map((f) => f.card.number)).toEqual([9, 10, 14]);
    expect(v12RoundYears(state.players.a!)).toBe(3 + 1 + 4 + 1);
    expect(state.players.d!.field).toEqual([]); // アウト中なので場には置かない
    expect(v12RoundYears(state.players.d!)).toBe(1);
    expect(state.lastGuard!.results.map((r) => r.outcome)).toEqual(['safe', 'pass', 'outBonus']);
    expect(v12TurnPlayerId(state)).toBe('a'); // 看守札を引いても手番は終わらない(イベントのあと引いた人が続ける)
  });

  it('① add: no keep/discard choice — cards are drawn and opened together once everyone has chosen; a clash is an out', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [guardCard('light')], heavy: [card(13), card(14)] }, ['add']);
    state.players.b!.field = [{ card: card(9), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'light');
    guardAddJoinV12(state, 'a', 'heavy');
    guardAddJoinV12(state, 'b', 'heavy');
    expect(state.decks.heavy.length).toBe(2); // まだ誰も引いていない
    expect(toV12View(state, 'b').guard!.mine!.drawn).toBeNull();
    guardAddJoinV12(state, 'c', null); // 全員そろう → せーので一斉にオープン
    expect(state.phase).toBe('round_active');
    // 席順に引く: a は14(セーフ → ★4+1)、b は13(手札にある → アウト)
    expect(v12RoundYears(state.players.a!)).toBe(4 + 1);
    expect(state.players.b!.status).toBe('out');
    expect(state.lastGuard!.results.map((r) => [r.playerId, r.outcome, r.drawn?.number])).toEqual([
      ['a', 'safe', 14],
      ['b', 'out', 13],
      ['c', 'pass', undefined],
    ]);
  });

  it('① add: an out player who reveals a hand number gets nothing', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [guardCard('light')], heavy: [card(14)] }, ['add']);
    state.players.c!.status = 'out';
    drawV12(state, 'a', 'light');
    expect(state.guard!.eligibleIds).toEqual(['a', 'b', 'c']); // 場が空でも参加できる
    guardAddJoinV12(state, 'a', null);
    guardAddJoinV12(state, 'b', null);
    guardAddJoinV12(state, 'c', 'heavy'); // 14 は c の手札
    expect(state.lastGuard!.results.map((r) => r.outcome)).toEqual(['pass', 'pass', 'outMiss']);
    expect(v12RoundYears(state.players.c!)).toBe(0);
  });

  it('② swap: those who join discard a field card, draw from a deck they pick and see it, then place it; an empty field cannot join', () => {
    const state = started(['a', 'b', 'c', 'd']);
    setup(state, { ...HANDS, d: [4, 10, 15] }, { light: [card(5), guardCard('light')], normal: [card(10)], heavy: [card(13), card(15)] }, ['swap']);
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(4), fromId: null, bonus: 0 }];
    state.players.b!.field = [{ card: card(6), fromId: null, bonus: 0 }];
    state.players.c!.field = [{ card: card(5), fromId: null, bonus: 0 }];
    stopV12(state, 'a'); // a は止めたので対象外
    drawV12(state, 'b', 'light');
    expect(state.guard!.eligibleIds).toEqual(['b', 'c']); // d は場が空なので参加できない
    guardSwapV12(state, 'b', 'heavy'); // 6 を捨てて 15 を引く(本人だけ見る)
    expect(toV12View(state, 'b').guard!.mine!.drawn!.number).toBe(15);
    expect(toV12View(state, 'c').guard!.mine!.drawn).toBeNull();
    guardSwapKeepV12(state, 'b', true); // 置く → セーフ
    guardSwapV12(state, 'c', null); // 参加しない
    expect(state.players.b!.field.map((f) => f.card.number)).toEqual([15]);
    expect(state.players.c!.field.map((f) => f.card.number)).toEqual([5]); // 変わらない
    expect(state.players.a!.field.length).toBe(2); // 止めた人は変わらない
    expect(state.lastGuard!.results.map((r) => r.outcome)).toEqual(['safe', 'pass']);
  });

  it('② swap: you see the drawn card first; a card you do not place is discarded face-down (hidden from others)', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [guardCard('light')], heavy: [card(15), card(12)] }, ['swap']);
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(5), fromId: null, bonus: 0 }];
    state.players.b!.field = [{ card: card(6), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'light');
    guardSwapV12(state, 'a', 'heavy'); // 5 を捨てて 12(a の手札にある)を見る
    expect(toV12View(state, 'a').guard!.mine!.drawn!.number).toBe(12);
    guardSwapKeepV12(state, 'a', false); // 置かずに伏せたまま捨てる → アウトにならない
    guardSwapV12(state, 'b', 'heavy'); // 15
    guardSwapKeepV12(state, 'b', true);
    expect(state.players.a!.status).toBe('active');
    expect(state.players.a!.field.map((f) => f.card.number)).toEqual([9]);
    expect(state.players.b!.field.map((f) => f.card.number)).toEqual([15]);
    expect(toV12View(state, 'b').lastGuard!.results[0]).toMatchObject({ playerId: 'a', outcome: 'discarded', drawn: null });
    expect(toV12View(state, 'a').lastGuard!.results[0]!.drawn!.number).toBe(12); // 本人には見える
    expect(toV12View(state, 'a').lastGuard!.results[1]!.drawn!.number).toBe(15); // 置いた札は全員に見える
  });

  it('② swap can make you out', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [guardCard('light')], heavy: [card(12)] }, ['swap']);
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(5), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'light');
    guardSwapV12(state, 'a', 'heavy'); // 12 は a の手札
    guardSwapKeepV12(state, 'a', true); // それでも置く → アウト
    guardSwapV12(state, 'b', 'normal');
    guardSwapV12(state, 'c', 'normal');
    expect(state.players.a!.status).toBe('out');
    expect(state.lastGuard!.results[0]).toMatchObject({ outcome: 'out', lostYears: 3 });
    expect(v12ChallengerId(state)).toBe('a');
  });

  it('③ escape: pay a field card and name 2 hand numbers to remove the handcuff', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { normal: [card(10), guardCard('normal')] }, ['escape']);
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

describe('ver12 guard events keep the drawer turn', () => {
  it('after the event the drawer continues (draw again or stop); if the drawer went out in the event, the turn passes', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [card(5), guardCard('light')], heavy: [card(15), card(12)] }, ['add', 'add']);
    drawV12(state, 'a', 'light'); // 看守 → ①
    guardAddJoinV12(state, 'a', null);
    guardAddJoinV12(state, 'b', null);
    guardAddJoinV12(state, 'c', null);
    expect(v12TurnPlayerId(state)).toBe('a');
    expect(drawV12(state, 'a', 'light').ok).toBe(true); // 続けて引ける(5)
    expect(placeV12(state, 'a', null).ok).toBe(true);
    expect(v12TurnPlayerId(state)).toBe('b');

    const s2 = started(['a', 'b', 'c']);
    setup(s2, HANDS, { light: [card(5), guardCard('light')], heavy: [card(15), card(12)] }, ['add']);
    drawV12(s2, 'a', 'light'); // 看守 → ①
    guardAddJoinV12(s2, 'a', 'heavy'); // 12 は a の手札 → アウト(みのがし札は使い済み)
    guardAddJoinV12(s2, 'b', null);
    guardAddJoinV12(s2, 'c', null);
    expect(s2.players.a!.status).toBe('out');
    challengeV12(s2, 'a', null);
    expect(v12TurnPlayerId(s2)).toBe('b'); // アウトしたので手番は次の人へ
  });

  it('with the みのがし札 used in the event, the drawer keeps the turn (that deck is blocked)', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [card(5), guardCard('light')], heavy: [card(15), card(12)] }, ['add'], true);
    drawV12(state, 'a', 'light');
    guardAddJoinV12(state, 'a', 'heavy'); // 12 は a の手札
    guardAddJoinV12(state, 'b', null);
    guardAddJoinV12(state, 'c', null);
    decidePardonV12(state, 'a', true);
    expect(v12TurnPlayerId(state)).toBe('a');
    expect(drawV12(state, 'a', 'heavy')).toMatchObject({ ok: false, code: 'BLOCKED_DECK' });
    expect(drawV12(state, 'a', 'light').ok).toBe(true);
  });
});

describe('ver12 guard events: you choose which field card to discard', () => {
  it('② swap / ③ escape each discard the field card the player picks (upright or sideways); an unknown card is refused', () => {
    const swap = started(['a', 'b', 'c']);
    setup(swap, HANDS, { light: [guardCard('light')], heavy: [card(15), card(14), card(13)], normal: [card(11), card(10)] }, ['swap']);
    const keep = card(4);
    const drop = card(9);
    swap.players.a!.field = [{ card: keep, fromId: null, bonus: 0 }, { card: drop, fromId: null, bonus: 0 }];
    drawV12(swap, 'a', 'light');
    expect(guardSwapV12(swap, 'a', 'normal', 99999)).toMatchObject({ ok: false, code: 'INVALID_PAY' });
    guardSwapV12(swap, 'a', 'normal', drop.id); // ★3 の9 を捨てる(一番低い札ではない)
    guardSwapKeepV12(swap, 'a', true);
    guardSwapV12(swap, 'b', 'heavy');
    guardSwapV12(swap, 'c', 'normal');
    expect(swap.players.a!.field.map((f) => f.card.number)).toEqual([4, 10]);
    expect(swap.lastGuard!.results[0]!.paid?.number).toBe(9);

    const esc = started(['a', 'b', 'c']);
    setup(esc, HANDS, { normal: [card(10), guardCard('normal')] }, ['escape']);
    const pay = card(14);
    esc.players.a!.field = [{ card: card(5), fromId: null, bonus: 0 }, { card: pay, fromId: null, bonus: 0 }];
    drawV12(esc, 'a', 'normal');
    expect(guardEscapeV12(esc, 'a', [7, 1], pay.id).ok).toBe(true);
    expect(esc.players.a!.field.map((f) => f.card.number)).toEqual([5]);
    expect(esc.players.a!.handcuffed).toBe(false);
  });
});

describe('ver12 みのがし札 (1 per player, once per game, any player count)', () => {
  it('at the moment of an out you choose: use it (card discarded, turn ends, that deck blocked this round) or take the out', () => {
    const state = started(['a', 'b', 'c', 'd']);
    setup(state, { ...HANDS, d: [4, 10, 15] }, { light: [card(5), card(1)], normal: [card(10), card(7)], heavy: [card(14)] }, ['add'], true);
    state.players.a!.field = [{ card: card(11), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'light'); // 1 は a の手札
    expect(placeV12(state, 'a', null).ok).toBe(true);
    const ask = toV12View(state, 'b').pardonAsk;
    expect(ask).toMatchObject({ playerId: 'a', cause: 'hand' });
    expect(ask!.card.number).toBe(1);
    expect(v12TurnPlayerId(state)).toBeNull(); // 答えるまで進まない
    expect(drawV12(state, 'b', 'heavy')).toMatchObject({ ok: false });
    expect(decidePardonV12(state, 'b', true)).toMatchObject({ ok: false, code: 'NO_PARDON' });
    expect(decidePardonV12(state, 'a', true).ok).toBe(true);
    expect(state.players.a!).toMatchObject({ status: 'active', pardonUsed: true, blockedDeck: 'light' });
    expect(v12RoundYears(state.players.a!)).toBe(3); // 場の★は守られた
    expect(state.discard.map((c) => c.number)).toEqual([1]);
    expect(state.events.at(-1)).toMatchObject({ result: 'pardoned', cause: 'hand' });
    expect(v12TurnPlayerId(state)).toBe('b'); // 手番は終わる
    stopV12(state, 'b');
    stopV12(state, 'c');
    stopV12(state, 'd');
    expect(drawV12(state, 'a', 'light')).toMatchObject({ ok: false, code: 'BLOCKED_DECK' });
    drawV12(state, 'a', 'normal'); // 7 は a の手札 → もうみのがし札は無いのでアウト
    placeV12(state, 'a', null);
    expect(state.pardonQueue).toEqual([]);
    expect(state.players.a!.status).toBe('out');
  });

  it('choosing not to use it is an out, and the card stays for later', () => {
    const state = started(['a', 'b']);
    setup(state, { a: [1, 7, 12], b: [2, 8, 13] }, { light: [card(5), card(1)] }, ['add'], true);
    drawV12(state, 'a', 'light');
    placeV12(state, 'a', null);
    expect(decidePardonV12(state, 'a', false).ok).toBe(true);
    expect(state.players.a!).toMatchObject({ status: 'out', pardonUsed: false, blockedDeck: null });
    expect(state.events.at(-1)).toMatchObject({ result: 'out', cause: 'hand' });
  });

  it('also when an event places a card: the event waits for the answer, then all results open together', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { light: [guardCard('light')], heavy: [card(15), card(12)], normal: [card(11), card(10)] }, ['add', 'swap'], true);
    state.players.a!.field = [{ card: card(9), fromId: null, bonus: 0 }, { card: card(5), fromId: null, bonus: 0 }];
    drawV12(state, 'a', 'light'); // 看守 → ②罪の交換
    guardSwapV12(state, 'a', 'heavy'); // 12 は a の手札(場に札があるのは a だけ)
    guardSwapKeepV12(state, 'a', true); // 置く → みのがし札を使うか聞かれる
    expect(state.lastGuard).toBeNull(); // 結果はまだ出ない
    expect(toV12View(state, 'c').pardonAsk).toMatchObject({ playerId: 'a' });
    expect(decidePardonV12(state, 'a', true).ok).toBe(true);
    expect(state.players.a!.status).toBe('active');
    expect(state.players.a!.blockedDeck).toBe('heavy');
    expect(state.lastGuard!.results[0]).toMatchObject({ playerId: 'a', outcome: 'pardoned' });
    expect(state.phase).toBe('round_active');
    expect(v12TurnPlayerId(state)).toBe('a'); // みのがし札を使ったので、引いた人の手番が続く
  });

  it('it is once per game; the blocked deck resets each round; unused gives +★5 at the end (not doubled)', () => {
    const rng = seededRng(5);
    const three = createGameStateV12(['a', 'b', 'c'], rng);
    three.players.a!.pardonUsed = true;
    three.players.a!.blockedDeck = 'light';
    for (const id of ['a', 'b', 'c']) three.players[id]!.status = 'stopped';
    three.phase = 'round_end';
    advanceFromRoundEndV12(three, rng);
    expect(three.players.a!).toMatchObject({ pardonUsed: true, blockedDeck: null });
    three.players.a!.total = 10;
    three.players.b!.total = 10;
    expect(v12FinalScore(three.players.a!)).toBe(10);
    expect(v12FinalScore(three.players.b!)).toBe(10 + V12_PARDON_BONUS);
    const view = toV12View(three, 'a');
    expect(view.players.map((p) => p.prisonerNo)).toEqual([1, 2, 3]);
  });

  it('CPU uses it when this round\'s field ★ (with the round 3 upright bonus) is more than 5', () => {
    const state = started(['a', 'b', 'c', 'd']);
    setup(state, { ...HANDS, d: [4, 10, 15] }, { light: [card(5), card(1), card(1)] }, ['add'], true);
    state.players.a!.field = [{ card: card(11), fromId: null, bonus: 0 }]; // ★3
    drawV12(state, 'a', 'light');
    placeV12(state, 'a', null);
    expect(decideV12CpuAction({ playerId: 'a', level: 'normal', view: toV12View(state, 'a'), rng: seededRng(1) })).toEqual({ type: 'pardon', use: false });
    state.players.a!.field.push({ card: card(14), fromId: null, bonus: 0 }); // ★3+4=7
    expect(decideV12CpuAction({ playerId: 'a', level: 'hard', view: toV12View(state, 'a'), rng: seededRng(1) })).toEqual({ type: 'pardon', use: true });
    expect(decideV12CpuAction({ playerId: 'b', level: 'hard', view: toV12View(state, 'b'), rng: seededRng(1) })).toBeNull();
  });
});

describe('ver12 handcuff, scoring and start player', () => {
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

  it('final = R1 + R2 + R3 (+★1 per upright card in round 3); at the end +★7 if uncuffed; start player rotates when nobody went out', () => {
    const rng = seededRng(9);
    const state = createGameStateV12(['a', 'b', 'c', 'd'], rng);
    for (let r = 1; r <= V12_TOTAL_ROUNDS; r++) {
      setup(state, { ...HANDS, d: [4, 10, 14] }, { light: [], normal: [], heavy: [card(15)] });
      const first = v12TurnPlayerId(state)!;
      expect(first).toBe(['a', 'b', 'c'][r - 1]);
      expect(toV12View(state, first).uprightBonusPerCard).toBe(r === 3 ? 1 : 0);
      drawV12(state, first, 'heavy');
      placeV12(state, first, null); // ★4 → 山札が全部尽きて回戦終了
      expect(state.phase).toBe('round_end');
      if (r === 3) {
        // 縦の札1枚 → ★4+1
        expect(state.lastRoundSummary!.players.find((p) => p.playerId === first)).toMatchObject({ years: 5, uprightBonus: 1 });
      }
      advanceFromRoundEndV12(state, rng);
    }
    expect(state.players.a!.total).toBe(4);
    expect(state.players.c!.total).toBe(5);
    expect(state.players.c!.uprightBonusTotal).toBe(1);
    state.players.a!.handcuffed = false;
    expect(v12FinalScore(state.players.a!)).toBe(4 + V12_UNCUFFED_BONUS);
    expect(v12FinalScore(state.players.c!)).toBe(5);
  });

  it('round 3 bonus counts only upright cards (not sideways ones), the same for 2-3 players, and 0 when out', () => {
    for (const ids of [['a', 'b', 'c'], ['a', 'b', 'c', 'd']]) {
      const rng = seededRng(29);
      const state = createGameStateV12(ids, rng);
      state.roundNo = 3;
      const a = state.players.a!;
      a.field = [
        { card: card(15), fromId: null, bonus: 0 },
        { card: card(9), fromId: null, bonus: 0 },
        { card: card(5), fromId: 'b', bonus: 0 },
      ];
      expect(v12UprightBonus(a, 3)).toBe(2); // 横向きの5は数えない
      expect(v12UprightBonus(a, 2)).toBe(0);
      expect(toV12View(state, 'a').players[0]).toMatchObject({ roundYears: 4 + 3 + 1 + 2, uprightBonus: 2 });
      a.status = 'out';
      expect(v12UprightBonus(a, 3)).toBe(0);
    }
  });


  it('the first player to go out starts the next round', () => {
    const rng = seededRng(10);
    const state = createGameStateV12(['a', 'b', 'c'], rng);
    setup(state, HANDS, { light: [card(5), card(4)], normal: [card(10)], heavy: [card(15)] });
    drawV12(state, 'a', 'heavy');
    placeV12(state, 'a', 'b'); // a は山分け
    drawV12(state, 'b', 'light'); // 4
    placeV12(state, 'b', 'c'); // b も山分け
    drawV12(state, 'c', 'light'); // 5
    placeV12(state, 'c', null);
    state.decks.normal.push(card(7));
    drawV12(state, 'a', 'normal'); // 7 は a の手札 → a が最初にアウト
    placeV12(state, 'a', null);
    challengeV12(state, 'a', null);
    stopV12(state, 'b');
    stopV12(state, 'c');
    expect(state.phase).toBe('round_end');
    advanceFromRoundEndV12(state, rng);
    expect(v12TurnPlayerId(state)).toBe('a'); // 順番なら b だが、最初にアウトした a から
  });

  it('a tie goes to the uncuffed player; if that also ties, everyone tied wins', () => {
    const state = started(['a', 'b', 'c']);
    state.players.a!.total = 10;
    state.players.b!.total = 3; // 3 + 7 = 10
    state.players.b!.handcuffed = false;
    state.players.c!.total = 9;
    expect(v12Winners(state)).toEqual(['b']);
    state.players.a!.handcuffed = false;
    state.players.a!.total = 3;
    expect(v12Winners(state)).toEqual(['a', 'b']);
    state.players.a!.handcuffed = true;
    state.players.b!.handcuffed = true;
    state.players.a!.total = 9;
    expect(v12Winners(state)).toEqual(['a', 'c']);
  });
});

describe('ver12 CPU', () => {
  it('CPU-only games finish 3 rounds for 2-6 players at every level', () => {
    const levels: CpuLevel[] = ['easy', 'normal', 'hard'];
    for (let n = 2; n <= 6; n++) {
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
            a.type === 'draw'
              ? drawV12(state, id, a.deck)
              : a.type === 'place'
                ? placeV12(state, id, a.toId)
                : a.type === 'pardon'
                ? decidePardonV12(state, id, a.use)
                : a.type === 'stop'
                  ? stopV12(state, id)
                  : a.type === 'challenge'
                    ? challengeV12(state, id, a.guess)
                    : a.type === 'guardAddJoin'
                      ? guardAddJoinV12(state, id, a.deck)
                      : a.type === 'guardSwap'
                          ? guardSwapV12(state, id, a.deck)
                          : a.type === 'guardSwapKeep'
                            ? guardSwapKeepV12(state, id, a.keep)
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

  it('normal/hard share instead of placing a sure out; hard shares with the lowest scorer', () => {
    const state = started(['a', 'b', 'c']);
    setup(state, HANDS, { heavy: [card(15)] });
    state.players.a!.field = [{ card: card(15), fromId: null, bonus: 0 }];
    state.players.b!.total = 20;
    drawV12(state, 'a', 'heavy');
    const normal = decideV12CpuAction({ playerId: 'a', level: 'normal', view: toV12View(state, 'a'), rng: seededRng(1) });
    expect(normal?.type === 'place' && normal.toId).not.toBeNull();
    expect(decideV12CpuAction({ playerId: 'a', level: 'hard', view: toV12View(state, 'a'), rng: seededRng(1) })).toEqual({ type: 'place', toId: 'c' });
  });
});
