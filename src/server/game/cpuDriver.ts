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
import { createV7CpuMemory, decideV7CpuAction, v7CpuActionDelayMs, type V7CpuAction, type V7CpuMemory } from '../../shared/v7/cpu.js';
import { toV7View } from '../../shared/v7/view.js';
import { decideV9CpuAction, v9CpuActionDelayMs, type V9CpuAction } from '../../shared/v9/cpu.js';
import { toV9View } from '../../shared/v9/view.js';
import { decideV10CpuAction, v10CpuActionDelayMs, type V10CpuAction } from '../../shared/v10/cpu.js';
import { toV10View } from '../../shared/v10/view.js';
import { decideV11CpuAction, v11CpuActionDelayMs, type V11CpuAction } from '../../shared/v11/cpu.js';
import { toV11View } from '../../shared/v11/view.js';
import { decideV12CpuAction, v12CpuActionDelayMs, type V12CpuAction } from '../../shared/v12/cpu.js';
import { toV12View } from '../../shared/v12/view.js';
import { broadcastGameStateRaw, broadcastHandsView, emitGameEndedIfNeeded, emitGuardEventResolved } from '../socket/handlers.js';

type AppServer = Server<ClientToServerEvents, ServerToClientEvents>;

export const DEFAULT_CPU_TICK_MS = 200;

interface CpuSlot {
  readonly memory: CpuMemory;
  /** 予定している行動の種類と時刻。何も予定していなければnull。 */
  plan: { readonly type: CpuAction['type']; readonly dueAt: number } | null;
}

interface V9CpuSlot {
  plan: { readonly type: V9CpuAction['type']; readonly dueAt: number } | null;
}

interface V12CpuSlot {
  plan: { readonly type: V12CpuAction['type']; readonly dueAt: number } | null;
}

interface V11CpuSlot {
  plan: { readonly type: V11CpuAction['type']; readonly dueAt: number } | null;
}

interface V10CpuSlot {
  plan: { readonly type: V10CpuAction['type']; readonly dueAt: number } | null;
}

interface V7CpuSlot {
  readonly memory: V7CpuMemory;
  plan: { readonly type: V7CpuAction['type']; readonly dueAt: number } | null;
}

export interface CpuDriverOptions {
  readonly tickMs?: number;
  /** 行動までの待ち時間。テストでは0にする(ver7のCPUにも同じ関数を使う)。 */
  readonly delayMs?: (action: CpuAction | V7CpuAction | V9CpuAction | V10CpuAction | V11CpuAction | V12CpuAction, rng: Rng) => number;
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
  const delayMs = options.delayMs ?? ((action: CpuAction | V7CpuAction, r: Rng) =>
    action.type === 'buyKey' || action.type === 'passBuy' || action.type === 'roll' || (action.type === 'flip' && 'index' in action)
      ? v7CpuActionDelayMs(action as V7CpuAction, r)
      : cpuActionDelayMs(action as CpuAction, r));
  const v7Slots = new Map<string, V7CpuSlot>();
  const v9Slots = new Map<string, V9CpuSlot>();
  const v10Slots = new Map<string, V10CpuSlot>();
  const v11Slots = new Map<string, V11CpuSlot>();
  const v12Slots = new Map<string, V12CpuSlot>();

