import { describe, expect, it } from 'vitest';
import {
  buildGuardEventDeck,
  createGameStateV7,
  advanceFromRoundEndV7,
  drawGuardEvent,
  flipCardV7,
  markRoundResultReadV7,
  passBuyV7,
  rollDieV7,
  stopV7,
  V7_GUARD_EVENT_KINDS,
  type GameStateV7,
  type V7Card,
  type V7GuardEventKind,
  type V7PlayerState,
} from '../src/shared/v7/engine.js';
import { expectedGuardValue, shouldFlipByExpectation } from '../src/shared/v7/cpu.js';
import { activeGuardEffectsText, GUARD_EVENT_LABELS, guardEventResultText } from '../src/shared/v7/labels.js';
import { toV7View, type V7PlayerView } from '../src/shared/v7/view.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { seededRng } from './rng.js';

const ids = ['a', 'b', 'c'];

function newGame(seed = 1): GameStateV7 {
  return createGameStateV7(ids, seededRng(seed), 0, 'simultaneous');
}

function player(state: GameStateV7, id: string): V7PlayerState {
  return state.players[id] as V7PlayerState;
}

function setHand(state: GameStateV7, id: string, hand: V7Card[]): void {
  const p = player(state, id);
  p.hand = hand;
  p.flipped = hand.map(() => false);
}

/** 次に引く看守イベントを順に指定する(山は末尾から引く)。 */
function nextEvents(state: GameStateV7, ...kinds: V7GuardEventKind[]): void {
  state.guardDeck = [...kinds].reverse();
}

/** b と c をやめさせてラウンドを終わらせる(a は呼ぶ側で終わらせる)。 */
function stopOthers(state: GameStateV7): void {
  stopV7(state, 'b', 1);
  stopV7(state, 'c', 1);
}

function summaryOf(state: GameStateV7, id: string) {
  return state.lastRoundSummary!.players.find((r) => r.playerId === id)!;
}

const R = (years: number): V7Card => ({ kind: 'relief', years });
const O: V7Card = { kind: 'out', value: 1, art: 0 };
const D: V7Card = { kind: 'out', value: 2, art: 1 };
const G: V7Card = { kind: 'guard' };

describe('ver7 guard event deck', () => {
  it('has 6 kinds x 2 cards, shuffled at the start of the game', () => {
    const s = newGame();
    expect(s.guardDeck).toHaveLength(12);
    for (const k of V7_GUARD_EVENT_KINDS) expect(s.guardDeck.filter((x) => x === k)).toHaveLength(2);
    expect(buildGuardEventDeck()).toHaveLength(12);
    expect(s.guardDiscard).toEqual([]);
    const other = newGame(2);
    expect(other.guardDeck).not.toEqual(s.guardDeck);
  });

  it('puts drawn events in the discard and reshuffles the discard into the deck when it runs out', () => {
    const s = newGame();
    const rng = seededRng(9);
    const drawn = Array.from({ length: 12 }, () => drawGuardEvent(s, rng));
    expect([...drawn].sort()).toEqual(buildGuardEventDeck().sort());
    expect(s.guardDeck).toHaveLength(0);
    expect(s.guardDiscard).toHaveLength(12);
    drawGuardEvent(s, rng);
    expect(s.guardDeck).toHaveLength(11);
    expect(s.guardDiscard).toHaveLength(1);
    expect([...s.guardDeck, ...s.guardDiscard].sort()).toEqual(buildGuardEventDeck().sort());
  });

  it('flipping a guard draws one event for everyone to see (the deck keeps going across rounds)', () => {
    const s = newGame();
    nextEvents(s, 'doze');
    setHand(s, 'a', [R(1), G, O, O, O, R(2), R(3)]);
    flipCardV7(s, 'a', 1, 1);
    expect(s.lastGuardEvent).toMatchObject({ seq: 1, roundNo: 1, playerId: 'a', kind: 'doze' });
    expect(s.guardDeck).toHaveLength(0);
    expect(s.guardDiscard).toEqual(['doze']);
    const seenByB = toV7View(s, 'b');
    expect(seenByB.lastGuardEvent?.kind).toBe('doze');
    expect(seenByB.guardDeckCount).toBe(0);
    expect(seenByB.guardDiscardCount).toBe(1);
    expect(seenByB.players.find((p) => p.playerId === 'a')!.guardEvent).toBe('doze');
    // 居眠りは強制めくりにならない。
    expect(player(s, 'a').forcedFlip).toBe(false);
    expect(stopV7(s, 'a', 1).ok).toBe(true);
  });
});

