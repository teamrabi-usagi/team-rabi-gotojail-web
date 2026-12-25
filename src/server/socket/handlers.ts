/**
 * Socket.IO のイベント配線(Phase 1: room:create/join/reconnect/leave + disconnect)。
 * game:* イベントはPhase 2以降で追加する。
 *
 * 原則(サーバー権威):
 * - クライアントから来た値は必ずRoomStore側で検証する。ここでは信用しない。
 * - 秘密情報(reconnectToken)は`socket.emit`/`io.to(socketId).emit`で本人のsocketにだけ送る。
 *   `io.to(room).emit`に載せてはならない。
 * - 1 socket = 1 room = 1 player を強制する。既にbound済みのsocketがcreate/join/reconnectを
 *   呼んだら拒否する。別roomへ行くには明示的に`room:leave`が必要。
 * - 「memoryにroomが無い = ROOM_NOT_FOUND」と即断しない。`room:join`/`room:reconnect`は
 *   memory miss時にまずdurable repositoryを確認し、有効なsnapshotがあればhydrateしてから
 *   通常のjoin/reconnectロジックへ進む。
 * - state-changingなactionが成功するたびに、broadcastの直前でdurable snapshotを保存する。
 *   保存に失敗した場合はbroadcastせず、clientには「進んだように見えたのに実際は
 *   保存されていない」状態を作らない。
 */

import { randomUUID } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { isRulesVersion, type ClientToServerEvents, type ServerToClientEvents } from '../../shared/types.js';
import { normalizeCode, type Room, type RoomPlayer, type RoomStore, type StoreResult } from '../rooms/roomStore.js';
import type { RoomRepository } from '../persistence/roomRepository.js';
import { buildRoomSnapshot, hydrateRoomFromSnapshot, isSnapshotExpired } from '../persistence/roomSnapshot.js';
import type { GameManager } from '../game/gameManager.js';
import type { ResolvedGuardEvent } from '../../shared/game/engine.js';
import { isCpuLevel } from '../../shared/cpu/cpuPlayer.js';
import { toPublicGameState } from '../../shared/game/publicState.js';
import { toHandsView } from '../../shared/game/handsView.js';
import { toV7View } from '../../shared/v7/view.js';
import { isV7PlayMode } from '../../shared/v7/engine.js';
import { toV9View } from '../../shared/v9/view.js';
import { isV9PlayMode } from '../../shared/v9/engine.js';
import { toV10View } from '../../shared/v10/view.js';
import { toV11View } from '../../shared/v11/view.js';
import { toV12View } from '../../shared/v12/view.js';
import { isV12DeckId } from '../../shared/v12/engine.js';

type AppServer = Server<ClientToServerEvents, ServerToClientEvents>;
type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const ALREADY_IN_ROOM_ERROR = {
  code: 'ALREADY_IN_ROOM',
  message: 'すでに別のルームに参加中です。先に退出してください',
} as const;

const NOT_IN_ROOM_ERROR = {
  code: 'NOT_IN_ROOM',
  message: 'ルームに参加していません',
} as const;

const PERSISTENCE_FAILED_ERROR = {
  code: 'PERSISTENCE_FAILED',
  message: '保存に失敗しました。もう一度お試しください',
} as const;

/** durable snapshotのTTL(既定24時間。`ROOM_SNAPSHOT_TTL_MS`環境変数で変更可)。 */
export const DEFAULT_ROOM_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;

