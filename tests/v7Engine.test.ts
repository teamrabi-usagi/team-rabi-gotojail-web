import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV7,
  compositionFor,
  createGameStateV7,
  decideWinnersV7,
  drawKeyV7,
  finishRoundIfReadyV7,
  flipCardV7,
  markRoundResultReadV7,
  outCardsFor,
  passBuyV7,
  rollDieV7,
  stopV7,
  type GameStateV7,
  type V7Card,
  type V7PlayerState,
} from '../src/shared/v7/engine.js';
import { toV7View } from '../src/shared/v7/view.js';
import { seededRng } from './rng.js';

const ids = ['a', 'b', 'c'];

/** このファイルの既存のテストは同時モードで見る(手番順は v7Turns.test.ts)。 */
function newGame(seed = 1): GameStateV7 {
  return createGameStateV7(ids, seededRng(seed), 0, 'simultaneous');
}

function player(state: GameStateV7, id: string): V7PlayerState {
  return state.players[id] as V7PlayerState;
}

/** 手札を指定の並びに差し替える(テスト用)。 */
function setHand(state: GameStateV7, id: string, hand: V7Card[]): void {
  const p = player(state, id);
  p.hand = hand;
  p.flipped = hand.map(() => false);
}

const R = (years: number): V7Card => ({ kind: 'relief', years });
const out = (art: number, value = 1): V7Card => ({ kind: 'out', value, art });
const O0 = out(0);
const O1 = out(1);
const O2 = out(2);
/** 2アウト。 */
const D = out(3, 2);
const G: V7Card = { kind: 'guard' };

/** 買うフェーズを全員パスで終わらせて dice へ。 */
function toDice(state: GameStateV7): void {
  while (state.phase === 'buy') passBuyV7(state, state.buyTurnId!);
}

/** 指定の値を順に返す乱数(ダイス用)。 */
function fixedRng(...values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length] as number;
}

