import { describe, expect, it } from 'vitest';
import { RoomStore, type Room } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { seededRng } from './rng.js';

/** 3人が接続中のルームで、手錠ルールのゲームを開始し、結果発表(game_end)まで飛ばす。 */
function setupFinishedGame(): { room: Room; gameManager: GameManager; ids: string[] } {
  const store = new RoomStore();
  const gameManager = new GameManager(seededRng(31));
  const created = store.createRoom('Alice');
  if (!created.ok) throw new Error('unreachable');
  const room = created.value.room;
  for (const name of ['Bob', 'Carol']) {
    if (!store.joinRoom(room.code, name).ok) throw new Error('unreachable');
  }
  room.players.forEach((p, i) => {
    p.socketId = `socket-${i}`;
  });

  const start = gameManager.startGame(room, created.value.player.id, { ruleset: 'cuffs', chanceCards: false, fiveCuffs: true });
  if (!start.ok) throw new Error('unreachable');
  const state = start.value;
  state.phase = 'game_end';
  state.winnerIds = [state.playerOrder[0]!];

  return { room, gameManager, ids: room.players.map((p) => p.id) };
}

describe('next game after the result screen', () => {
  it('waits until every connected player presses the button, then starts a fresh game with the same seats and rules', () => {
    const { room, gameManager, ids } = setupFinishedGame();
    const before = gameManager.getGame(room.code)!;

    expect(gameManager.readyForNextGame(room, ids[0]!)).toEqual({ ok: true, value: { restarted: false } });
    // 二度押しは数えない。
    expect(gameManager.readyForNextGame(room, ids[0]!)).toEqual({ ok: true, value: { restarted: false } });
    expect(gameManager.readyForNextGame(room, ids[1]!)).toEqual({ ok: true, value: { restarted: false } });
    expect(gameManager.getGame(room.code)).toBe(before);
    expect(before.nextGameReadyIds).toEqual([ids[0], ids[1]]);

    expect(gameManager.readyForNextGame(room, ids[2]!)).toEqual({ ok: true, value: { restarted: true } });

    const next = gameManager.getGame(room.code)!;
    expect(next).not.toBe(before);
    expect(next.phase).toBe('round_active');
    expect(next.roundNo).toBe(1);
    expect(next.winnerIds).toBeNull();
    expect(next.nextGameReadyIds).toEqual([]);
    expect(next.playerOrder).toEqual(before.playerOrder);
    expect(next.ruleOptions).toEqual(before.ruleOptions);
    for (const id of ids) {
      expect(next.players[id]!.cuffs!.locked).toHaveLength(5);
    }
  });

  it('does not wait for a disconnected player', () => {
    const { room, gameManager, ids } = setupFinishedGame();
    gameManager.readyForNextGame(room, ids[0]!);
    gameManager.readyForNextGame(room, ids[1]!);

    room.players[2]!.socketId = null;
    expect(gameManager.startNextGameIfAllReady(room)).toBe(true);
    expect(gameManager.getGame(room.code)!.phase).toBe('round_active');
  });

  it('rejects the button outside the result screen', () => {
    const { room, gameManager, ids } = setupFinishedGame();
    gameManager.getGame(room.code)!.phase = 'round_active';
    const result = gameManager.readyForNextGame(room, ids[0]!);
    expect(result.ok).toBe(false);
  });
});
