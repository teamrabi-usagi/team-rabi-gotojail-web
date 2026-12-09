import { describe, expect, it } from 'vitest';
import {
  createGameStateV7,
  firstTurnPlayerId,
  flipCardV7,
  startRoundV7,
  stopV7,
  type GameStateV7,
  type V7Card,
  type V7PlayerState,
} from '../src/shared/v7/engine.js';
import { shouldFlipByExpectation } from '../src/shared/v7/cpu.js';
import { toV7View } from '../src/shared/v7/view.js';
import { seededRng } from './rng.js';

const ids = ['a', 'b', 'c'];

function player(state: GameStateV7, id: string): V7PlayerState {
  return state.players[id] as V7PlayerState;
}

function setHand(state: GameStateV7, id: string, hand: V7Card[]): void {
  const p = player(state, id);
  p.hand = hand;
  p.flipped = hand.map(() => false);
}

const R = (years: number): V7Card => ({ kind: 'relief', years });
const out = (art: number, value = 1): V7Card => ({ kind: 'out', value, art });
/** 2アウト。 */
const D = out(1, 2);
const G: V7Card = { kind: 'guard' };

describe('ver7 hands without out kinds', () => {
  it('gives everyone 3 relief + 1 guard + 3 outs + what they received, and shows the viewer only the counts', () => {
    const s = createGameStateV7(ids, seededRng(5), 0);
    const own = toV7View(s, 'a').players.find((p) => p.playerId === 'a')!;
    expect(own.composition).toEqual({ reliefYears: [1, 2, 3], outs: 3, doubleOuts: 0, guards: 1 });
    expect(own.cards.every((c) => c.hidden)).toBe(true);
    expect(toV7View(s, 'a')).not.toHaveProperty('discardCount');
    expect(s).not.toHaveProperty('discardOuts');
    player(s, 'b').extraOuts = 3;
    s.phase = 'round_end';
    startRoundV7(s, seededRng(4), 0);
    expect(player(s, 'b').composition).toMatchObject({ outs: 4, doubleOuts: 2 });
    expect(player(s, 'b').hand).toHaveLength(8);
    expect(player(s, 'a').hand).toHaveLength(7);
  });
});

