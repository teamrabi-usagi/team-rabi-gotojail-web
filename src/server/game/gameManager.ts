/**
 * ルームごとのゲームセッション管理。
 *
 * `RoomStore`(lobby/room管理)と`src/shared/game/engine.ts`(ゲームルールの純粋ロジック)の
 * 橋渡し。host判定・人数制約・lobbyからの開始条件など「ルームに関する権限確認」はここに置き、
 * ルールそのものはengine.tsから動かさない。
 */

import type { Rng } from '../../shared/types.js';
import {
  advanceFromRoundEnd,
  createGameState,
  flipCard,
  markReadyForNextGame,
  markRoundResultRead,
  respondToGuardEvent,
  stop,
  submitLuckyPlacement,
  type EngineResult,
  type FlipCardResult,
  type RespondToGuardEventResult,
  type StopResult,
} from '../../shared/game/engine.js';
import { RULES_VERSION, type GameState } from '../../shared/game/state.js';
import { isPresent, MAX_PLAYERS, MIN_PLAYERS, type Room, type StoreResult } from '../rooms/roomStore.js';

function fail<T>(code: string, message: string): StoreResult<T> {
  return { ok: false, code, message };
}

/**
 * 接続中の全員(CPU込み。CPUは自分で押す)がreadyIdsに入っているか。切断中の人は待たない(切断したままだと誰も先へ進めなくなるため。
 * 座席は残るので、戻れば続きから参加できる)。接続中の人間が0人なら進めない(CPUだけでは進めない)。
 */
function allConnectedReady(room: Room, readyIds: readonly string[]): boolean {
  const present = room.players.filter(isPresent);
  return room.players.some((p) => p.socketId !== null) && present.every((p) => readyIds.includes(p.id));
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

  /**
   * durable snapshotから復元したGameStateを、process内のin-memory Mapへ直接挿入する(Phase 5)。
   * ver6より前のルールで保存されたゲームは復元できないのでfalseを返す(呼び出し側でルームをlobbyに戻す)。
   */
  hydrateGame(code: string, state: GameState): boolean {
    if (this.games.has(code)) {
      return true;
    }
    if ((state as Partial<GameState>).rulesVersion !== RULES_VERSION) {
      return false;
    }
    // 結果の確認待ちを入れる前に保存されたsnapshotには、そのためのフィールドが無い(その時点ではround_endに留まらないので空でよい)。
    const saved = state as Partial<GameState>;
    state.lastRoundSummary = saved.lastRoundSummary ?? null;
    state.roundResultReadyIds = saved.roundResultReadyIds ?? [];
    this.games.set(code, state);
    return true;
  }

  /** ゲーム開始。hostのみ・lobby中のみ・2〜6人のみ・二重開始不可。 */
  startGame(room: Room, requestingPlayerId: string): StoreResult<GameState> {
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
    const state = createGameState(playerIds, this.rng);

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
    return stop(state, playerId, now);
  }

  /** ラウンド結果の表示中に「読んだ」を押す。押した結果、全員が揃って次へ進んだらadvanced=true。 */
  readRoundResult(room: Room, playerId: string): StoreResult<{ advanced: boolean }> {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'このルームはまだゲームを開始していません');
    }
    const result = markRoundResultRead(state, playerId);
    if (!result.ok) {
      return fail(result.code, result.message);
    }
    return { ok: true, value: { advanced: this.advanceRoundIfAllRead(room) } };
  }

  /**
   * 接続中の全員がラウンド結果を「読んだ」なら、次のラウンドの配布(最終ラウンドの後は結果発表)へ進める。
   * 切断で条件が揃うこともあるので、disconnect時にも呼ぶ。
   */
  advanceRoundIfAllRead(room: Room): boolean {
    const state = this.games.get(room.code);
    if (state === undefined || state.phase !== 'round_end' || !allConnectedReady(room, state.roundResultReadyIds)) {
      return false;
    }
    return advanceFromRoundEnd(state, this.rng).ok;
  }

  /** 結果発表中に「次のゲームへ」を押す。押した結果、全員が揃って次のゲームが始まったらrestarted=true。 */
  readyForNextGame(room: Room, playerId: string): StoreResult<{ restarted: boolean }> {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'このルームはまだゲームを開始していません');
    }
    const result = markReadyForNextGame(state, playerId);
    if (!result.ok) {
      return fail(result.code, result.message);
    }
    return { ok: true, value: { restarted: this.startNextGameIfAllReady(room) } };
  }

  /**
   * 接続中の全員が「次のゲームへ」を押していれば、同じ座席順で新しいゲームを始める。
   * 切断で条件が揃うこともあるので、disconnect時にも呼ぶ。
   */
  startNextGameIfAllReady(room: Room): boolean {
    const state = this.games.get(room.code);
    if (state === undefined || state.phase !== 'game_end' || !allConnectedReady(room, state.nextGameReadyIds)) {
      return false;
    }
    this.games.set(room.code, createGameState(state.playerOrder, this.rng));
    return true;
  }

  respondToGuardEvent(room: Room, playerId: string, count: number, now: number = Date.now()): RespondToGuardEventResult {
    const state = this.games.get(room.code);
    if (state === undefined) {
      return { ok: false, code: 'NO_GAME', message: 'このルームはまだゲームを開始していません' };
    }
    return respondToGuardEvent(state, playerId, count, now);
  }
}
