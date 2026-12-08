import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV7,
  buyKeyV7,
  compositionFor,
  createGameStateV7,
  decideWinnersV7,
  finishRoundIfReadyV7,
  flipCardV7,
  markRoundResultReadV7,
  rollDieV7,
  stopV7,
  type GameStateV7,
  type V7Card,
  type V7PlayerState,
} from '../src/shared/v7/engine.js';
import { toV7View } from '../src/shared/v7/view.js';
import { seededRng } from './rng.js';

const ids = ['a', 'b', 'c'];

function newGame(seed = 1): GameStateV7 {
  return createGameStateV7(ids, seededRng(seed), 0);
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
const O: V7Card = { kind: 'out', art: 0 };
const G: V7Card = { kind: 'guard' };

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
    expect(p.hand.filter((c) => c.kind === 'guard')).toHaveLength(1);
    expect(compositionFor(4, false).reliefYears).toEqual([4, 5, 6]);
    expect(compositionFor(2, true).outs).toBe(4);
    expect(compositionFor(3, true).outs).toBe(5);
    expect(compositionFor(4, true).outs).toBe(6);
  });

  it('gives the extra outs to every player tied for the shortest current sentence (none when all sentences are equal)', () => {
    const s = newGame();
    player(s, 'a').sentence = 35;
    player(s, 'b').sentence = 35;
    player(s, 'c').sentence = 38;
    s.phase = 'round_end';
    advanceFromRoundEndV7(s, seededRng(2), 0);
    expect(s.roundNo).toBe(2);
    expect(player(s, 'a').hand.filter((c) => c.kind === 'out')).toHaveLength(4);
    expect(player(s, 'b').hand.filter((c) => c.kind === 'out')).toHaveLength(4);
    expect(player(s, 'c').hand.filter((c) => c.kind === 'out')).toHaveLength(3);
    expect(player(s, 'a').hand.filter((c) => c.kind === 'relief').map((c) => (c.kind === 'relief' ? c.years : 0)).sort()).toEqual([2, 3, 4]);

    const t = newGame();
    t.phase = 'round_end';
    advanceFromRoundEndV7(t, seededRng(3), 0);
    for (const id of ids) expect(player(t, id).hand.filter((c) => c.kind === 'out')).toHaveLength(3);

    const u = newGame();
    for (const id of ids) player(u, id).sentence = 37;
    u.phase = 'round_end';
    advanceFromRoundEndV7(u, seededRng(4), 0);
    for (const id of ids) expect(player(u, id).hand.filter((c) => c.kind === 'out')).toHaveLength(3);
  });

  it('judges by the current sentence, not total relief: relief spent on keys does not make you the leader', () => {
    const s = newGame();
    // 6年減刑したが鍵を2つ買って38年になった人より、刑期36年の人が首位。
    player(s, 'a').totalRelief = 6;
    player(s, 'a').sentence = 38;
    player(s, 'b').totalRelief = 4;
    player(s, 'b').sentence = 36;
    player(s, 'c').totalRelief = 3;
    player(s, 'c').sentence = 37;
    s.phase = 'round_end';
    advanceFromRoundEndV7(s, seededRng(5), 0);
    expect(player(s, 'a').composition.outs).toBe(3);
    expect(player(s, 'b').composition.outs).toBe(4);
    expect(player(s, 'c').composition.outs).toBe(3);
  });

  it('hides only the viewer\'s own unflipped cards, but shows them their composition', () => {
    const s = newGame();
    const view = toV7View(s, 'a');
    const own = view.players.find((p) => p.playerId === 'a')!;
    expect(own.cards.every((c) => c.hidden)).toBe(true);
    expect(own.composition).toEqual({ reliefYears: [1, 2, 3], outs: 3, guards: 1 });
    expect(view.players.find((p) => p.playerId === 'b')!.cards.every((c) => !c.hidden)).toBe(true);
    flipCardV7(s, 'a', 0, 1);
    const after = toV7View(s, 'a').players.find((p) => p.playerId === 'a')!;
    expect(after.cards[0]).toMatchObject({ hidden: false, flipped: true });
  });
});