describe('ver7 setup and hands', () => {
  it('starts everyone at 40 years, cuffed, with only their prisoner number OK', () => {
    const s = newGame();
    expect(ids.map((id) => player(s, id).prisonerNumber)).toEqual([1, 2, 3]);
    for (const id of ids) {
      const p = player(s, id);
      expect(p.sentence).toBe(40);
      expect(p.cuffed).toBe(true);
      expect(p.okFaces).toEqual([p.prisonerNumber]);
    }
  });

  it('deals 3 relief cards (round r: r, r+1, r+2), 3 outs and 1 guard, shuffled', () => {
    const s = newGame();
    const p = player(s, 'a');
    expect(p.hand).toHaveLength(7);
    expect(p.hand.filter((c) => c.kind === 'relief').map((c) => (c.kind === 'relief' ? c.years : 0)).sort()).toEqual([1, 2, 3]);
    expect(p.hand.filter((c) => c.kind === 'out')).toHaveLength(3);
    expect(p.hand.every((c) => c.kind !== 'out' || c.value === 1)).toBe(true);
    expect(p.hand.filter((c) => c.kind === 'guard')).toHaveLength(1);
    expect(compositionFor(4, 0).reliefYears).toEqual([4, 5, 6]);
  });

  it('caps the hand at 8 cards: received outs past that turn out cards into double outs (received 1..5, then no more)', () => {
    expect(outCardsFor(0)).toEqual({ outs: 3, doubleOuts: 0 });
    expect(outCardsFor(1)).toEqual({ outs: 4, doubleOuts: 0 });
    expect(outCardsFor(2)).toEqual({ outs: 4, doubleOuts: 1 });
    expect(outCardsFor(3)).toEqual({ outs: 4, doubleOuts: 2 });
    expect(outCardsFor(4)).toEqual({ outs: 4, doubleOuts: 3 });
    expect(outCardsFor(5)).toEqual({ outs: 4, doubleOuts: 4 });
    expect(outCardsFor(6)).toEqual({ outs: 4, doubleOuts: 4 });
    for (let extra = 1; extra <= 5; extra++) {
      const s = newGame(extra);
      player(s, 'a').extraOuts = extra;
      s.phase = 'round_end';
      advanceFromRoundEndV7(s, seededRng(10 + extra), 0);
      const hand = player(s, 'a').hand;
      const outs = hand.filter((c) => c.kind === 'out');
      expect(hand).toHaveLength(Math.min(8, 7 + extra));
      expect(outs.reduce((a, c) => a + (c.kind === 'out' ? c.value : 0), 0)).toBe(3 + extra);
      expect(outs.filter((c) => c.kind === 'out' && c.value === 2)).toHaveLength(Math.max(0, extra - 1));
      expect(player(s, 'a').composition).toMatchObject({ outs: outs.length, doubleOuts: Math.max(0, extra - 1) });
    }
  });

  it('gives one out to every player tied for the top total relief at the end of each round, carried into every later round', () => {
    const s = newGame();
    setHand(s, 'a', [R(3), O0, O1, O2, G, R(1), R(2)]);
    setHand(s, 'b', [R(3), O0, O1, O2, G, R(1), R(2)]);
    setHand(s, 'c', [R(2), O0, O1, O2, G, R(1), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'b', 0, 1);
    flipCardV7(s, 'c', 0, 1);
    for (const id of ids) stopV7(s, id, 1);
    expect(ids.map((id) => player(s, id).extraOuts)).toEqual([1, 1, 0]);
    expect(s.lastRoundSummary!.players.map((p) => p.gotOut)).toEqual([true, true, false]);
    toDice(s);
    for (const id of ids) rollDieV7(s, id, fixedRng(11.5 / 12));
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(2), 2);
    expect(s.roundNo).toBe(2);
    expect(player(s, 'a').hand.filter((c) => c.kind === 'out')).toHaveLength(4);
    expect(player(s, 'b').composition.outs).toBe(4);
    expect(player(s, 'c').hand.filter((c) => c.kind === 'out')).toHaveLength(3);
    expect(player(s, 'a').hand.filter((c) => c.kind === 'relief').map((c) => (c.kind === 'relief' ? c.years : 0)).sort()).toEqual([2, 3, 4]);
    expect(player(s, 'a').hand.filter((c) => c.kind === 'guard')).toHaveLength(1);

    // 2R: c が4年減刑(累計6年)で単独トップ → c が1枚。累計で見るので a・b(累計3年)はもらわない。
    setHand(s, 'c', [R(4), O0, O1, O2, G, R(2), R(3)]);
    flipCardV7(s, 'c', 0, 3);
    for (const id of ids) stopV7(s, id, 3);
    expect(s.lastRoundSummary!.players.map((p) => p.gotOut)).toEqual([false, false, true]);
    toDice(s);
    for (const id of ids) rollDieV7(s, id, fixedRng(11.5 / 12));
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(3), 4);
    expect(ids.map((id) => player(s, id).composition.outs)).toEqual([4, 4, 4]);

    // 3R: 誰も減刑しなくても、累計トップの c がまた1枚もらう。4Rの手札に持ち越す。
    for (const id of ids) stopV7(s, id, 5);
    expect(s.lastRoundSummary!.players.map((p) => p.gotOut)).toEqual([false, false, true]);
    toDice(s);
    for (const id of ids) rollDieV7(s, id, fixedRng(11.5 / 12));
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(4), 6);
    expect(s.roundNo).toBe(4);
    // c はもらった2つ → 8枚を超える分の1つは2アウト(アウト4枚、うち2アウト1枚)。
    expect(ids.map((id) => player(s, id).composition.outs)).toEqual([4, 4, 4]);
    expect(ids.map((id) => player(s, id).composition.doubleOuts)).toEqual([0, 0, 1]);
    expect(player(s, 'c').hand).toHaveLength(8);
    expect(toV7View(s, 'b').players.map((p) => p.extraOuts)).toEqual([1, 1, 2]);
  });

  it('gives no out while nobody has any total relief, and ignores unpaid key costs', () => {
    const s = newGame();
    player(s, 'a').unpaid = 2;
    for (const id of ids) stopV7(s, id, 1);
    expect(ids.map((id) => player(s, id).extraOuts)).toEqual([0, 0, 0]);

    const t = newGame();
    player(t, 'a').totalRelief = 6;
    player(t, 'a').unpaid = 6;
    player(t, 'b').totalRelief = 4;
    for (const id of ids) stopV7(t, id, 1);
    expect(ids.map((id) => player(t, id).extraOuts)).toEqual([1, 0, 0]);
  });

  it('hides only the viewer\'s own unflipped cards, but shows them their composition', () => {
    const s = newGame();
    const view = toV7View(s, 'a');
    const own = view.players.find((p) => p.playerId === 'a')!;
    expect(own.cards.every((c) => c.hidden)).toBe(true);
    expect(own.composition).toEqual({ reliefYears: [1, 2, 3], outs: 3, doubleOuts: 0, guards: 1 });
    expect(view.players.find((p) => p.playerId === 'b')!.cards.every((c) => !c.hidden)).toBe(true);
    flipCardV7(s, 'a', 0, 1);
    const after = toV7View(s, 'a').players.find((p) => p.playerId === 'a')!;
    expect(after.cards[0]).toMatchObject({ hidden: false, flipped: true });
  });
});

