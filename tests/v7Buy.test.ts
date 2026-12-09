import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV7,
  createGameStateV7,
  drawKeyV7,
  markRoundResultReadV7,
  passBuyV7,
  rollDieV7,
  stopV7,
  V7_DIE_FACES,
  V7_FACE_CARD_SETS,
  V7_KEY_COST,
  V7_REDRAW_DUPLICATE_FACE,
  type GameStateV7,
  type V7PlayMode,
  type V7PlayerState,
} from '../src/shared/v7/engine.js';
import { toV7View } from '../src/shared/v7/view.js';
import { seededRng } from './rng.js';

const ids = ['a', 'b', 'c'];

function newGame(mode: V7PlayMode = 'turn', seed = 1): GameStateV7 {
  return createGameStateV7(ids, seededRng(seed), 0, mode);
}

function player(state: GameStateV7, id: string): V7PlayerState {
  return state.players[id] as V7PlayerState;
}

/** 全員やめてラウンドを終わらせる(手番順なら手番の人から)。 */
function stopAll(state: GameStateV7): void {
  while (state.phase === 'round_active') {
    const id = state.currentTurnId ?? ids.find((x) => player(state, x).status === 'playing')!;
    stopV7(state, id, 1);
  }
}

function countOf(deck: readonly number[], face: number): number {
  return deck.filter((f) => f === face).length;
}

describe('ver7 safe face cards: the deck', () => {
  it('is 1-12 x 3 sets, minus each player\'s prisoner-number card, and only the count is shown', () => {
    expect(V7_FACE_CARD_SETS).toBe(3);
    const s = newGame();
    expect(s.faceDeck).toHaveLength(V7_DIE_FACES * 3 - ids.length);
    for (let f = 1; f <= V7_DIE_FACES; f++) expect(countOf(s.faceDeck, f)).toBe(f <= 3 ? 2 : 3);
    for (const id of ids) expect(player(s, id).okFaces).toEqual([player(s, id).prisonerNumber]);
    const view = toV7View(s, 'a');
    expect(view.faceDeckCount).toBe(33);
    expect(JSON.stringify(view)).not.toContain('faceDeck"');
  });

  it('works for 2-6 players', () => {
    for (let n = 2; n <= 6; n++) {
      const s = createGameStateV7(Array.from({ length: n }, (_, i) => `p${i}`), seededRng(n), 0);
      expect(s.faceDeck).toHaveLength(36 - n);
      expect(countOf(s.faceDeck, n)).toBe(2);
      expect(countOf(s.faceDeck, 12)).toBe(3);
    }
  });
});