export function registerSocketHandlers(
  io: AppServer,
  store: RoomStore,
  gameManager: GameManager,
  repository: RoomRepository,
  snapshotTtlMs: number = DEFAULT_ROOM_SNAPSHOT_TTL_MS,
): void {
  /** memoryに無ければdurable repositoryから復元を試みる。 */
  async function ensureHydrated(rawCode: unknown): Promise<void> {
    const code = normalizeCode(rawCode);
    if (code.length === 0 || store.getRoom(code) !== undefined) {
      return;
    }

    const snapshot = await repository.load(code);
    if (snapshot === null || isSnapshotExpired(snapshot, Date.now(), snapshotTtlMs)) {
      return;
    }

    const room = hydrateRoomFromSnapshot(snapshot.room);
    // ver6より前のルールで保存されたゲームは続けられないので、ルームだけ待合室に戻す。
    if (snapshot.game !== null && !gameManager.hydrateGame(code, snapshot.game)) {
      room.status = 'lobby';
    }
    const v7Game = snapshot.v7Game ?? null;
    if (v7Game !== null && !gameManager.hydrateV7Game(code, v7Game)) {
      room.status = 'lobby';
    }
    const v9Game = snapshot.v9Game ?? null;
    if (v9Game !== null && !gameManager.hydrateV9Game(code, v9Game)) {
      room.status = 'lobby';
    }
    const v10Game = snapshot.v10Game ?? null;
    if (v10Game !== null && !gameManager.hydrateV10Game(code, v10Game)) {
      room.status = 'lobby';
    }
    const v12Game = snapshot.v12Game ?? null;
    if (v12Game !== null && !gameManager.hydrateV12Game(code, v12Game)) {
      room.status = 'lobby';
    }
    const v11Game = snapshot.v11Game ?? null;
    if (v11Game !== null && !gameManager.hydrateV11Game(code, v11Game)) {
      room.status = 'lobby';
    }
    store.hydrateRoom(room);
  }

  /** 現在のroom(+あればGameState)のsnapshotをdurable storageへ保存する。失敗時はfalseを返す。 */
  async function persist(room: Room): Promise<boolean> {
    try {
      const game = gameManager.getGame(room.code) ?? null;
      await repository.save(
        room.code,
        buildRoomSnapshot(
          room,
          game,
          Date.now(),
          gameManager.getV7Game(room.code) ?? null,
          gameManager.getV9Game(room.code) ?? null,
          gameManager.getV10Game(room.code) ?? null,
          gameManager.getV11Game(room.code) ?? null,
          gameManager.getV12Game(room.code) ?? null,
        ),
      );
      return true;
    } catch (err) {
      console.error(`[persistence] failed to save room ${room.code}:`, err);
      return false;
    }
  }

  io.on('connection', (socket: AppSocket) => {
    socket.on('room:create', (payload) => {
      if (store.isSocketBound(socket.id)) {
        socket.emit('room:error', ALREADY_IN_ROOM_ERROR);
        return;
      }

      void handleEntry(io, store, gameManager, persist, socket, store.createRoom(payload?.name));
    });

    socket.on('room:join', async (payload) => {
      if (store.isSocketBound(socket.id)) {
        socket.emit('room:error', ALREADY_IN_ROOM_ERROR);
        return;
      }

      await ensureHydrated(payload?.code);
      void handleEntry(io, store, gameManager, persist, socket, store.joinRoom(payload?.code, payload?.name));
    });

    socket.on('room:reconnect', async (payload) => {
      if (store.isSocketBound(socket.id)) {
        socket.emit('room:error', ALREADY_IN_ROOM_ERROR);
        return;
      }

      await ensureHydrated(payload?.code);
      void handleEntry(io, store, gameManager, persist, socket, store.reconnect(payload?.code, payload?.reconnectToken));
    });

    socket.on('room:addCpu', async (payload) => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('room:error', NOT_IN_ROOM_ERROR);
        return;
      }
      const level = payload?.level;
      if (!isCpuLevel(level)) {
        socket.emit('room:error', { code: 'INVALID_CPU_LEVEL', message: 'CPUの強さが不正です' });
        return;
      }
      const result = store.addCpu(binding.room, binding.player.id, level);
      if (!result.ok) {
        socket.emit('room:error', { code: result.code, message: result.message });
        return;
      }
      await broadcastRoomState(io, store, persist, binding.room);
    });

    socket.on('room:setRules', async (payload) => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('room:error', NOT_IN_ROOM_ERROR);
        return;
      }
      const version = payload?.version;
      if (!isRulesVersion(version)) {
        socket.emit('room:error', { code: 'INVALID_RULES', message: 'ルールの版が不正です' });
        return;
      }
      const result = store.setRulesVersion(binding.room, binding.player.id, version);
      if (!result.ok) {
        socket.emit('room:error', { code: result.code, message: result.message });
        return;
      }
      await broadcastRoomState(io, store, persist, binding.room);
    });

    socket.on('room:setV7Mode', async (payload) => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('room:error', NOT_IN_ROOM_ERROR);
        return;
      }
      const mode = payload?.mode;
      if (!isV7PlayMode(mode)) {
        socket.emit('room:error', { code: 'INVALID_MODE', message: '進め方が不正です' });
        return;
      }
      const result = store.setV7Mode(binding.room, binding.player.id, mode);
      if (!result.ok) {
        socket.emit('room:error', { code: result.code, message: result.message });
        return;
      }
      await broadcastRoomState(io, store, persist, binding.room);
    });

    // ver7: どの操作も「GameManagerで状態を変える → 保存 → 各自のビューを配り直す」だけ。
    const onV7 = (run: (room: Room, playerId: string) => StoreResult<unknown>) => async () => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }
      const result = run(binding.room, binding.player.id);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }
      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }
      broadcastHandsView(io, store, gameManager, binding.room);
    };
    socket.on('v7:flip', (payload) => void onV7((room, id) => gameManager.flipCardV7(room, id, Number(payload?.index)))());
    socket.on('v7:stop', () => void onV7((room, id) => gameManager.stopV7(room, id))());
    socket.on('v7:buyKey', () => void onV7((room, id) => gameManager.drawKeyV7(room, id))());
    socket.on('v7:passBuy', () => void onV7((room, id) => gameManager.passBuyV7(room, id))());
    socket.on('v7:roll', () => void onV7((room, id) => gameManager.rollDieV7(room, id))());
    // ver9: 同じ作法(状態を変える → 保存 → 各自のビューを配り直す)。
    socket.on('v9:play', (payload) =>
      void onV7((room, id) =>
        isV9PlayMode(payload?.mode)
          ? gameManager.playV9(room, id, Number(payload?.index), payload.mode)
          : { ok: false, code: 'INVALID_MODE', message: '表か罠を選んでください' },
      )(),
    );
    // ver10: 同じ作法。
    socket.on('v10:draw', (payload) =>
      void onV7((room, id) => gameManager.drawV10(room, id, String(payload?.targetId ?? ''), Number(payload?.index)))(),
    );
    socket.on('v10:stop', () => void onV7((room, id) => gameManager.stopV10(room, id))());
    socket.on('v10:challenge', (payload) =>
      void onV7((room, id) => {
        const guess = payload?.guess;
        return gameManager.challengeV10(room, id, Array.isArray(guess) ? guess.map(Number) : null);
      })(),
    );
    // ver11: 同じ作法。
    // ver12: 同じ作法。
    const badDeck = { ok: false as const, code: 'INVALID_DECK', message: '山を選んでください' };
    const guessOf = (g: unknown): number[] | null => (Array.isArray(g) ? g.map(Number) : null);
    const payOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
    socket.on('v12:draw', (payload) =>
      void onV7((room, id) => (isV12DeckId(payload?.deck) ? gameManager.drawV12(room, id, payload.deck) : badDeck))(),
    );
    socket.on('v12:place', (payload) =>
      void onV7((room, id) => gameManager.placeV12(room, id, typeof payload?.toId === 'string' ? payload.toId : null))(),
    );
    socket.on('v12:stop', () => void onV7((room, id) => gameManager.stopV12(room, id))());
    socket.on('v12:pardon', (payload) => void onV7((room, id) => gameManager.pardonV12(room, id, payload?.use === true))());
    socket.on('v12:challenge', (payload) => void onV7((room, id) => gameManager.challengeV12(room, id, guessOf(payload?.guess)))());
    socket.on('v12:guardAdd', (payload) =>
      void onV7((room, id) => gameManager.guardAddV12(room, id, isV12DeckId(payload?.deck) ? payload.deck : null))(),
    );
    socket.on('v12:guardSwap', (payload) =>
      void onV7((room, id) => gameManager.guardSwapV12(room, id, isV12DeckId(payload?.deck) ? payload.deck : null, payOf(payload?.payCardId)))(),
    );
    socket.on('v12:guardSwapKeep', (payload) => void onV7((room, id) => gameManager.guardSwapKeepV12(room, id, payload?.keep === true))());
    socket.on('v12:guardEscape', (payload) => void onV7((room, id) => gameManager.guardEscapeV12(room, id, guessOf(payload?.guess), payOf(payload?.payCardId)))());
    socket.on('v11:draw', () => void onV7((room, id) => gameManager.drawV11(room, id))());
    socket.on('v11:place', (payload) =>
      void onV7((room, id) => gameManager.placeV11(room, id, typeof payload?.toId === 'string' ? payload.toId : null))(),
    );
    socket.on('v11:discard', () => void onV7((room, id) => gameManager.discardV11(room, id))());
    socket.on('v11:stop', () => void onV7((room, id) => gameManager.stopV11(room, id))());
    socket.on('v11:challenge', (payload) =>
      void onV7((room, id) => {
        const guess = payload?.guess;
        return gameManager.challengeV11(room, id, Array.isArray(guess) ? guess.map(Number) : null);
      })(),
    );

    socket.on('room:removeCpu', async (payload) => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('room:error', NOT_IN_ROOM_ERROR);
        return;
      }
      const result = store.removeCpu(binding.room, binding.player.id, payload?.playerId);
      if (!result.ok) {
        socket.emit('room:error', { code: result.code, message: result.message });
        return;
      }
      await broadcastRoomState(io, store, persist, binding.room);
    });

    socket.on('room:leave', async () => {
      const left = store.detachSocket(socket.id);
      if (left === null) {
        return;
      }

      const { room, player } = left;
      void socket.leave(room.code);

      // lobby中の明示leaveのみseatを削除する。ゲーム開始後はdisconnect相当として
      // seatを保持し、reconnect tokenで戻れるようにする(Phase 2以降で適用)。
      if (room.status === 'lobby') {
        store.leave(room, player);
      }

      if (store.getRoom(room.code) === undefined) {
        await repository.delete(room.code).catch((err: unknown) => {
          console.error(`[persistence] failed to delete room ${room.code}:`, err);
        });
        return;
      }

      await broadcastRoomState(io, store, persist, room);
    });

    socket.on('disconnect', async () => {
      const left = store.detachSocket(socket.id);
      if (left === null) {
        return;
      }

      // ラウンド結果の「読んだ」/結果発表の「次のゲームへ」を押していない人が抜けると、残り全員が揃ったことになる場合がある。
      const advanced = gameManager.advanceRoundIfAllRead(left.room) || gameManager.startNextGameIfAllReady(left.room);

      await broadcastRoomState(io, store, persist, left.room);
      if (advanced) {
        broadcastGameStateRaw(io, store, gameManager, left.room);
        broadcastHandsView(io, store, gameManager, left.room);
        emitGameEndedIfNeeded(io, gameManager, left.room);
      }
    });

    socket.on('game:roundResult:read', async () => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const result = gameManager.readRoundResult(binding.room, binding.player.id);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }

      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }
      broadcastGameStateRaw(io, store, gameManager, binding.room);
      broadcastHandsView(io, store, gameManager, binding.room);
      emitGameEndedIfNeeded(io, gameManager, binding.room);
    });

    socket.on('game:nextGame:ready', async () => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const result = gameManager.readyForNextGame(binding.room, binding.player.id);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }

      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }
      broadcastGameStateRaw(io, store, gameManager, binding.room);
      broadcastHandsView(io, store, gameManager, binding.room);
    });

    socket.on('game:start', async () => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const result = gameManager.startGame(binding.room, binding.player.id);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }

      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }
      await broadcastRoomStateRaw(io, store, binding.room);
      broadcastGameStateRaw(io, store, gameManager, binding.room);
      broadcastHandsView(io, store, gameManager, binding.room);
    });

    socket.on('game:luckyPlacement:submit', async (payload) => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const result = gameManager.submitLuckyPlacement(binding.room, binding.player.id, payload?.position);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }

      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }
      broadcastGameStateRaw(io, store, gameManager, binding.room);
      broadcastHandsView(io, store, gameManager, binding.room);
    });

    socket.on('game:flip', async () => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const result = gameManager.flipCard(binding.room, binding.player.id);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }

      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }

      if (result.guardEvent !== null) {
        io.to(binding.room.code).emit('game:guardEvent:triggered', result.guardEvent);
      }
      if (result.roundSummary !== null) {
        io.to(binding.room.code).emit('game:round:resolved', result.roundSummary);
      }
      broadcastGameStateRaw(io, store, gameManager, binding.room);
      broadcastHandsView(io, store, gameManager, binding.room);
      emitGameEndedIfNeeded(io, gameManager, binding.room);
    });

    socket.on('game:guardEvent:respond', async (payload) => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const count = Number(payload?.count);
      const result = gameManager.respondToGuardEvent(binding.room, binding.player.id, count);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }

      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }

      emitGuardEventResolved(io, binding.room, result.resolved);
      if (result.roundSummary !== null) {
        io.to(binding.room.code).emit('game:round:resolved', result.roundSummary);
      }
      broadcastGameStateRaw(io, store, gameManager, binding.room);
      broadcastHandsView(io, store, gameManager, binding.room);
      emitGameEndedIfNeeded(io, gameManager, binding.room);
    });

    socket.on('game:stop', async () => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const result = gameManager.stop(binding.room, binding.player.id);
      if (!result.ok) {
        socket.emit('game:error', { code: result.code, message: result.message });
        return;
      }

      if (!(await persist(binding.room))) {
        socket.emit('game:error', PERSISTENCE_FAILED_ERROR);
        return;
      }

      if (result.roundSummary !== null) {
        io.to(binding.room.code).emit('game:round:resolved', result.roundSummary);
      }
      broadcastGameStateRaw(io, store, gameManager, binding.room);
      broadcastHandsView(io, store, gameManager, binding.room);
      emitGameEndedIfNeeded(io, gameManager, binding.room);
    });

    socket.on('chat:send', (payload) => {
      const binding = store.getBySocket(socket.id);
      if (binding === null) {
        socket.emit('game:error', NOT_IN_ROOM_ERROR);
        return;
      }

      const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
      if (text.length === 0 || text.length > 200) {
        socket.emit('game:error', { code: 'CHAT_MESSAGE_INVALID', message: 'チャットは1〜200文字で入力してください' });
        return;
      }

      io.to(binding.room.code).emit('chat:message', {
        id: randomUUID(),
        playerId: binding.player.id,
        text,
        at: Date.now(),
      });
    });
  });
}