describe('ver7 flipping', () => {
  it('lets a player flip any position and stop to keep the tentative relief', () => {
    const s = newGame();
    setHand(s, 'a', [O0, R(1), O1, R(3), G, O0, R(2)]);
    expect(flipCardV7(s, 'a', 3, 1).ok).toBe(true);
    expect(flipCardV7(s, 'a', 3, 1).ok).toBe(false);
    expect(flipCardV7(s, 'a', 6, 1).ok).toBe(true);
    expect(player(s, 'a').pending).toBe(5);
    expect(stopV7(s, 'a', 2).ok).toBe(true);
    expect(flipCardV7(s, 'a', 1, 3).ok).toBe(false);
  });

  it('the third out zeroes the round and ends it for that player (the art does not matter)', () => {
    const s = newGame();
    setHand(s, 'a', [O0, R(1), O1, R(3), G, O0, R(2)]);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').pending).toBe(1);
    expect(player(s, 'a').outs).toBe(2);
    expect(player(s, 'a').status).toBe('playing');
    flipCardV7(s, 'a', 5, 1);
    expect(player(s, 'a').outs).toBe(3);
    expect(player(s, 'a').status).toBe('out');
    expect(player(s, 'a').pending).toBe(0);
    expect(stopV7(s, 'a', 2).ok).toBe(false);
  });

  it('a double out counts as two: after one out it busts at once; first it leaves the player at 2/3', () => {
    const s = newGame();
    setHand(s, 'a', [O0, R(1), D, R(3), G, O1, R(2)]);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 0, 1);
    expect(player(s, 'a').status).toBe('playing');
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').outs).toBe(3);
    expect(player(s, 'a').status).toBe('out');
    expect(player(s, 'a').pending).toBe(0);

    const t = newGame();
    setHand(t, 'a', [O0, R(1), D, R(3), G, O1, R(2)]);
    flipCardV7(t, 'a', 2, 1);
    expect(player(t, 'a').outs).toBe(2);
    expect(player(t, 'a').status).toBe('playing');
    flipCardV7(t, 'a', 3, 1);
    expect(player(t, 'a').pending).toBe(3);
    flipCardV7(t, 'a', 5, 1);
    expect(player(t, 'a').status).toBe('out');
    expect(toV7View(t, 'b').players.find((p) => p.playerId === 'a')!.outs).toBe(3);
  });

  it('the guard patrol forces one more flip (no stopping) and adds +1 year to a relief card', () => {
    const s = newGame();
    s.guardDeck = ['patrol'];
    setHand(s, 'a', [O0, R(1), O1, R(3), G, O0, R(2)]);
    flipCardV7(s, 'a', 4, 1);
    expect(player(s, 'a').forcedFlip).toBe(true);
    expect(stopV7(s, 'a', 1).ok).toBe(false);
    flipCardV7(s, 'a', 3, 1);
    expect(player(s, 'a').pending).toBe(4);
    expect(player(s, 'a').forcedFlip).toBe(false);
    expect(stopV7(s, 'a', 1).ok).toBe(true);
  });

  it('an out right after the guard patrol just counts as an out (no bonus)', () => {
    const s = newGame();
    s.guardDeck = ['patrol'];
    setHand(s, 'a', [O0, R(1), O1, R(3), G, O0, R(2)]);
    flipCardV7(s, 'a', 4, 1);
    flipCardV7(s, 'a', 0, 1);
    expect(player(s, 'a').outs).toBe(1);
    expect(player(s, 'a').pending).toBe(0);
    expect(player(s, 'a').status).toBe('playing');
    expect(player(s, 'a').forcedFlip).toBe(false);
  });

  it('the +1 year from the guard patrol is lost if the player busts later', () => {
    const s = newGame();
    s.guardDeck = ['patrol'];
    setHand(s, 'a', [O0, R(1), O1, R(3), G, O0, R(2)]);
    flipCardV7(s, 'a', 4, 1);
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').pending).toBe(2);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').pending).toBe(2);
    flipCardV7(s, 'a', 5, 1);
    expect(player(s, 'a').status).toBe('out');
    expect(player(s, 'a').pending).toBe(0);
  });

  it('a forced flip after the guard patrol that is the third out is an out', () => {
    const s = newGame();
    s.guardDeck = ['patrol'];
    setHand(s, 'a', [O0, R(1), O1, R(3), G, O0, R(2)]);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 2, 1);
    flipCardV7(s, 'a', 4, 1);
    expect(stopV7(s, 'a', 1).ok).toBe(false);
    flipCardV7(s, 'a', 5, 1);
    expect(player(s, 'a').status).toBe('out');
    expect(player(s, 'a').pending).toBe(0);
  });

  it('stops a player automatically once no relief card is left to flip', () => {
    const s = newGame();
    setHand(s, 'a', [O0, R(1), O1, R(3), G, O2, R(2)]);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 3, 1);
    flipCardV7(s, 'a', 6, 1);
    expect(player(s, 'a').status).toBe('stopped');
    expect(player(s, 'a').pending).toBe(6);
  });
});

