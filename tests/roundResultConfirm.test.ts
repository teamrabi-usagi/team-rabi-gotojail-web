import { describe, expect, it } from 'vitest';
import { RoomStore, type Room } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { createGameState, finishRoundIfReady, flipCard, stop, submitLuckyPlacement } from '../src/shared/game/engine.js';
import { forcedPosition } from '../src/shared/rules/luckyPlacement.js';
import { actsAsBomb, type Card } from '../src/shared/types.js';
import type { GameState, RoundResolvedSummary } from '../src/shared/game/state.js';
import { seededRng } from './rng.js';
import { card } from './cardHelpers.js';

/** n人が接続中のルームでゲームを開始する。 */
function setupRoom(n: number, seed: number): { room: Room; gameManager: GameManager; ids: string[] } {
  const store = new RoomStore();
  const gameManager = new GameManager(seededRng(seed));
  const created = store.createRoom('P0');
  if (!created.ok) throw new Error('unreachable');
  const room = created.value.room;
  room.rulesVersion = 6;
  for (let i = 1; i < n; i++) {
    if (!store.joinRoom(room.code, `P${i}`).ok) throw new Error('unreachable');
  }
  room.players.forEach((p, i) => {
    p.socketId = `socket-${i}`;
  });
  if (!gameManager.startGame(room, created.value.player.id).ok) throw new Error('unreachable');
  return { room, gameManager, ids: room.players.map((p) => p.id) };
}

function placeAll(state: GameState, position: (recipientSeven: readonly Card[]) => number, now = 0): void {
  for (const id of state.playerOrder) {
    const owner = state.players[id]!;
    const recipientId = state.playerOrder[(owner.seat + 1) % state.playerOrder.length]!;
    const seven = state.players[recipientId]!.mainSeven;
    expect(submitLuckyPlacement(state, id, forcedPosition(seven) ?? position(seven), now).ok).toBe(true);
  }
}

/** 全員すぐやめてラウンドを終わらせる。 */
function stopEveryone(state: GameState, now = 0): void {
  for (const id of state.playerOrder) {
    stop(state, id, now);
  }
}