describe('ver7 flipping', () => {
  it('lets a player flip any position and stop to keep the tentative relief', () => {
    const s = newGame();
    setHand(s, 'a', [O, R(1), O, R(3), G, O, R(2)]);
    expect(flipCardV7(s, 'a', 3, 1).ok).toBe(true);
    expect(flipCardV7(s, 'a', 3, 1).ok).toBe(false);
    expect(flipCardV7(s, 'a', 6, 1).ok).toBe(true);
    expect(player(s, 'a').pending).toBe(5);
    expect(stopV7(s, 'a', 2).ok).toBe(true);
    expect(flipCardV7(s, 'a', 1, 3).ok).toBe(false);
  });

  it('three outs zero the round and end it for that player', () => {
    const s = newGame();
    setHand(s, 'a', [O, R(1), O, R(3), G, O, R(2)]);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').pending).toBe(1);
    flipCardV7(s, 'a', 5, 1);
    expect(player(s, 'a').status).toBe('out');
    expect(player(s, 'a').pending).toBe(0);
    expect(stopV7(s, 'a', 2).ok).toBe(false);
  });

  it('the guard forces one more flip (no stopping) and adds +1 year to a relief card', () => {
    const s = newGame();
    setHand(s, 'a', [O, R(1), O, R(3), G, O, R(2)]);
    flipCardV7(s, 'a', 4, 1);
    expect(player(s, 'a').forcedFlip).toBe(true);
    expect(stopV7(s, 'a', 1).ok).toBe(false);
    flipCardV7(s, 'a', 3, 1);
    expect(player(s, 'a').pending).toBe(4);
    expect(player(s, 'a').forcedFlip).toBe(false);
    expect(stopV7(s, 'a', 1).ok).toBe(true);
  });

  it('an out right after the guard counts as a normal out', () => {
    const s = newGame();
    setHand(s, 'a', [O, R(1), O, R(3), G, O, R(2)]);
    flipCardV7(s, 'a', 4, 1);
    flipCardV7(s, 'a', 0, 1);
    expect(player(s, 'a').outs).toBe(1);
    expect(player(s, 'a').pending).toBe(0);
  });
});

describe('ver7 round end, release and dice', () => {
  it('subtracts the confirmed relief when everyone is done and moves to the dice', () => {
    const s = newGame();
    setHand(s, 'a', [R(3), O, O, O, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    stopV7(s, 'a', 1);
    stopV7(s, 'b', 1);
    setHand(s, 'c', [O, O, O, R(1), R(2), R(3), G]);
    flipCardV7(s, 'c', 3, 1);
    flipCardV7(s, 'c', 0, 1);
    flipCardV7(s, 'c', 1, 1);
    flipCardV7(s, 'c', 2, 1);
    expect(s.phase).toBe('dice');
    expect(player(s, 'a').sentence).toBe(37);
    expect(player(s, 'b').sentence).toBe(40);
    expect(player(s, 'c').sentence).toBe(40);
    expect(s.lastRoundSummary!.players.find((p) => p.playerId === 'c')).toMatchObject({ relief: 0, outs: 3, status: 'out' });
  });

  it('a timeout confirms the tentative relief at that moment', () => {
    const s = newGame();
    setHand(s, 'a', [R(3), O, O, O, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    expect(finishRoundIfReadyV7(s, 400_000, true)).toBe(true);
    expect(player(s, 'a').sentence).toBe(37);
    expect(player(s, 'a').status).toBe('timeout');
  });

  it('buys OK faces for 2 years each and unlocks on a matching roll', () => {
    const s = newGame();
    expect(buyKeyV7(s, 'a', 1).ok).toBe(false); // もうOK
    expect(buyKeyV7(s, 'a', 13).ok).toBe(false);
    expect(buyKeyV7(s, 'a', 7).ok).toBe(true);
    expect(player(s, 'a').okFaces).toEqual([1, 7]);
    expect(player(s, 'a').sentence).toBe(42);
    for (const id of ids) stopV7(s, id, 1);
    expect(s.phase).toBe('dice');
    // 7 の目: (7-1)/12 、2 の目: 1/12 、5 の目
    expect(rollDieV7(s, 'a', fixedRng(6.5 / 12)).ok).toBe(true);
    expect(player(s, 'a').cuffed).toBe(false);
    expect(rollDieV7(s, 'a', fixedRng(0)).ok).toBe(false);
    expect(buyKeyV7(s, 'a', 3).ok).toBe(false);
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
    setHand(s, 'a', [R(3), O, O, O, G, R(1), R(2)]);
    setHand(s, 'b', [R(3), O, O, O, G, R(1), R(2)]);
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
    setHand(s, 'a', [R(3), O, O, O, G, R(1), R(2)]);
    flipCardV7(s, 'a', 0, 1);
    for (const id of ids) stopV7(s, id, 1);
    expect(player(s, 'a').sentence).toBe(0);
    expect(s.winnerIds).toBeNull();
    expect(s.phase).toBe('dice');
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