/** 看守イベントへの回答を全員へ知らせる。CPUの回答(cpuDriver.ts)からも使う。 */
export function emitGuardEventResolved(io: AppServer, room: Room, resolved: ResolvedGuardEvent): void {
  const target = room.players.find((p) => p.id === resolved.targetPlayerId);
  const message =
    resolved.direction === 'left'
      ? `左隣のプレイヤーは、あと${resolved.count}枚は捨てられるはずです`
      : `右隣のプレイヤーは、あと${resolved.count}枚は捨てられるはずです`;
  io.to(room.code).emit('game:guardEvent:resolved', {
    targetPlayerId: resolved.targetPlayerId,
    neighborPlayerId: resolved.neighborPlayerId,
    direction: resolved.direction,
    count: resolved.count,
    message: `${target?.name ?? '(不明なプレイヤー)'}: ${message}`,
  });
}

export function emitGameEndedIfNeeded(io: AppServer, gameManager: GameManager, room: Room): void {
  const state = gameManager.getGame(room.code);
  if (state?.phase === 'game_end' && state.winnerIds !== null) {
    io.to(room.code).emit('game:ended', { winnerIds: state.winnerIds });
  }
}

async function handleEntry(
  io: AppServer,
  store: RoomStore,
  gameManager: GameManager,
  persist: (room: Room) => Promise<boolean>,
  socket: AppSocket,
  result: StoreResult<{ room: Room; player: RoomPlayer; rawReconnectToken: string }>,
): Promise<void> {
  if (!result.ok) {
    socket.emit('room:error', { code: result.code, message: result.message });
    return;
  }

  const { room, player, rawReconnectToken } = result.value;

  const { previousSocketId } = store.attachSocket(room, player, socket.id);
  void socket.join(room.code);

  // reconnect tokenで別socketが同じplayerを引き継いだ場合、旧socketへ最小通知した上で切断する。
  if (previousSocketId !== null) {
    const previousSocket = io.sockets.sockets.get(previousSocketId);
    if (previousSocket !== undefined) {
      previousSocket.emit('session:replaced', {
        message: '別のタブ/デバイスで同じプレイヤーとして接続されました',
      });
      previousSocket.disconnect(true);
    }
  }

  if (!(await persist(room))) {
    socket.emit('room:error', PERSISTENCE_FAILED_ERROR);
    return;
  }

  socket.emit('room:joined', {
    self: { playerId: player.id, reconnectToken: rawReconnectToken },
    room: store.toPublicRoomState(room),
  });

  await broadcastRoomStateRaw(io, store, room);

  // ゲーム進行中のreconnectなら、現在のgame状態(公開情報+本人専用の手札ビュー)を届け直す。
  // ゲーム未開始なら何もしない。
  broadcastGameStateRaw(io, store, gameManager, room);
  broadcastHandsView(io, store, gameManager, room);
}

