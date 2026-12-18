/**
 * ラウンドの5分タイマーをサーバー側で強制する。クライアントが何も送らなくても、
 * `roundEndsAt`を過ぎたら自動的にラウンドを終了させる。
 */

import type { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/types.js';
import { finishRoundIfReady } from '../../shared/game/engine.js';
import type { GameState, RoundPhase } from '../../shared/game/state.js';
import type { GameManager } from './gameManager.js';
import type { Room, RoomStore } from '../rooms/roomStore.js';
import type { RoomRepository } from '../persistence/roomRepository.js';
import { buildRoomSnapshot } from '../persistence/roomSnapshot.js';
import { toPublicGameState } from '../../shared/game/publicState.js';
import { toHandsView } from '../../shared/game/handsView.js';
import { finishRoundIfReadyV7 } from '../../shared/v7/engine.js';
import { toV7View } from '../../shared/v7/view.js';
import { toV9View } from '../../shared/v9/view.js';

type AppServer = Server<ClientToServerEvents, ServerToClientEvents>;

export const DEFAULT_ROUND_TIMER_TICK_MS = 1000;

/** 定期的に全roomを確認し、タイムアウトしたラウンドを強制終了させる。停止用の関数を返す。 */
export function startRoundTimerWatcher(
  io: AppServer,
  store: RoomStore,
  gameManager: GameManager,
  repository: RoomRepository,
  tickMs: number = DEFAULT_ROUND_TIMER_TICK_MS,
): () => void {
  const interval = setInterval(() => {
    for (const code of gameManager.activeGameCodes()) {
      const room = store.getRoom(code);
      const v9 = gameManager.getV9Game(code);
      if (room !== undefined && v9 !== undefined) {
        // ver9: 60秒で選ばなかった人は、手札の★が高い方を表で出す。
        if (gameManager.autoPlayV9IfTimedOut(code, Date.now())) {
          repository.save(room.code, buildRoomSnapshot(room, null, Date.now(), null, v9)).catch((err: unknown) => {
            console.error(`[persistence] failed to save room ${room.code}:`, err);
          });
          for (const player of room.players) {
            if (player.socketId !== null) {
              io.to(player.socketId).emit('v9:view', toV9View(v9, player.id));
            }
          }
        }
        continue;
      }
      const v7 = gameManager.getV7Game(code);
      if (room !== undefined && v7 !== undefined) {
        // ver7: 時間切れの人は、その時点の仮の減刑で確定する。
        if (v7.phase === 'round_active' && v7.roundEndsAt !== null && Date.now() >= v7.roundEndsAt && finishRoundIfReadyV7(v7, Date.now(), true)) {
          repository.save(room.code, buildRoomSnapshot(room, null, Date.now(), v7)).catch((err: unknown) => {
            console.error(`[persistence] failed to save room ${room.code}:`, err);
          });
          for (const player of room.players) {
            if (player.socketId !== null) {
              io.to(player.socketId).emit('v7:view', toV7View(v7, player.id));
            }
          }
        }
        continue;
      }
      const state = gameManager.getGame(code);
      if (room === undefined || state === undefined) {
        continue;
      }

      if (state.phase !== 'round_active' || state.roundEndsAt === null) {
        continue;
      }
      if (Date.now() < state.roundEndsAt) {
        continue;
      }

      const summary = finishRoundIfReady(state, Date.now(), true);
      if (summary === null) {
        continue;
      }

      repository.save(room.code, buildRoomSnapshot(room, state, Date.now())).catch((err: unknown) => {
        console.error(`[persistence] failed to save room ${room.code}:`, err);
      });

      io.to(room.code).emit('game:round:resolved', summary);
      emitAll(io, room, state);
    }
  }, tickMs);

  interval.unref?.();
  return () => clearInterval(interval);
}

/** 公開state・終局通知・各自の手札ビューを配り直す。 */
function emitAll(io: AppServer, room: Room, state: GameState): void {
  io.to(room.code).emit('game:state', toPublicGameState(state));
  if ((state.phase as RoundPhase) === 'game_end' && state.winnerIds !== null) {
    io.to(room.code).emit('game:ended', { winnerIds: state.winnerIds });
  }
  for (const player of room.players) {
    if (player.socketId === null) {
      continue;
    }
    io.to(player.socketId).emit('game:handsView', toHandsView(state, player.id));
  }
}