describe('ver7 turn order', () => {
  it('starts with no hourglass; the first turn rotates by round (1R: No.1, 2R: No.2, ... wrapping to No.1)', () => {
    const s = createGameStateV7(ids, seededRng(1), 0);
    expect(s.playMode).toBe('turn');
    expect(s.roundEndsAt).toBeNull();
    const starters = [s.currentTurnId];
    for (let r = 2; r <= 4; r++) {
      s.phase = 'round_end';
      startRoundV7(s, seededRng(r), 0);
      starters.push(s.currentTurnId);
    }
    expect(starters).toEqual(['a', 'b', 'c', 'a']);

    const five = createGameStateV7(['p1', 'p2', 'p3', 'p4', 'p5'], seededRng(1), 0);
    five.roundNo = 4;
    expect(firstTurnPlayerId(five)).toBe('p4');
  });

  it('skips the rotating starter when they cannot play, moving on to the next prisoner number', () => {
    const s = createGameStateV7(ids, seededRng(1), 0);
    s.roundNo = 3;
    player(s, 'c').status = 'stopped';
    expect(firstTurnPlayerId(s)).toBe('a');
    player(s, 'a').status = 'out';
    expect(firstTurnPlayerId(s)).toBe('b');
  });

  it('goes one card at a time in prisoner order, rejects moves out of turn, and skips stopped / out players', () => {
    const s = createGameStateV7(ids, seededRng(1), 0);
    setHand(s, 'a', [R(1), G, R(2), out(0), R(3), out(1)]);
    setHand(s, 'b', [R(1), out(2), R(2), R(3), G]);
    setHand(s, 'c', [D, out(0), R(1), R(2), R(3), G]);

    expect(flipCardV7(s, 'b', 0, 1)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(stopV7(s, 'c', 1)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(flipCardV7(s, 'a', 0, 1).ok).toBe(true);
    expect(s.currentTurnId).toBe('b');
    expect(flipCardV7(s, 'a', 2, 1)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(stopV7(s, 'b', 1).ok).toBe(true);
    expect(s.currentTurnId).toBe('c');
    flipCardV7(s, 'c', 0, 1);
    expect(s.currentTurnId).toBe('a');

    // 看守(見回り): 同じ手番の中で強制の1枚までめくってから次へ。やめた b は飛ばす。
    s.guardDeck = ['patrol'];
    flipCardV7(s, 'a', 1, 1);
    expect(s.currentTurnId).toBe('a');
    expect(stopV7(s, 'a', 1)).toMatchObject({ ok: false, code: 'FORCED_FLIP' });
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').pending).toBe(4);
    expect(s.currentTurnId).toBe('c');

    // c は 2アウトの後のアウトで合計3つ → アウト。以後は飛ばす。
    flipCardV7(s, 'c', 1, 1);
    expect(player(s, 'c').status).toBe('out');
    expect(s.currentTurnId).toBe('a');
    flipCardV7(s, 'a', 3, 1);
    expect(s.currentTurnId).toBe('a');
    expect(s.phase).toBe('round_active');
    expect(stopV7(s, 'a', 1).ok).toBe(true);
    expect(s.phase).toBe('buy');
    expect(s.currentTurnId).toBeNull();
    expect(s.lastRoundSummary!.players.map((p) => p.relief)).toEqual([4, 0, 0]);
  });

  it('a forced flip after the guard that reaches 3 outs ends the turn as an out', () => {
    const s = createGameStateV7(ids, seededRng(1), 0);
    setHand(s, 'a', [D, G, out(3), R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    stopV7(s, 'b', 1);
    stopV7(s, 'c', 1);
    flipCardV7(s, 'a', 1, 1);
    expect(s.currentTurnId).toBe('a');
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').status).toBe('out');
    expect(s.phase).toBe('buy');
  });

  it('simultaneous mode keeps the hourglass and has no turns', () => {
    const s = createGameStateV7(ids, seededRng(1), 0, 'simultaneous');
    expect(s.currentTurnId).toBeNull();
    expect(s.roundEndsAt).not.toBeNull();
    setHand(s, 'c', [R(1), out(0), R(2), R(3), G]);
    expect(flipCardV7(s, 'c', 0, 1).ok).toBe(true);
    expect(stopV7(s, 'b', 1).ok).toBe(true);
  });
});

describe('ver7 CPU bust estimate', () => {
  const me = (s: GameStateV7): ReturnType<typeof toV7View>['players'][number] => toV7View(s, 'a').players.find((p) => p.playerId === 'a')!;

  it('keeps flipping while no single card can bust, and counts a double out as two', () => {
    const s = createGameStateV7(ids, seededRng(1), 0, 'simultaneous');
    setHand(s, 'a', [R(3), out(0), out(1), out(2), R(1), R(2), G]);
    player(s, 'a').composition = { reliefYears: [1, 2, 3], outs: 3, doubleOuts: 0, guards: 1 };
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 1, 1);
    // アウト1つ: 次の1枚でアウトにはならない → めくる。
    expect(shouldFlipByExpectation(me(s), false)).toBe(true);
    flipCardV7(s, 'a', 2, 1);
    player(s, 'a').pending = 5;
    // アウト2つ・仮の減刑5年: 残り4枚のうち1枚がアウト → 損(1/4×5) > 得(2/4×1.5) → やめる。
    expect(shouldFlipByExpectation(me(s), false)).toBe(false);

    const t = createGameStateV7(ids, seededRng(1), 0, 'simultaneous');
    setHand(t, 'a', [R(3), D, out(0), out(1), R(1), R(2), G, out(2)]);
    player(t, 'a').composition = { reliefYears: [1, 2, 3], outs: 4, doubleOuts: 1, guards: 1 };
    flipCardV7(t, 'a', 0, 1);
    flipCardV7(t, 'a', 2, 1);
    player(t, 'a').pending = 4;
    // アウト1つ・仮の減刑4年: 残り6枚のうち一気にアウトになるのは2アウトの1枚だけ → 損(1/6×4) > 得(2/6×1.5) → やめる。
    expect(shouldFlipByExpectation(me(t), false)).toBe(false);
    // 仮の減刑1年なら 損(1/6×1) < 得(2/6×1.5) → めくる。
    player(t, 'a').pending = 1;
    expect(shouldFlipByExpectation(me(t), false)).toBe(true);
  });
});