async function broadcastRoomState(
  io: AppServer,
  store: RoomStore,
  persist: (room: Room) => Promise<boolean>,
  room: Room,
): Promise<void> {
  if (store.getRoom(room.code) === undefined) {
    return;
  }

  if (!(await persist(room))) {
    return;
  }

  await broadcastRoomStateRaw(io, store, room);
}

async function broadcastRoomStateRaw(io: AppServer, store: RoomStore, room: Room): Promise<void> {
  if (store.getRoom(room.code) === undefined) {
    return;
  }

  io.to(room.code).emit('room:state', store.toPublicRoomState(room));
}

/** ルーム全員へ。公開情報のみ(カード種別データは含まない)。ゲーム未開始なら何もしない。 */
export function broadcastGameStateRaw(io: AppServer, store: RoomStore, gameManager: GameManager, room: Room): void {
  if (store.getRoom(room.code) === undefined) {
    return;
  }

  const state = gameManager.getGame(room.code);
  if (state === undefined) {
    return;
  }

  io.to(room.code).emit('game:state', toPublicGameState(state));
}

/**
 * 手札ビューは視点ごとに異なるため、`io.to(room).emit`では配れない。
 * 接続中の各socketへ個別にemitする(docs/WEB_ARCHITECTURE.md §6)。ゲーム未開始なら何もしない。
 */