describe('ver7 safe face cards: buying', () => {
  it('costs 1 unpaid year per draw, the drawn number becomes an OK face, and it is paid at the end', () => {
    expect(V7_KEY_COST).toBe(1);
    const s = newGame();
    stopAll(s);
    expect(s.phase).toBe('buy');
    s.faceDeck.push(8);
    expect(drawKeyV7(s, 'a').ok).toBe(true);
    expect(player(s, 'a')).toMatchObject({ okFaces: [1, 8], unpaid: 1, sentence: 40, keysBought: 1 });
    expect(s.lastFaceDraw).toEqual({ playerId: 'a', drawn: [8], got: 8 });
    expect(toV7View(s, 'b').faceDeckCount).toBe(33);

    // 4ラウンドを終えたら未払いが刑期へ足される。
    s.roundNo = 4;
    while (s.phase === 'buy') passBuyV7(s, s.buyTurnId!);
    for (const id of ids) rollDieV7(s, id, () => 11.5 / 12);
    for (const id of ids) markRoundResultReadV7(s, id);
    advanceFromRoundEndV7(s, seededRng(1), 2);
    expect(s.phase).toBe('game_end');
    expect(player(s, 'a')).toMatchObject({ sentence: 41, unpaid: 0, paidAtEnd: 1 });
  });

  it('a number already owned is discarded and redrawn for free', () => {
    expect(V7_REDRAW_DUPLICATE_FACE).toBe(true);
    const s = newGame();
    stopAll(s);
    s.faceDeck = [5, 9, 1];
    drawKeyV7(s, 'a');
    expect(player(s, 'a')).toMatchObject({ okFaces: [1, 9], unpaid: 1, keysBought: 1 });
    expect(s.lastFaceDraw).toEqual({ playerId: 'a', drawn: [1, 9], got: 9 });
    expect(s.faceDeck).toEqual([5]);
  });

  it('cannot draw from an empty deck; the buy phase ends when the deck runs out', () => {
    const s = newGame();
    stopAll(s);
    s.faceDeck = [1, 6];
    drawKeyV7(s, 'a'); // 6
    expect(s.buyTurnId).toBe('b');
    drawKeyV7(s, 'b'); // 1
    expect(player(s, 'b').okFaces).toEqual([1, 2]);
    expect(s.faceDeck).toHaveLength(0);
    expect(s.phase).toBe('dice');
    expect(drawKeyV7(s, 'c')).toMatchObject({ ok: false, code: 'INVALID_PHASE' });

    // 最初から山札が空なら買うフェーズは飛ばす。
    const t = newGame();
    t.faceDeck = [];
    stopAll(t);
    expect(t.phase).toBe('dice');
  });

  it('only allows drawing or passing during the buy phase', () => {
    const s = newGame();
    expect(drawKeyV7(s, 'a')).toMatchObject({ ok: false, code: 'INVALID_PHASE' });
    expect(passBuyV7(s, 'a')).toMatchObject({ ok: false, code: 'INVALID_PHASE' });
  });
});

describe('ver7 safe face cards: buy order', () => {
  for (const mode of ['turn', 'simultaneous'] as const) {
    it(`goes in prisoner-number order from the round's first player, skipping those who passed (${mode})`, () => {
      const s = newGame(mode);
      stopAll(s);
      s.faceDeck.push(4, 5, 6); // b は6、c は5と4を引く
      expect(s.buyTurnId).toBe('a');
      expect(drawKeyV7(s, 'b')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
      expect(passBuyV7(s, 'a').ok).toBe(true);
      expect(s.buyTurnId).toBe('b');
      expect(drawKeyV7(s, 'b').ok).toBe(true);
      expect(s.buyTurnId).toBe('c');
      expect(drawKeyV7(s, 'c').ok).toBe(true);
      expect(s.buyTurnId).toBe('b'); // a はパスしたので飛ばす
      expect(drawKeyV7(s, 'a')).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
      expect(passBuyV7(s, 'b').ok).toBe(true);
      expect(s.buyTurnId).toBe('c');
      expect(drawKeyV7(s, 'c').ok).toBe(true);
      expect(s.buyTurnId).toBe('c'); // 残りは c だけ
      expect(passBuyV7(s, 'c').ok).toBe(true);
      expect(s.phase).toBe('dice');
      expect(s.buyTurnId).toBeNull();
      expect(ids.map((id) => player(s, id).keysBought)).toEqual([0, 1, 2]);
      expect(player(s, 'c').unpaid).toBe(2);

      // 2ラウンド目は囚人2番から。手錠が外れた人は飛ばす。
      rollDieV7(s, 'a', () => 0); // 1 = 囚人1番 → 外れる
      rollDieV7(s, 'b', () => 11.5 / 12);
      rollDieV7(s, 'c', () => 11.5 / 12);
      for (const id of ids) markRoundResultReadV7(s, id);
      advanceFromRoundEndV7(s, seededRng(2), 2);
      expect(s.roundNo).toBe(2);
      stopAll(s);
      expect(s.phase).toBe('buy');
      expect(s.buyTurnId).toBe('b');
      passBuyV7(s, 'b');
      expect(s.buyTurnId).toBe('c');
      passBuyV7(s, 'c');
      expect(s.phase).toBe('dice');
      expect(player(s, 'a').okFaces).toEqual([1]); // 手錠が外れてもカードは返さない
    });
  }
});