  /** ver12のCPU1人ぶん: 考え直して、予定時刻が来ていれば実行する。 */
  const tickV12 = (room: Room, cpu: RoomPlayer): void => {
    const state = gameManager.getV12Game(room.code);
    if (state === undefined || cpu.cpuLevel === null || state.players[cpu.id] === undefined) {
      return;
    }
    const key = `${room.code}:${cpu.id}`;
    let slot = v12Slots.get(key);
    if (slot === undefined) {
      slot = { plan: null };
      v12Slots.set(key, slot);
    }
    const action = decideV12CpuAction({ playerId: cpu.id, level: cpu.cpuLevel, view: toV12View(state, cpu.id), rng });
    if (action === null) {
      slot.plan = null;
      return;
    }
    if (slot.plan === null || slot.plan.type !== action.type) {
      const wait = options.delayMs !== undefined ? options.delayMs(action, rng) : v12CpuActionDelayMs(action, rng);
      slot.plan = { type: action.type, dueAt: now() + wait };
    }
    if (now() < slot.plan.dueAt) {
      return;
    }
    slot.plan = null;
    let ok = false;
    switch (action.type) {
      case 'secret':
        ok = gameManager.pickSecretV12(room, cpu.id, action.deck).ok;
        break;
      case 'draw':
        ok = gameManager.drawV12(room, cpu.id, action.deck).ok;
        break;
      case 'place':
        ok = gameManager.placeV12(room, cpu.id, action.toId).ok;
        break;
      case 'discard':
        ok = gameManager.discardV12(room, cpu.id).ok;
        break;
      case 'stop':
        ok = gameManager.stopV12(room, cpu.id).ok;
        break;
      case 'challenge':
        ok = gameManager.challengeV12(room, cpu.id, action.guess).ok;
        break;
      case 'guardAddJoin':
        ok = gameManager.guardAddV12(room, cpu.id, action.deck).ok;
        break;
      case 'guardKeep':
        ok = gameManager.guardKeepV12(room, cpu.id, action.keep).ok;
        break;
      case 'guardSwap':
        ok = gameManager.guardSwapV12(room, cpu.id, action.deck).ok;
        break;
      case 'guardEscape':
        ok = gameManager.guardEscapeV12(room, cpu.id, action.guess).ok;
        break;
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
    repository
      .save(room.code, buildRoomSnapshot(room, null, Date.now(), null, null, null, null, gameManager.getV12Game(room.code) ?? null))
      .catch((err: unknown) => {
        console.error(`[persistence] failed to save room ${room.code}:`, err);
      });
    broadcastHandsView(io, store, gameManager, room);
  };

  /** ver11のCPU1人ぶん: 考え直して、予定時刻が来ていれば実行する。 */
  const tickV11 = (room: Room, cpu: RoomPlayer): void => {
    const state = gameManager.getV11Game(room.code);
    if (state === undefined || cpu.cpuLevel === null || state.players[cpu.id] === undefined) {
      return;
    }
    const key = `${room.code}:${cpu.id}`;
    let slot = v11Slots.get(key);
    if (slot === undefined) {
      slot = { plan: null };
      v11Slots.set(key, slot);
    }
    const action = decideV11CpuAction({ playerId: cpu.id, level: cpu.cpuLevel, view: toV11View(state, cpu.id), rng });
    if (action === null) {
      slot.plan = null;
      return;
    }
    if (slot.plan === null || slot.plan.type !== action.type) {
      const wait = options.delayMs !== undefined ? options.delayMs(action, rng) : v11CpuActionDelayMs(action, rng);
      slot.plan = { type: action.type, dueAt: now() + wait };
    }
    if (now() < slot.plan.dueAt) {
      return;
    }
    slot.plan = null;
    let ok = false;
    switch (action.type) {
      case 'draw':
        ok = gameManager.drawV11(room, cpu.id).ok;
        break;
      case 'place':
        ok = gameManager.placeV11(room, cpu.id, action.toId).ok;
        break;
      case 'discard':
        ok = gameManager.discardV11(room, cpu.id).ok;
        break;
      case 'stop':
        ok = gameManager.stopV11(room, cpu.id).ok;
        break;
      case 'challenge':
        ok = gameManager.challengeV11(room, cpu.id, action.guess).ok;
        break;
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
    repository
      .save(room.code, buildRoomSnapshot(room, null, Date.now(), null, null, null, gameManager.getV11Game(room.code) ?? null))
      .catch((err: unknown) => {
        console.error(`[persistence] failed to save room ${room.code}:`, err);
      });
    broadcastHandsView(io, store, gameManager, room);
  };

  /** ver10のCPU1人ぶん: 考え直して、予定時刻が来ていれば実行する。 */
  const tickV10 = (room: Room, cpu: RoomPlayer): void => {
    const state = gameManager.getV10Game(room.code);
    if (state === undefined || cpu.cpuLevel === null || state.players[cpu.id] === undefined) {
      return;
    }
    const key = `${room.code}:${cpu.id}`;
    let slot = v10Slots.get(key);
    if (slot === undefined) {
      slot = { plan: null };
      v10Slots.set(key, slot);
    }
    const action = decideV10CpuAction({ playerId: cpu.id, level: cpu.cpuLevel, view: toV10View(state, cpu.id), rng });
    if (action === null) {
      slot.plan = null;
      return;
    }
    if (slot.plan === null || slot.plan.type !== action.type) {
      const wait = options.delayMs !== undefined ? options.delayMs(action, rng) : v10CpuActionDelayMs(action, rng);
      slot.plan = { type: action.type, dueAt: now() + wait };
    }
    if (now() < slot.plan.dueAt) {
      return;
    }
    slot.plan = null;
    let ok = false;
    switch (action.type) {
      case 'draw':
        ok = gameManager.drawV10(room, cpu.id, action.targetId, action.index).ok;
        break;
      case 'stop':
        ok = gameManager.stopV10(room, cpu.id).ok;
        break;
      case 'challenge':
        ok = gameManager.challengeV10(room, cpu.id, action.guess).ok;
        break;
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
    repository
      .save(room.code, buildRoomSnapshot(room, null, Date.now(), null, null, gameManager.getV10Game(room.code) ?? null))
      .catch((err: unknown) => {
        console.error(`[persistence] failed to save room ${room.code}:`, err);
      });
    broadcastHandsView(io, store, gameManager, room);
  };

  /** ver9のCPU1人ぶん: 考え直して、予定時刻が来ていれば実行する。 */
  const tickV9 = (room: Room, cpu: RoomPlayer): void => {
    const state = gameManager.getV9Game(room.code);
    if (state === undefined || cpu.cpuLevel === null || state.players[cpu.id] === undefined) {
      return;
    }
    const key = `${room.code}:${cpu.id}`;
    let slot = v9Slots.get(key);
    if (slot === undefined) {
      slot = { plan: null };
      v9Slots.set(key, slot);
    }
    const action = decideV9CpuAction({ playerId: cpu.id, level: cpu.cpuLevel, view: toV9View(state, cpu.id), rng });
    if (action === null) {
      slot.plan = null;
      return;
    }
    if (slot.plan === null || slot.plan.type !== action.type) {
      const wait = options.delayMs !== undefined ? options.delayMs(action, rng) : v9CpuActionDelayMs(action, rng);
      slot.plan = { type: action.type, dueAt: now() + wait };
    }
    if (now() < slot.plan.dueAt) {
      return;
    }
    slot.plan = null;
    let ok = false;
    switch (action.type) {
      case 'play':
        ok = gameManager.playV9(room, cpu.id, action.index, action.mode).ok;
        break;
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
    repository.save(room.code, buildRoomSnapshot(room, null, Date.now(), null, gameManager.getV9Game(room.code) ?? null)).catch((err: unknown) => {
      console.error(`[persistence] failed to save room ${room.code}:`, err);
    });
    broadcastHandsView(io, store, gameManager, room);
  };

  /** ver7のCPU1人ぶん: 考え直して、予定時刻が来ていれば実行する。 */
  const tickV7 = (room: Room, cpu: RoomPlayer): void => {
    const state = gameManager.getV7Game(room.code);
    if (state === undefined || cpu.cpuLevel === null || state.players[cpu.id] === undefined) {
      return;
    }
    const key = `${room.code}:${cpu.id}`;
    let slot = v7Slots.get(key);
    if (slot === undefined) {
      slot = { memory: createV7CpuMemory(), plan: null };
      v7Slots.set(key, slot);
    }
    const action = decideV7CpuAction({ playerId: cpu.id, level: cpu.cpuLevel, view: toV7View(state, cpu.id), memory: slot.memory, rng });
    if (action === null) {
      slot.plan = null;
      return;
    }
    if (slot.plan === null || slot.plan.type !== action.type) {
      const wait = options.delayMs !== undefined ? options.delayMs(action, rng) : v7CpuActionDelayMs(action, rng, state.playMode);
      slot.plan = { type: action.type, dueAt: now() + wait };
    }
    if (now() < slot.plan.dueAt) {
      return;
    }
    slot.plan = null;
    let ok = false;
    switch (action.type) {
      case 'flip':
        ok = gameManager.flipCardV7(room, cpu.id, action.index).ok;
        break;
      case 'stop':
        ok = gameManager.stopV7(room, cpu.id).ok;
        break;
      case 'buyKey':
        ok = gameManager.drawKeyV7(room, cpu.id).ok;
        break;
      case 'passBuy':
        ok = gameManager.passBuyV7(room, cpu.id).ok;
        break;
      case 'roll':
        ok = gameManager.rollDieV7(room, cpu.id).ok;
        break;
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
    repository.save(room.code, buildRoomSnapshot(room, null, Date.now(), gameManager.getV7Game(room.code) ?? null)).catch((err: unknown) => {
      console.error(`[persistence] failed to save room ${room.code}:`, err);
    });
    broadcastHandsView(io, store, gameManager, room);
  };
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
        if (gameManager.getV12Game(code) !== undefined) {
          tickV12(room, cpu);
          continue;
        }
        if (gameManager.getV11Game(code) !== undefined) {
          tickV11(room, cpu);
          continue;
        }
        if (gameManager.getV10Game(code) !== undefined) {
          tickV10(room, cpu);
          continue;
        }
        if (gameManager.getV9Game(code) !== undefined) {
          tickV9(room, cpu);
          continue;
        }
        if (gameManager.getV7Game(code) !== undefined) {
          tickV7(room, cpu);
          continue;
        }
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
    for (const key of v7Slots.keys()) {
      if (!liveKeys.has(key)) v7Slots.delete(key);
    }
    for (const key of v9Slots.keys()) {
      if (!liveKeys.has(key)) v9Slots.delete(key);
    }
    for (const key of v10Slots.keys()) {
      if (!liveKeys.has(key)) v10Slots.delete(key);
    }
    for (const key of v11Slots.keys()) {
      if (!liveKeys.has(key)) v11Slots.delete(key);
    }
    for (const key of v12Slots.keys()) {
      if (!liveKeys.has(key)) v12Slots.delete(key);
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