describe('ver7 guard events', () => {
  it('patrol: the next card must be flipped; relief +1 year, an out is just an out', () => {
    const s = newGame();
    nextEvents(s, 'patrol');
    setHand(s, 'a', [R(1), G, O, O, O, R(2), R(3)]);
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').forcedFlip).toBe(true);
    expect(stopV7(s, 'a', 1)).toMatchObject({ ok: false, code: 'FORCED_FLIP' });
    flipCardV7(s, 'a', 6, 1);
    expect(player(s, 'a').pending).toBe(4);

    const t = newGame();
    nextEvents(t, 'patrol');
    setHand(t, 'a', [R(1), G, O, O, O, R(2), R(3)]);
    flipCardV7(t, 'a', 1, 1);
    flipCardV7(t, 'a', 2, 1);
    expect(player(t, 'a').outs).toBe(1);
    expect(player(t, 'a').pending).toBe(0);
    expect(player(t, 'a').forcedFlip).toBe(false);
  });

  it('gift: takes 1 year off the sentence right away, and it stays even after busting', () => {
    const s = newGame();
    nextEvents(s, 'gift');
    setHand(s, 'a', [R(3), G, O, O, O, R(2), R(1)]);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').sentence).toBe(39);
    expect(player(s, 'a').gift).toBe(1);
    expect(player(s, 'a').pending).toBe(3);
    flipCardV7(s, 'a', 2, 1);
    flipCardV7(s, 'a', 3, 1);
    flipCardV7(s, 'a', 4, 1);
    expect(player(s, 'a').status).toBe('out');
    stopOthers(s);
    expect(player(s, 'a').sentence).toBe(39);
    expect(summaryOf(s, 'a')).toMatchObject({ relief: 1, gift: 1, locked: 0, sentenceBefore: 40, sentenceAfter: 39, guardEvent: 'gift' });
    expect(player(s, 'a').totalRelief).toBe(1);
  });

  it('gift: never takes a cuffed sentence below 0', () => {
    const s = newGame();
    player(s, 'a').sentence = 0;
    nextEvents(s, 'gift');
    setHand(s, 'a', [G, O, O, O, R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    expect(player(s, 'a').sentence).toBe(0);
    expect(s.lastGuardEvent?.years).toBe(0);
    expect(guardEventResultText(s.lastGuardEvent!)).toContain('変わらない');
  });

  it('inspection: locks in the pending relief so far; it survives a later bust, later relief is pending again', () => {
    const s = newGame();
    nextEvents(s, 'inspection');
    setHand(s, 'a', [R(3), G, R(2), O, O, O, R(1)]);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').locked).toBe(3);
    expect(player(s, 'a').pending).toBe(0);
    expect(s.lastGuardEvent?.years).toBe(3);
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').pending).toBe(2);
    expect(player(s, 'a').locked).toBe(3);
    flipCardV7(s, 'a', 3, 1);
    flipCardV7(s, 'a', 4, 1);
    flipCardV7(s, 'a', 5, 1);
    expect(player(s, 'a').status).toBe('out');
    expect(player(s, 'a').pending).toBe(0);
    stopOthers(s);
    expect(summaryOf(s, 'a')).toMatchObject({ relief: 3, locked: 3, sentenceAfter: 37, status: 'out' });
    expect(player(s, 'a').sentence).toBe(37);
  });

  it('inspection: a player who stops keeps both the locked and the pending relief', () => {
    const s = newGame();
    nextEvents(s, 'inspection');
    setHand(s, 'a', [R(3), G, R(2), O, O, O, R(1)]);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 2, 1);
    stopV7(s, 'a', 1);
    stopOthers(s);
    expect(summaryOf(s, 'a')).toMatchObject({ relief: 5, locked: 3, sentenceAfter: 35 });
  });

  it('doze: the next out counts one less (a 2-out counts as one), then it is used up', () => {
    const s = newGame();
    nextEvents(s, 'doze');
    setHand(s, 'a', [G, O, O, D, R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    expect(player(s, 'a').outModifier).toBe(-1);
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').outs).toBe(0);
    expect(player(s, 'a').outModifier).toBe(0);
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').outs).toBe(1);

    const t = newGame();
    nextEvents(t, 'doze');
    setHand(t, 'a', [G, D, O, O, R(1), R(2), R(3)]);
    flipCardV7(t, 'a', 0, 1);
    flipCardV7(t, 'a', 1, 1);
    expect(player(t, 'a').outs).toBe(1);
  });

  it('doze lasts until the next out (relief flips do not use it up) and shows on the seat', () => {
    const s = newGame();
    nextEvents(s, 'doze');
    setHand(s, 'a', [G, R(1), O, O, O, R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').outModifier).toBe(-1);
    expect(activeGuardEffectsText(toV7View(s, 'b').players.find((p) => p.playerId === 'a')!)[0]).toContain('居眠り中');
  });

  it('lockdown: the next out counts one more (an out is 2, a 2-out is 3 = busted)', () => {
    const s = newGame();
    nextEvents(s, 'lockdown');
    setHand(s, 'a', [G, O, O, D, R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    expect(player(s, 'a').outModifier).toBe(1);
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').outs).toBe(2);
    flipCardV7(s, 'a', 2, 1);
    expect(player(s, 'a').outs).toBe(3);
    expect(player(s, 'a').status).toBe('out');

    const t = newGame();
    nextEvents(t, 'lockdown');
    setHand(t, 'a', [R(2), G, D, O, O, R(1), R(3)]);
    flipCardV7(t, 'a', 0, 1);
    flipCardV7(t, 'a', 1, 1);
    flipCardV7(t, 'a', 2, 1);
    expect(player(t, 'a').outs).toBe(3);
    expect(player(t, 'a').status).toBe('out');
    expect(player(t, 'a').pending).toBe(0);
  });

  it('doze and lockdown cancel out in order (patrol + doze/lockdown are combined on one out)', () => {
    const s = newGame();
    nextEvents(s, 'doze');
    setHand(s, 'a', [G, D, O, O, R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    player(s, 'a').outModifier += 1; // 2枚目の看守で厳戒態勢を引いたのと同じ
    flipCardV7(s, 'a', 1, 1);
    expect(player(s, 'a').outs).toBe(2);
    expect(player(s, 'a').status).toBe('playing');
  });

  it('amnesty: a cuffed player draws a face card for free; uncuffed or an empty face deck does nothing', () => {
    const s = newGame();
    nextEvents(s, 'amnesty');
    const faceCount = s.faceDeck.length;
    const top = s.faceDeck[s.faceDeck.length - 1]!;
    setHand(s, 'a', [G, O, O, O, R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    expect(player(s, 'a').okFaces).toContain(top);
    expect(player(s, 'a').okFaces).toHaveLength(2);
    expect(player(s, 'a').unpaid).toBe(0);
    expect(player(s, 'a').keysBought).toBe(0);
    expect(s.faceDeck.length).toBeLessThan(faceCount);
    expect(s.lastGuardEvent?.faceDraw?.got).toBe(top);

    const t = newGame();
    player(t, 'a').cuffed = false;
    nextEvents(t, 'amnesty');
    const deckBefore = [...t.faceDeck];
    setHand(t, 'a', [G, O, O, O, R(1), R(2), R(3)]);
    flipCardV7(t, 'a', 0, 1);
    expect(t.faceDeck).toEqual(deckBefore);
    expect(player(t, 'a').okFaces).toEqual([1]);
    expect(t.lastGuardEvent?.faceDraw).toBeNull();

    const u = newGame();
    u.faceDeck = [];
    nextEvents(u, 'amnesty');
    setHand(u, 'a', [G, O, O, O, R(1), R(2), R(3)]);
    flipCardV7(u, 'a', 0, 1);
    expect(player(u, 'a').okFaces).toEqual([1]);
    expect(guardEventResultText(u.lastGuardEvent!)).toContain('何も起きない');
  });

  it('in turn order, a non-patrol event ends the turn like any other card', () => {
    const s = createGameStateV7(ids, seededRng(1), 0, 'turn');
    nextEvents(s, 'gift');
    setHand(s, 'a', [G, O, O, O, R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    expect(s.currentTurnId).toBe('b');
  });

  it('every event has a name and a description', () => {
    for (const k of V7_GUARD_EVENT_KINDS) {
      expect(GUARD_EVENT_LABELS[k].name.length).toBeGreaterThan(0);
      expect(GUARD_EVENT_LABELS[k].description.length).toBeGreaterThan(0);
    }
  });
});

describe('ver7 CPU and the guard events', () => {
  function meView(s: GameStateV7): V7PlayerView {
    return toV7View(s, 'a').players.find((p) => p.playerId === 'a')!;
  }

  it('counts the next out with doze / lockdown when weighing another flip', () => {
    const s = newGame();
    // 残り: 減刑1枚(1年)・アウト1枚。アウト2つで仮の減刑5年。普通なら次のアウトでアウトなのでやめる。
    setHand(s, 'a', [R(3), R(2), O, O, R(1), O]);
    const a = player(s, 'a');
    a.composition = { reliefYears: [1, 2, 3], outs: 3, doubleOuts: 0, guards: 0 };
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 2, 1);
    flipCardV7(s, 'a', 3, 1);
    expect(shouldFlipByExpectation(meView(s), false)).toBe(false);
    a.outModifier = -1;
    expect(shouldFlipByExpectation(meView(s), false)).toBe(true);
  });

  it('does not count the locked relief as something to lose', () => {
    const s = newGame();
    setHand(s, 'a', [R(3), R(2), O, O, R(1), O]);
    const a = player(s, 'a');
    a.composition = { reliefYears: [1, 2, 3], outs: 3, doubleOuts: 0, guards: 0 };
    flipCardV7(s, 'a', 0, 1);
    flipCardV7(s, 'a', 1, 1);
    flipCardV7(s, 'a', 2, 1);
    flipCardV7(s, 'a', 3, 1);
    a.locked = a.pending;
    a.pending = 0;
    expect(shouldFlipByExpectation(meView(s), false)).toBe(true);
  });

  it('hard values the guard as the average of the 6 events (amnesty only while cuffed with cards left)', () => {
    const s = newGame();
    const cuffed = expectedGuardValue(meView(s), s.faceDeck.length);
    expect(cuffed).toBeGreaterThan(0);
    expect(expectedGuardValue(meView(s), 0)).toBeLessThan(cuffed);
    player(s, 'a').cuffed = false;
    expect(expectedGuardValue(meView(s), s.faceDeck.length)).toBeCloseTo(expectedGuardValue({ ...meView(s), cuffed: true }, 0));
  });
});

describe('ver7 guard events across rounds and snapshots', () => {
  it('doze / lockdown / locked relief are cleared at the start of the next round (the event deck carries over)', () => {
    const s = newGame();
    nextEvents(s, 'lockdown', 'doze');
    setHand(s, 'a', [G, O, O, O, R(1), R(2), R(3)]);
    flipCardV7(s, 'a', 0, 1);
    stopV7(s, 'a', 1);
    stopOthers(s);
    while (s.phase === 'buy') passBuyV7(s, s.buyTurnId!);
    for (const id of ids) if (player(s, id).cuffed) rollDieV7(s, id, () => 0.99);
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(3), 2);
    expect(s.roundNo).toBe(2);
    expect(player(s, 'a').outModifier).toBe(0);
    expect(player(s, 'a').guardEvent).toBeNull();
    expect(player(s, 'a').locked).toBe(0);
    expect(s.guardDeck).toEqual(['doze']);
  });

  it('restores a snapshot saved before the guard events with a fresh 12-card deck', () => {
    const s = newGame() as unknown as Record<string, unknown>;
    delete s.guardDeck;
    delete s.guardDiscard;
    delete s.lastGuardEvent;
    for (const p of Object.values(s.players as Record<string, Record<string, unknown>>)) {
      delete p.locked;
      delete p.gift;
      delete p.outModifier;
      delete p.guardEvent;
    }
    const gm = new GameManager(seededRng(4));
    expect(gm.hydrateV7Game('ROOM', s as unknown as GameStateV7)).toBe(true);
    const state = s as unknown as GameStateV7;
    expect(state.guardDeck).toHaveLength(12);
    expect(state.guardDiscard).toEqual([]);
    expect(player(state, 'a')).toMatchObject({ locked: 0, gift: 0, outModifier: 0, guardEvent: null });
  });
});
