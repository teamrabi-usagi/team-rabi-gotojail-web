import { describe, expect, it } from 'vitest';
import {
  buildOutDeck,
  createGameStateV7,
  dealOuts,
  firstTurnPlayerId,
  flipCardV7,
  startRoundV7,
  stopV7,
  V7_OUTS_PER_TYPE,
  V7_OUT_TYPE_COUNT,
  type GameStateV7,
  type V7Card,
  type V7PlayerState,
} from '../src/shared/v7/engine.js';
import { pairChanceGivenOut } from '../src/shared/v7/cpu.js';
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
const out = (art: number): V7Card => ({ kind: 'out', art });
const G: V7Card = { kind: 'guard' };

function outTypeCounts(state: GameStateV7): number[] {
  const counts = [...state.discardOuts];
  for (const id of state.playerOrder) {
    for (const c of player(state, id).hand) if (c.kind === 'out') counts[c.art] = (counts[c.art] ?? 0) + 1;
  }
  return counts;
}

describe('ver7 shared out deck', () => {
  it('has 5 types x 6 cards', () => {
    const deck = buildOutDeck();
    expect(deck).toHaveLength(30);
    for (let t = 0; t < V7_OUT_TYPE_COUNT; t++) expect(deck.filter((x) => x === t)).toHaveLength(V7_OUTS_PER_TYPE);
  });

  it('deals 4 + extra outs to each player and leaves the rest as the face-down discard', () => {
    const { hands, discard } = dealOuts([4, 5, 6], buildOutDeck());
    expect(hands.map((h) => h.length)).toEqual([4, 5, 6]);
    expect(discard.reduce((a, b) => a + b, 0)).toBe(15);
    const all = [...hands.flat()];
    discard.forEach((n, t) => {
      for (let k = 0; k < n; k++) all.push(t);
    });
    expect(all.sort()).toEqual(buildOutDeck().sort());
  });

  it('deals as many as it can when the deck runs short (base 4 first, then extras one by one)', () => {
    const { hands, discard } = dealOuts([10, 10, 10, 10, 4, 4], buildOutDeck());
    expect(hands.map((h) => h.length)).toEqual([6, 6, 5, 5, 4, 4]);
    expect(discard).toEqual([0, 0, 0, 0, 0]);
  });

  it('every round, the hands and the discard together hold exactly the 30-card deck', () => {
    const s = createGameStateV7(ids, seededRng(3), 0);
    expect(outTypeCounts(s)).toEqual([6, 6, 6, 6, 6]);
    expect(s.discardOuts.reduce((a, b) => a + b, 0)).toBe(18);
    expect(toV7View(s, 'a').discardCount).toBe(18);
    expect(toV7View(s, 'a')).not.toHaveProperty('discardOuts');
    player(s, 'b').extraOuts = 2;
    s.phase = 'round_end';
    startRoundV7(s, seededRng(4), 0);
    expect(player(s, 'b').composition.outs).toBe(6);
    expect(outTypeCounts(s)).toEqual([6, 6, 6, 6, 6]);
  });

  it('shows the viewer only the count of their own outs, not the types', () => {
    const s = createGameStateV7(ids, seededRng(5), 0);
    const own = toV7View(s, 'a').players.find((p) => p.playerId === 'a')!;
    expect(own.composition.outs).toBe(4);
    expect(own.cards.every((c) => c.hidden)).toBe(true);
    expect(JSON.stringify(own.composition)).not.toContain('art');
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
    setHand(s, 'c', [out(0), out(0), R(1), R(2), R(3), G]);

    expect(flipCardV7(s, 'b', 0, 1)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(stopV7(s, 'c', 1)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(flipCardV7(s, 'a', 0, 1).ok).toBe(true);
    expect(s.currentTurnId).toBe('b');
    expect(flipCardV7(s, 'a', 2, 1)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(stopV7(s, 'b', 1).ok).toBe(true);
    expect(s.currentTurnId).toBe('c');
    flipCardV7(s, 'c', 0, 1);
    expect(s.currentTurnId).toBe('a');

    // 看守: 同じ手番の中で強制の1枚までめくってから次へ。やめた b は飛ばす。
    flipCardV7(s, 'a', 1, 1);
    expect(s.currentTurnId).toBe('a');
    expect(stopV7(s, 'a', 1)).toMatchObject({ ok: false, code: 'FORCED_FLIP' });
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').pending).toBe(4);
    expect(s.currentTurnId).toBe('c');

    // c は同じ種類の2枚目でアウト → 以後は飛ばす。
    flipCardV7(s, 'c', 1, 1);
    expect(player(s, 'c').status).toBe('out');
    expect(s.currentTurnId).toBe('a');
    flipCardV7(s, 'a', 3, 1);
    expect(s.currentTurnId).toBe('a');
    expect(s.phase).toBe('round_active');
    expect(stopV7(s, 'a', 1).ok).toBe(true);
    expect(s.phase).toBe('dice');
    expect(s.currentTurnId).toBeNull();
    expect(s.lastRoundSummary!.players.map((p) => p.relief)).toEqual([4, 0, 0]);
  });

  it('a forced flip after the guard that pairs a type ends the turn as an out', () => {
    const s = createGameStateV7(ids, seededRng(1), 0);
    setHand(s, 'a', [out(3), G, out(3), R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    stopV7(s, 'b', 1);
    stopV7(s, 'c', 1);
    flipCardV7(s, 'a', 1, 1);
    expect(s.currentTurnId).toBe('a');
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').status).toBe('out');
    expect(s.phase).toBe('dice');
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

describe('ver7 CPU pair estimate', () => {
  it('uses only visible cards: zero before any out is flipped, and counts the remaining copies of flipped types', () => {
    const s = createGameStateV7(ids, seededRng(1), 0, 'simultaneous');
    s.discardOuts = [0, 0, 0, 0, 0];
    setHand(s, 'a', [out(0), out(1), out(2), out(3), R(1), R(2), R(3), G]);
    setHand(s, 'b', [out(0), out(0), out(0), R(1)]);
    setHand(s, 'c', [out(4), R(1)]);
    const me = (): ReturnType<typeof toV7View>['players'][number] => toV7View(s, 'a').players.find((p) => p.playerId === 'a')!;
    expect(pairChanceGivenOut(toV7View(s, 'a'), me())).toBe(0);
    flipCardV7(s, 'a', 0, 1);
    // 見えている: 種類0 = 自分1+b3 → 残り2。種類4 = c1 → 残り5。他は6ずつ → 見えない山 2+6+6+6+5=25。
    expect(pairChanceGivenOut(toV7View(s, 'a'), me())).toBeCloseTo(2 / 25);
    // 捨て札は裏向きなので、中身が何でも見込みは変わらない。
    s.discardOuts = [6, 0, 0, 0, 0];
    expect(pairChanceGivenOut(toV7View(s, 'a'), me())).toBeCloseTo(2 / 25);
  });
});