export function broadcastHandsView(io: AppServer, store: RoomStore, gameManager: GameManager, room: Room): void {
  if (store.getRoom(room.code) === undefined) {
    return;
  }

  const v12 = gameManager.getV12Game(room.code);
  if (v12 !== undefined) {
    for (const player of room.players) {
      if (player.socketId !== null) {
        io.to(player.socketId).emit('v12:view', toV12View(v12, player.id));
      }
    }
    return;
  }

  const v11 = gameManager.getV11Game(room.code);
  if (v11 !== undefined) {
    for (const player of room.players) {
      if (player.socketId !== null) {
        io.to(player.socketId).emit('v11:view', toV11View(v11, player.id));
      }
    }
    return;
  }

  const v10 = gameManager.getV10Game(room.code);
  if (v10 !== undefined) {
    for (const player of room.players) {
      if (player.socketId !== null) {
        io.to(player.socketId).emit('v10:view', toV10View(v10, player.id));
      }
    }
    return;
  }

  const v9 = gameManager.getV9Game(room.code);
  if (v9 !== undefined) {
    for (const player of room.players) {
      if (player.socketId !== null) {
        io.to(player.socketId).emit('v9:view', toV9View(v9, player.id));
      }
    }
    return;
  }

  const v7 = gameManager.getV7Game(room.code);
  if (v7 !== undefined) {
    for (const player of room.players) {
      if (player.socketId !== null) {
        io.to(player.socketId).emit('v7:view', toV7View(v7, player.id));
      }
    }
    return;
  }

  const state = gameManager.getGame(room.code);
  if (state === undefined) {
    return;
  }

  for (const player of room.players) {
    if (player.socketId === null) {
      continue;
    }
    io.to(player.socketId).emit('game:handsView', toHandsView(state, player.id));
  }
}
