/**
 * CPUプレイヤーをサーバー側で動かす。思考は src/shared/cpu/cpuPlayer.ts(純粋TS)に任せ、ここでは
 * 「人間らしい間をあけて、人間と同じGameManagerの操作を呼び、同じイベントを配る」だけを行う。
 *
 * roundTimer.tsと同じく一定間隔で全ゲームを見回る。CPUごとに「次の行動の予定時刻」を持ち、
 * 時刻が来たらその時点の状態で考え直してから実行する(待つ間に看守イベントやラウンド終了が起きても安全)。
 */

import { randomUUID } from 'node:crypto';
import type { Server } from 'socket.io';
import type { ClientToServerEvents, Rng, ServerToClientEvents } from '../../shared/types.js';
import { createCpuMemory, cpuActionDelayMs, decideCpuAction, type CpuAction, type CpuMemory } from '../../shared/cpu/cpuPlayer.js';
import { toPublicGameState } from '../../shared/game/publicState.js';
import { toHandsView } from '../../shared/game/handsView.js';
import type { GameManager } from './gameManager.js';
import type { Room, RoomPlayer, RoomStore } from '../rooms/roomStore.js';
import type { RoomRepository } from '../persistence/roomRepository.js';
import { buildRoomSnapshot } from '../persistence/roomSnapshot.js';
import { broadcastGameStateRaw, broadcastHandsView, emitGameEndedIfNeeded, emitGuardEventResolved } from '../socket/handlers.js';

type AppServer = Server<ClientToServerEvents, ServerToClientEvents>;

export const DEFAULT_CPU_TICK_MS = 200;

interface CpuSlot {
  readonly memory: CpuMemory;
  /** 予定している行動の種類と時刻。何も予定していなければnull。 */
  plan: { readonly type: CpuAction['type']; readonly dueAt: number } | null;
}

export interface CpuDriverOptions {
  readonly tickMs?: number;
  /** 行動までの待ち時間。テストでは0にする。 */
  readonly delayMs?: (action: CpuAction, rng: Rng) => number;
  readonly now?: () => number;
}

/** CPUを動かし始める。停止用の関数を返す。 */
export function startCpuDriver(
  io: AppServer,
  store: RoomStore,
  gameManager: GameManager,
  repository: RoomRepository,
  options: CpuDriverOptions = {},
): () => void {
  const rng = gameManager.getRng();
  const delayMs = options.delayMs ?? cpuActionDelayMs;
  const now = options.now ?? Date.now;
  const slots = new Map<string, CpuSlot>();

  const slotFor = (code: string, playerId: string): CpuSlot => {
    const key = `${code}:${playerId}`;
    let slot = slots.get(key);
    if (slot === undefined) {
      slot = { memory: createCpuMemory(), plan: null };
      slots.set(key, slot);
    }
    return slot;
  };

  const decide = (room: Room, cpu: RoomPlayer, slot: CpuSlot): CpuAction | null => {
    const state = gameManager.getGame(room.code);
    if (state === undefined || cpu.cpuLevel === null || state.players[cpu.id] === undefined) {
      return null;
    }
    return decideCpuAction({
      playerId: cpu.id,
      level: cpu.cpuLevel,
      publicState: toPublicGameState(state),
      handsView: toHandsView(state, cpu.id),
      memory: slot.memory,
      rng,
    });
  };

  const tick = (): void => {
    const liveKeys = new Set<string>();
    for (const code of gameManager.activeGameCodes()) {
      const room = store.getRoom(code);
      if (room === undefined || room.status !== 'playing') {
        continue;
      }
      for (const cpu of room.players) {
        if (cpu.cpuLevel === null) {
          continue;
        }
        liveKeys.add(`${code}:${cpu.id}`);
        const slot = slotFor(code, cpu.id);
        const action = decide(room, cpu, slot);
        if (action === null) {
          slot.plan = null;
          continue;
        }
        if (slot.plan === null || slot.plan.type !== action.type) {
          slot.plan = { type: action.type, dueAt: now() + delayMs(action, rng) };
          if (slot.plan.dueAt > now()) {
            continue;
          }
        }
        if (now() < slot.plan.dueAt) {
          continue;
        }
        slot.plan = null;
        perform(room, cpu, action);
      }
    }
    for (const key of slots.keys()) {
      if (!liveKeys.has(key)) slots.delete(key);
    }
  };

  const perform = (room: Room, cpu: RoomPlayer, action: CpuAction): void => {
    let ok = false;
    switch (action.type) {
      case 'placeLucky':
        ok = gameManager.submitLuckyPlacement(room, cpu.id, action.position).ok;
        break;
      case 'flip': {
        const result = gameManager.flipCard(room, cpu.id);
        ok = result.ok;
        if (result.ok) {
          if (result.guardEvent !== null) io.to(room.code).emit('game:guardEvent:triggered', result.guardEvent);
          if (result.roundSummary !== null) io.to(room.code).emit('game:round:resolved', result.roundSummary);
        }
        break;
      }
      case 'stop': {
        const result = gameManager.stop(room, cpu.id);
        ok = result.ok;
        if (result.ok) {
          if (action.chat !== null) {
            io.to(room.code).emit('chat:message', { id: randomUUID(), playerId: cpu.id, text: action.chat, at: Date.now() });
          }
          if (result.roundSummary !== null) io.to(room.code).emit('game:round:resolved', result.roundSummary);
        }
        break;
      }
      case 'answerGuard': {
        const result = gameManager.respondToGuardEvent(room, cpu.id, action.count);
        ok = result.ok;
        if (result.ok) {
          emitGuardEventResolved(io, room, result.resolved);
          if (result.roundSummary !== null) io.to(room.code).emit('game:round:resolved', result.roundSummary);
        }
        break;
      }
      case 'readRoundResult':
        ok = gameManager.readRoundResult(room, cpu.id).ok;
        break;
      case 'readyNextGame':
        ok = gameManager.readyForNextGame(room, cpu.id).ok;
        break;
    }
    if (!ok) {
      return;
    }

    repository.save(room.code, buildRoomSnapshot(room, gameManager.getGame(room.code) ?? null, Date.now())).catch((err: unknown) => {
      console.error(`[persistence] failed to save room ${room.code}:`, err);
    });
    broadcastGameStateRaw(io, store, gameManager, room);
    broadcastHandsView(io, store, gameManager, room);
    emitGameEndedIfNeeded(io, gameManager, room);
  };

  const interval = setInterval(tick, options.tickMs ?? DEFAULT_CPU_TICK_MS);
  interval.unref?.();
  return () => clearInterval(interval);
}
