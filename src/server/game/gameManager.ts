/**
 * ルームごとのゲームセッション管理。
 *
 * `RoomStore`(lobby/room管理)と`src/shared/game/engine.ts`(ゲームルールの純粋ロジック)の
 * 橋渡し。host判定・人数制約・lobbyからの開始条件など「ルームに関する権限確認」はここに置き、
 * ルールそのものはengine.tsから動かさない。
 */

import { CLASSIC_RULES, normalizeRuleOptions, type Rng } from '../../shared/types.js';
import {
  createGameState,
  flipCard,
  flipReleaseCard,
  markReadyForNextGame,
  respondToGuardEvent,
  stop,
  submitLuckyPlacement,
  type EngineResult,
  type FlipCardResult,
  type FlipReleaseCardResult,
  type RespondToGuardEventResult,
  type StopResult,
} from '../../shared/game/engine.js';
import type { GameState } from '../../shared/game/state.js';
import { MAX_PLAYERS, MIN_PLAYERS, type Room, type StoreResult } from '../rooms/roomStore.js';

function fail<T>(code: string, message: string): StoreResult<T> {
  return { ok: false, code, message };
}

export class GameManager {
  private readonly games = new Map<string, GameState>();

  /** 乱数源。テストでは決定的な関数を差し替えられるようにしておく。 */
  constructor(private readonly rng: Rng = Math.random) {}

  /** roundTimer.tsなど、GameManager外からも同じ乱数源を使う必要がある箇所用。 */
  getRng(): Rng {
    return this.rng;
  }

  getGame(code: string): GameState | undefined {
    return this.games.get(code);
  }

  /** 現在ゲームが進行中(status='playing')のroom codeを全て返す。roundTimer.tsが使う。 */
  activeGameCodes(): readonly string[] {
    return [...this.games.keys()];
  }

  /** durable snapshotから復元したGameStateを、process内のin-memory Mapへ直接挿入する(Phase 5)。 */
  hydrateGame(code: string, state: GameState): void {
    if (this.games.has(code)) {
      return;
    }
    // ルール選択・次のゲームへの導入前に保存されたsnapshotには、その分のフィールドが無い。既定値で補う。
    const legacy = state as Partial<GameState>;
    if (legacy.nextGameReadyIds === undefined) {
      state.nextGameReadyIds = [];
    }
    if (legacy.roundStartsAt === undefined) {
      state.roundStartsAt = null;
    }
    if (legacy.pendingReleaseDraw === undefined) {
      state.pendingReleaseDraw = null;
    }
    if (legacy.ruleOptions === undefined) {
      Object.assign(state, { ruleOptions: CLASSIC_RULES, releaseDeck: null });
      for (const id of state.playerOrder) {
        const player = state.players[id];
        if (player !== undefined && player.cuffs === undefined) {
          player.cuffs = null;
        }
      }
    }
    this.games.set(code, state);
  }

  /** ゲーム開始。hostのみ・lobby中のみ・2〜5人のみ・二重開始不可。`rawOptions`は未検証のクライアント入力。 */
  startGame(room: Room, requestingPlayerId: string, rawOptions?: unknown, now: number = Date.now()): StoreResult<GameState> {
    if (room.status !== 'lobby') {
      return fail('INVALID_PHASE', 'このルームはすでに開始しているか終了しています');
    }

    const requester = room.players.find((p) => p.id === requestingPlayerId);
    if (requester === undefined || !requester.isHost) {
      return fail('NOT_HOST', 'ホストのみゲームを開始できます');
    }

    if (room.players.length < MIN_PLAYERS || room.players.length > MAX_PLAYERS) {
      return fail('INVALID_PLAYER_COUNT', `プレイヤー数は${MIN_PLAYERS}〜${MAX_PLAYERS}人である必要があります`);
    }

    const playerIds = room.players.map((p) => p.id);
    const state = createGameState(playerIds, this.rng, normalizeRuleOptions(rawOptions), now);

    this.games.set(room.code, state);
    room.status = 'playing';

    return { ok: true, value: state };
  }

  submitLuckyPlacement(room: Room, ownerPlayerId: string, position: number, now: number = Date.now()): EngineResult {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return { ok: false, code: 'NO_GAME', message: 'このルームはまだゲームを開始していません' };
    }
    return submitLuckyPlacement(state, ownerPlayerId, position, now);
  }

  flipCard(room: Room, playerId: string, now: number = Date.now()): FlipCardResult {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return { ok: false, code: 'NO_GAME', message: 'このルームはまだゲームを開始していません' };
    }
    return flipCard(state, playerId, this.rng, now);
  }

  stop(room: Room, playerId: string, now: number = Date.now()): StopResult {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return { ok: false, code: 'NO_GAME', message: 'このルームはまだゲームを開始していません' };
    }
    return stop(state, playerId, this.rng, now);
  }

  /** 結果発表中に「次のゲームへ」を押す。押した結果、全員が揃って次のゲームが始まったらrestarted=true。 */
  readyForNextGame(room: Room, playerId: string, now: number = Date.now()): StoreResult<{ restarted: boolean }> {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'このルームはまだゲームを開始していません');
    }
    const result = markReadyForNextGame(state, playerId);
    if (!result.ok) {
      return fail(result.code, result.message);
    }
    return { ok: true, value: { restarted: this.startNextGameIfAllReady(room, now) } };
  }

  /**
   * 接続中の全員が「次のゲームへ」を押していれば、同じ座席順・同じルールで新しいゲームを始める。
   * 切断中の人は待たない(切断したままだと誰も先へ進めなくなるため)。座席は残るので、戻れば次のゲームに参加できる。
   * 切断で条件が揃うこともあるので、disconnect時にも呼ぶ。
   */
  startNextGameIfAllReady(room: Room, now: number = Date.now()): boolean {
    const state = this.games.get(room.code);
    if (state === undefined || state.phase !== 'game_end') {
      return false;
    }
    const connected = room.players.filter((p) => p.socketId !== null);
    if (connected.length === 0 || !connected.every((p) => state.nextGameReadyIds.includes(p.id))) {
      return false;
    }
    this.games.set(room.code, createGameState(state.playerOrder, this.rng, state.ruleOptions, now));
    return true;
  }

  flipReleaseCard(room: Room, playerId: string, now: number = Date.now()): FlipReleaseCardResult {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return { ok: false, code: 'NO_GAME', message: 'このルームはまだゲームを開始していません' };
    }
    return flipReleaseCard(state, playerId, this.rng, now);
  }

  respondToGuardEvent(room: Room, playerId: string, count: number, now: number = Date.now()): RespondToGuardEventResult {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return { ok: false, code: 'NO_GAME', message: 'このルームはまだゲームを開始していません' };
    }
    return respondToGuardEvent(state, playerId, count, this.rng, now);
  }
}