describe('ver7 round end, release and dice', () => {
  it('subtracts the confirmed relief when everyone is done and moves to the dice', () => {
    const s = newGame();
    setHand(s, 'a', [R(3), O0, O1, O2, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    stopV7(s, 'a', 1);
    stopV7(s, 'b', 1);
    setHand(s, 'c', [O0, O1, O0, R(1), R(2), R(3), G]);
    flipCardV7(s, 'c', 3, 1);
    flipCardV7(s, 'c', 0, 1);
    flipCardV7(s, 'c', 1, 1);
    flipCardV7(s, 'c', 2, 1);
    expect(s.phase).toBe('buy');
    expect(player(s, 'a').sentence).toBe(37);
    expect(player(s, 'b').sentence).toBe(40);
    expect(player(s, 'c').sentence).toBe(40);
    expect(s.lastRoundSummary!.players.find((p) => p.playerId === 'c')).toMatchObject({ relief: 0, outs: 3, status: 'out' });
  });

  it('a timeout confirms the tentative relief at that moment', () => {
    const s = newGame();
    setHand(s, 'a', [R(3), O0, O1, O2, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    expect(finishRoundIfReadyV7(s, 400_000, true)).toBe(true);
    expect(player(s, 'a').sentence).toBe(37);
    expect(player(s, 'a').status).toBe('timeout');
  });

  it('draws an OK face for 1 unpaid year in the buy phase and unlocks on a matching roll', () => {
    const s = newGame();
    for (const id of ids) stopV7(s, id, 1);
    expect(s.phase).toBe('buy');
    s.faceDeck.push(7);
    expect(drawKeyV7(s, 'a').ok).toBe(true);
    expect(player(s, 'a').okFaces).toEqual([1, 7]);
    expect(player(s, 'a').sentence).toBe(40);
    expect(player(s, 'a').unpaid).toBe(1);
    expect(toV7View(s, 'b').players.find((p) => p.playerId === 'a')).toMatchObject({ sentence: 40, unpaid: 1 });
    toDice(s);
    expect(s.phase).toBe('dice');
    expect(drawKeyV7(s, 'a').ok).toBe(false);
    // 7 の目: (7-1)/12 、2 の目: 1/12
    expect(rollDieV7(s, 'a', fixedRng(6.5 / 12)).ok).toBe(true);
    expect(player(s, 'a').cuffed).toBe(false);
    expect(rollDieV7(s, 'a', fixedRng(0)).ok).toBe(false);
    rollDieV7(s, 'b', fixedRng(1.5 / 12)); // 2 = 囚人2番
    expect(player(s, 'b').cuffed).toBe(false);
    expect(s.phase).toBe('dice');
    rollDieV7(s, 'c', fixedRng(0)); // 1: 3番にはOKでない
    expect(player(s, 'c').cuffed).toBe(true);
    expect(s.phase).toBe('round_end');
    expect(s.lastRoundSummary!.players.find((p) => p.playerId === 'a')).toMatchObject({ roll: 7, unlocked: true });
  });

  it('releases an uncuffed player who reaches 0 years immediately (co-winners), and the game ends after reading', () => {
    const s = newGame();
    player(s, 'a').cuffed = false;
    player(s, 'a').sentence = 2;
    player(s, 'b').cuffed = false;
    player(s, 'b').sentence = 1;
    setHand(s, 'a', [R(3), O0, O1, O2, G, R(1), R(2)]);
    setHand(s, 'b', [R(3), O0, O1, O2, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'b', 0, 1);
    for (const id of ids) stopV7(s, id, 1);
    expect(s.phase).toBe('round_end');
    expect(player(s, 'a').sentence).toBe(0);
    expect(s.winnerIds).toEqual(['a', 'b']);
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(1), 2);
    expect(s.phase).toBe('game_end');
    expect(s.winnerIds).toEqual(['a', 'b']);
  });

  it('a cuffed player stops at 0 years and the game goes on', () => {
    const s = newGame();
    player(s, 'a').sentence = 2;
    setHand(s, 'a', [R(3), O0, O1, O2, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    for (const id of ids) stopV7(s, id, 1);
    expect(player(s, 'a').sentence).toBe(0);
    expect(s.winnerIds).toBeNull();
    expect(s.phase).toBe('buy');
  });

  it('after round 4, the uncuffed player with the fewest years wins', () => {
    const s = newGame();
    s.roundNo = 4;
    player(s, 'a').sentence = 10;
    player(s, 'b').sentence = 20;
    player(s, 'b').cuffed = false;
    player(s, 'c').sentence = 20;
    player(s, 'c').cuffed = false;
    s.phase = 'round_end';
    advanceFromRoundEndV7(s, seededRng(1), 0);
    expect(s.phase).toBe('game_end');
    expect(s.winnerIds).toEqual(['b', 'c']);
  });

  it('if nobody got free, the fewest years among everyone wins', () => {
    expect(
      decideWinnersV7([
        { playerId: 'a', sentence: 12, cuffed: true },
        { playerId: 'b', sentence: 9, cuffed: true },
        { playerId: 'c', sentence: 9, cuffed: true },
      ]),
    ).toEqual(['b', 'c']);
  });
});

describe('ver7 unpaid key cost', () => {
  it('releases only when sentence + unpaid reaches 0, letting an uncuffed sentence go below 0 to cancel the unpaid years', () => {
    const s = newGame();
    player(s, 'a').cuffed = false;
    player(s, 'a').sentence = 3;
    player(s, 'a').unpaid = 4;
    setHand(s, 'a', [R(3), O0, O1, O2, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    for (const id of ids) stopV7(s, id, 1);
    expect(player(s, 'a').sentence).toBe(0);
    expect(s.winnerIds).toBeNull();
    expect(s.phase).toBe('buy');

    toDice(s);
    for (const id of ids) if (player(s, id).cuffed) rollDieV7(s, id, fixedRng(11.5 / 12)); // 12: 誰もOKでない
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(2), 2);
    setHand(s, 'a', [R(5), O0, O1, O2, G, R(2), R(3)]);
    flipCardV7(s, 'a', 0, 3);
    for (const id of ids) stopV7(s, id, 3);
    // 5年減って -4年、未払い4年と合わせて0年 → 釈放(減刑の余りは捨てる)
    expect(player(s, 'a').sentence).toBe(-4);
    expect(s.phase).toBe('round_end');
    expect(s.winnerIds).toEqual(['a']);
    expect(s.lastRoundSummary!.players.find((p) => p.playerId === 'a')).toMatchObject({ sentenceAfter: -4, unpaid: 4 });

    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(1), 4);
    expect(s.phase).toBe('game_end');
    expect(player(s, 'a')).toMatchObject({ sentence: 0, unpaid: 0, paidAtEnd: 4 });
  });

  it('a cuffed player still stops at 0 years and keeps the unpaid years', () => {
    const s = newGame();
    player(s, 'a').sentence = 2;
    player(s, 'a').unpaid = 2;
    setHand(s, 'a', [R(3), O0, O1, O2, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    for (const id of ids) stopV7(s, id, 1);
    expect(player(s, 'a')).toMatchObject({ sentence: 0, unpaid: 2 });
  });

  it('unlocking at 0 years does not release while years are still unpaid', () => {
    const s = newGame();
    player(s, 'a').sentence = 0;
    player(s, 'a').unpaid = 2;
    player(s, 'b').sentence = 0;
    for (const id of ids) stopV7(s, id, 1);
    toDice(s);
    rollDieV7(s, 'a', fixedRng(0)); // 1 = 囚人1番
    rollDieV7(s, 'b', fixedRng(1.5 / 12)); // 2 = 囚人2番
    rollDieV7(s, 'c', fixedRng(0));
    expect(s.phase).toBe('round_end');
    expect(player(s, 'a').cuffed).toBe(false);
    expect(s.winnerIds).toEqual(['b']);
  });

  it('adds the unpaid years at the end of round 4 and judges the winner on the settled sentence', () => {
    const s = newGame();
    s.roundNo = 4;
    player(s, 'a').sentence = 10;
    player(s, 'a').unpaid = 4;
    player(s, 'a').cuffed = false;
    player(s, 'b').sentence = 12;
    player(s, 'b').cuffed = false;
    player(s, 'c').sentence = 5;
    player(s, 'c').unpaid = 6;
    s.phase = 'round_end';
    advanceFromRoundEndV7(s, seededRng(1), 0);
    expect(s.phase).toBe('game_end');
    expect(player(s, 'a')).toMatchObject({ sentence: 14, unpaid: 0, paidAtEnd: 4 });
    expect(player(s, 'b')).toMatchObject({ sentence: 12, unpaid: 0, paidAtEnd: 0 });
    expect(player(s, 'c')).toMatchObject({ sentence: 11, unpaid: 0, paidAtEnd: 6 });
    expect(s.winnerIds).toEqual(['b']);
    expect(toV7View(s, 'a').players.find((p) => p.playerId === 'a')).toMatchObject({ sentence: 14, unpaid: 0, paidAtEnd: 4 });
  });

  it('does not add the unpaid years before the game ends', () => {
    const s = newGame();
    for (const id of ids) stopV7(s, id, 1);
    drawKeyV7(s, 'a');
    toDice(s);
    for (const id of ids) rollDieV7(s, id, fixedRng(11.5 / 12));
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(1), 2);
    expect(s.roundNo).toBe(2);
    expect(player(s, 'a')).toMatchObject({ sentence: 40, unpaid: 1, paidAtEnd: 0 });
  });
});