describe('round result: everyone reads it before the next round', () => {
  it('stays on round_end with the summary until every connected player has read it, with the hourglass stopped', () => {
    const { room, gameManager, ids } = setupRoom(3, 5);
    const state = gameManager.getGame(room.code)!;
    placeAll(state, () => 7, 1000);
    stopEveryone(state, 3000);

    expect(state.phase).toBe('round_end');
    expect(state.roundNo).toBe(1);
    expect(state.lastRoundSummary?.roundNo).toBe(1);
    expect(state.roundEndsAt).toBeNull();
    const carried = state.roundTimerSeconds;

    expect(gameManager.readRoundResult(room, ids[0]!)).toEqual({ ok: true, value: { advanced: false } });
    // 二度押しは数えない。
    expect(gameManager.readRoundResult(room, ids[0]!)).toEqual({ ok: true, value: { advanced: false } });
    expect(gameManager.readRoundResult(room, ids[1]!)).toEqual({ ok: true, value: { advanced: false } });
    expect(state.roundResultReadyIds).toEqual([ids[0], ids[1]]);
    expect(state.phase).toBe('round_end');
    expect(state.roundTimerSeconds).toBe(carried);

    expect(gameManager.readRoundResult(room, ids[2]!)).toEqual({ ok: true, value: { advanced: true } });
    expect(state.phase).toBe('round_setup');
    expect(state.roundNo).toBe(2);
    expect(state.lastRoundSummary).toBeNull();
    expect(state.roundResultReadyIds).toEqual([]);
    // 次のラウンドの砂時計は、確認待ちの時間に関係なく持ち越した秒数から始まる。
    expect(state.roundTimerSeconds).toBe(carried);
    expect(state.roundEndsAt).toBeNull();
  });

  it('does not wait for a disconnected player (checked again when someone disconnects)', () => {
    const { room, gameManager, ids } = setupRoom(3, 6);
    const state = gameManager.getGame(room.code)!;
    placeAll(state, () => 7);
    stopEveryone(state);

    gameManager.readRoundResult(room, ids[0]!);
    gameManager.readRoundResult(room, ids[1]!);
    expect(state.phase).toBe('round_end');

    room.players[2]!.socketId = null;
    expect(gameManager.advanceRoundIfAllRead(room)).toBe(true);
    expect(state.phase).toBe('round_setup');
  });

  it('does not advance while nobody is connected', () => {
    const { room, gameManager } = setupRoom(2, 7);
    const state = gameManager.getGame(room.code)!;
    placeAll(state, () => 7);
    stopEveryone(state);
    room.players.forEach((p) => {
      p.socketId = null;
    });
    expect(gameManager.advanceRoundIfAllRead(room)).toBe(false);
    expect(state.phase).toBe('round_end');
  });

  it('after the final round: judge -> everyone reads -> result screen -> everyone presses next game', () => {
    const { room, gameManager, ids } = setupRoom(2, 8);
    let state = gameManager.getGame(room.code)!;
    for (let round = 1; round <= 4; round++) {
      placeAll(state, () => 7);
      stopEveryone(state);
      expect(state.phase).toBe('round_end');
      expect(state.winnerIds).toBeNull();
      for (const id of ids) gameManager.readRoundResult(room, id);
    }
    expect(state.phase).toBe('game_end');
    expect(state.winnerIds).not.toBeNull();
    expect(state.lastRoundSummary).toBeNull();

    // 結果発表では「読んだ」は受け付けない(次のゲームへ、で進む)。
    expect(gameManager.readRoundResult(room, ids[0]!).ok).toBe(false);
    for (const id of ids) gameManager.readyForNextGame(room, id);
    state = gameManager.getGame(room.code)!;
    expect(state.phase).toBe('round_setup');
    expect(state.roundNo).toBe(1);
  });

  it('rejects reading outside round_end', () => {
    const { room, gameManager, ids } = setupRoom(2, 9);
    expect(gameManager.readRoundResult(room, ids[0]!).ok).toBe(false);
  });

  it('restores a snapshot saved before these fields existed', () => {
    const { room, gameManager } = setupRoom(2, 10);
    const saved = JSON.parse(JSON.stringify(gameManager.getGame(room.code))) as Partial<GameState>;
    delete saved.lastRoundSummary;
    delete saved.roundResultReadyIds;
    const other = new GameManager(seededRng(1));
    expect(other.hydrateGame(room.code, saved as GameState)).toBe(true);
    expect(other.getGame(room.code)!.lastRoundSummary).toBeNull();
    expect(other.getGame(room.code)!.roundResultReadyIds).toEqual([]);
  });
});

/** セーフsafe枚(番号つき)+ボムで7枚。 */
function seven(safe: number): Card[] {
  return [
    ...Array.from({ length: safe }, (_, i) => card('plain', 5 - (i % 5))),
    ...Array.from({ length: 7 - safe }, () => card('bomb')),
  ];
}

/** 2人戦を、指定した7枚と差し込み位置で round_active にする。positions[i]は座席iの手札に入る位置。 */
function start2p(sevens: [Card[], Card[]], positions: [number, number], roundNo = 1): GameState {
  const state = createGameState(['a', 'b'], seededRng(3));
  state.roundNo = roundNo;
  state.players.a!.mainSeven = sevens[0];
  state.players.b!.mainSeven = sevens[1];
  expect(submitLuckyPlacement(state, 'b', positions[0], 0).ok).toBe(true);
  expect(submitLuckyPlacement(state, 'a', positions[1], 0).ok).toBe(true);
  expect(state.phase).toBe('round_active');
  return state;
}

function flipN(state: GameState, id: string, times: number): RoundResolvedSummary | null {
  let summary: RoundResolvedSummary | null = null;
  for (let i = 0; i < times; i++) {
    const r = flipCard(state, id, seededRng(1), 1);
    expect(r.ok).toBe(true);
    if (r.ok && r.roundSummary !== null) summary = r.roundSummary;
  }
  return summary;
}

