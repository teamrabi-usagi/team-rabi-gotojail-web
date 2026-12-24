/**
 * Room(+あればGameState)を durable storage(`RoomRepository`)へ保存してよい形
 * (snapshot)へ変換する、pure関数群。
 *
 * `GameState`(`src/shared/game/state.ts`)はMap/Set/Date/関数を含まないプレーンな
 * データ(Record・配列・プリミティブのみ)のため、そのまま`JSON.stringify`/`JSON.parse`で
 * 損失なく往復できる。`socketId`(プロセス再起動のたびに無意味になるephemeral値)だけは
 * Room側のsnapshotに含めず、復元時に必ず`null`で初期化する。
 */

import { isRulesVersion, type RoomStatus, type RulesVersion } from '../../shared/types.js';
import { isCpuLevel, type CpuLevel } from '../../shared/cpu/cpuPlayer.js';
import type { GameState } from '../../shared/game/state.js';
import { isV7PlayMode, V7_DEFAULT_PLAY_MODE, type GameStateV7, type V7PlayMode } from '../../shared/v7/engine.js';
import type { GameStateV9 } from '../../shared/v9/engine.js';
import type { GameStateV10 } from '../../shared/v10/engine.js';
import type { GameStateV11 } from '../../shared/v11/engine.js';
import type { GameStateV12 } from '../../shared/v12/engine.js';
import type { Room, RoomPlayer } from '../rooms/roomStore.js';

export interface PersistedRoomPlayer {
  readonly id: string;
  readonly name: string;
  readonly isHost: boolean;
  /** raw tokenではなくhashのみ。 */
  readonly reconnectTokenHash: string;
  /** CPUならその強さ。CPUを入れる前に保存されたsnapshotには無い(=人間)。 */
  readonly cpuLevel?: CpuLevel | null;
}

export interface PersistedRoom {
  readonly code: string;
  readonly status: RoomStatus;
  readonly players: readonly PersistedRoomPlayer[];
  readonly emptySince: number | null;
  /** ルールの版を選べるようにする前に保存されたsnapshotには無い(=ver6)。 */
  readonly rulesVersion?: RulesVersion;
  /** ver7の進め方。選べるようにする前のsnapshotには無い(=同時)。 */
  readonly v7Mode?: V7PlayMode;
}

export interface RoomSnapshot {
  readonly room: PersistedRoom;
  /** ゲーム未開始(lobby中)ならnull。 */
  readonly game: GameState | null;
  /** ver7のゲーム(ver6のゲームならnull。ver7を入れる前のsnapshotには無い)。 */
  readonly v7Game?: GameStateV7 | null;
  /** ver9のゲーム(ver9を入れる前のsnapshotには無い)。 */
  readonly v9Game?: GameStateV9 | null;
  /** ver10のゲーム(ver10を入れる前のsnapshotには無い)。 */
  readonly v10Game?: GameStateV10 | null;
  /** ver11のゲーム(ver11を入れる前のsnapshotには無い)。 */
  readonly v11Game?: GameStateV11 | null;
  /** ver12のゲーム(ver12を入れる前のsnapshotには無い)。 */
  readonly v12Game?: GameStateV12 | null;
  /** このsnapshotを保存した時刻(epoch ms)。TTL判定に使う。 */
  readonly updatedAt: number;
}

/** 現在のRoom(+あればGameState)から、永続化してよい形のsnapshotを作る。`socketId`は意図的に含めない。 */
export function buildRoomSnapshot(
  room: Pick<Room, 'code' | 'status' | 'players' | 'emptySince'> & { readonly rulesVersion?: RulesVersion; readonly v7Mode?: V7PlayMode },
  game: GameState | null,
  now: number,
  v7Game: GameStateV7 | null = null,
  v9Game: GameStateV9 | null = null,
  v10Game: GameStateV10 | null = null,
  v11Game: GameStateV11 | null = null,
  v12Game: GameStateV12 | null = null,
): RoomSnapshot {
  return {
    room: {
      code: room.code,
      status: room.status,
      players: room.players.map((p) => toPersistedPlayer(p)),
      emptySince: room.emptySince,
      rulesVersion: room.rulesVersion ?? 6,
      v7Mode: room.v7Mode ?? V7_DEFAULT_PLAY_MODE,
    },
    game,
    v7Game,
    v9Game,
    v10Game,
    v11Game,
    v12Game,
    updatedAt: now,
  };
}

function toPersistedPlayer(player: RoomPlayer): PersistedRoomPlayer {
  return {
    id: player.id,
    name: player.name,
    isHost: player.isHost,
    reconnectTokenHash: player.reconnectTokenHash,
    cpuLevel: player.cpuLevel,
  };
}

/** snapshotのroom部分から、process内で使えるRoomへ復元する。`socketId`は必ず`null`で初期化する。 */
export function hydrateRoomFromSnapshot(persisted: PersistedRoom): Room {
  return {
    code: persisted.code,
    status: persisted.status,
    players: persisted.players.map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      reconnectTokenHash: p.reconnectTokenHash,
      socketId: null,
      cpuLevel: isCpuLevel(p.cpuLevel) ? p.cpuLevel : null,
    })),
    emptySince: persisted.emptySince,
    rulesVersion: isRulesVersion(persisted.rulesVersion) ? persisted.rulesVersion : 6,
    v7Mode: isV7PlayMode(persisted.v7Mode) ? persisted.v7Mode : 'simultaneous',
  };
}

export function isSnapshotExpired(snapshot: RoomSnapshot, now: number, ttlMs: number): boolean {
  return now - snapshot.updatedAt > ttlMs;
}