describe('2-player settlement (owner report: both survived, both received 1)', () => {
  for (const roundNo of [1, 4]) {
    it(`both survive with the same remaining safe count -> both rank 1, both receive 0 (round ${roundNo}, by stopping)`, () => {
      // 差し込みは両方「ボムの直前」(セーフ扱い)。2人とも本物のセーフを全部めくって、チャンスの手前でやめる。
      const state = start2p([seven(3), seven(5)], [3, 5], roundNo);
      flipN(state, 'a', 3);
      flipN(state, 'b', 5);
      stop(state, 'a', 1);
      const r = stop(state, 'b', 1);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.roundSummary!.players.map((p) => [p.busted, p.remainingSafe, p.rank, p.received, p.sentence])).toEqual([
        [false, 1, 1, 0, 4],
        [false, 1, 1, 0, 4],
      ]);
    });
  }

  it('both survive with the same remaining safe count when the hourglass runs out -> both receive 0', () => {
    const state = start2p([seven(4), seven(2)], [0, 7]);
    // a: チャンス(先頭)とセーフ2枚をめくる -> 残り2。b: 何もめくらない -> セーフ2 + 末尾のボム扱いチャンス(数えない)= 残り2。
    flipN(state, 'a', 3);
    const summary = finishRoundIfReady(state, 400_000, true)!;
    expect(summary.timedOut).toBe(true);
    expect(summary.players.map((p) => [p.busted, p.remainingSafe, p.rank, p.received])).toEqual([
      [false, 2, 1, 0],
      [false, 2, 1, 0],
    ]);
  });

  it('both survive with different counts -> only the 2nd place receives 1', () => {
    const state = start2p([seven(3), seven(3)], [3, 3]);
    flipN(state, 'a', 4);
    flipN(state, 'b', 3);
    const r = stop(state, 'b', 1);
    // aは手札のセーフ(チャンス含む)を4枚めくり切ったが、やめていない。
    expect(r.ok && r.roundSummary).toBeNull();
    const done = stop(state, 'a', 1);
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.roundSummary!.players.map((p) => [p.rank, p.received])).toEqual([
      [1, 0],
      [2, 1],
    ]);
  });

  it('the only way both players receive 1 is both exploding (2 players: busted receives 2-1 = 1)', () => {
    const state = start2p([seven(1), seven(1)], [1, 1]);
    flipN(state, 'a', 3);
    const summary = flipN(state, 'b', 3)!;
    expect(summary.players.map((p) => [p.busted, p.rank, p.received])).toEqual([
      [true, null, 1],
      [true, null, 1],
    ]);
  });
});

describe('settlement matches the rule recomputed from the revealed hands (random games, 2-6 players)', () => {
  it('nobody busted -> someone receives 0, and equal remaining safe -> equal tokens', () => {
    for (const n of [2, 3, 4, 5, 6]) {
      for (let seed = 0; seed < 150; seed++) {
        const rng = seededRng(n * 10_000 + seed);
        const ids = Array.from({ length: n }, (_, i) => `p${i}`);
        const state = createGameState(ids, rng);
        state.roundNo = 1 + (seed % 4);
        placeAll(state, () => Math.floor(rng() * 8));
        let summary: RoundResolvedSummary | null = null;
        for (const id of ids) {
          const target = Math.floor(rng() * 9);
          const player = state.players[id]!;
          while (state.phase === 'round_active' && player.progress!.flippedCount < target && !player.progress!.busted && player.progress!.flippedCount < 8) {
            if (state.pendingGuardEvent !== null) break;
            const r = flipCard(state, id, rng, 1);
            if (r.ok && r.roundSummary !== null) summary = r.roundSummary;
          }
          // 看守イベントは回答せずに、時間切れで終わらせる(看守イベント中は終わらないので解除してから)。
          if (state.pendingGuardEvent !== null) state.pendingGuardEvent = null;
          if (state.phase === 'round_active' && seed % 2 === 0 && !player.progress!.busted && player.progress!.flippedCount < 8) {
            const r = stop(state, id, 1);
            if (r.ok && r.roundSummary !== null) summary = r.roundSummary;
          }
        }
        summary ??= finishRoundIfReady(state, 1_000_000, true);
        expect(summary).not.toBeNull();

        const m = state.roundNo === 4 ? 3 : 1;
        const remaining = summary!.players.map((p) => p.finalHand.slice(p.flippedCountAtEnd).filter((c) => !actsAsBomb(c)).length);
        summary!.players.forEach((p, i) => {
          expect(p.remainingSafe).toBe(remaining[i]);
          const expected = p.busted
            ? (n - 1) * m
            : summary!.players.filter((o, j) => !o.busted && remaining[j]! < remaining[i]!).length * m;
          expect(p.received).toBe(expected);
        });
        const survivors = summary!.players.filter((p) => !p.busted);
        if (survivors.length > 0) {
          expect(Math.min(...survivors.map((p) => p.received))).toBe(0);
        }
      }
    }
  });
});
