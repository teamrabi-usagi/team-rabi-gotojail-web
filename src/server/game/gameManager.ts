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
import {
  advanceFromRoundEndV7,
  buildFaceDeck,
  buildGuardEventDeck,
  createGameStateV7,
  drawKeyV7,
  flipCardV7,
  markReadyForNextGameV7,
  markRoundResultReadV7,
  passBuyV7,
  rollDieV7,
  stopV7,
  V7_RULES_VERSION,
  type GameStateV7,
  type V7Result,
  type V7RoundPlayerSummary,
} from '../../shared/v7/engine.js';
import {
  advanceFromRoundEndV9,
  autoPlayIfTimedOutV9,
  createGameStateV9,
  markReadyForNextGameV9,
  markRoundResultReadV9,
  submitPlayV9,
  V9_MIN_PLAYERS,
  V9_RULES_VERSION,
  type GameStateV9,
  type V9PlayMode,
  type V9Result,
} from '../../shared/v9/engine.js';
import {
  advanceFromRoundEndV10,
  challengeV10,
  createGameStateV10,
  drawV10,
  markReadyForNextGameV10,
  markRoundResultReadV10,
  stopV10,
  V10_RULES_VERSION,
  type GameStateV10,
  type V10Result,
} from '../../shared/v10/engine.js';
import {
  advanceFromRoundEndV11,
  challengeV11,
  createGameStateV11,
  drawV11,
  markReadyForNextGameV11,
  markRoundResultReadV11,
  placeV11,
  discardV11,
  stopV11,
  V11_RULES_VERSION,
  type GameStateV11,
  type V11Result,
} from '../../shared/v11/engine.js';
import {
  advanceFromRoundEndV12,
  challengeV12,
  createGameStateV12,
  discardV12,
  drawV12,
  guardAddJoinV12,
  guardEscapeV12,
  guardKeepV12,
  guardSwapV12,
  markReadyForNextGameV12,
  markRoundResultReadV12,
  pickSecretV12,
  placeV12,
  stopV12,
  V12_MIN_PLAYERS,
  V12_RULES_VERSION,
  type GameStateV12,
  type V12DeckId,
  type V12Result,
} from '../../shared/v12/engine.js';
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
  /** ver7のゲーム。ver6のgamesとは別に持つ(同じルームに両方が入ることはない)。 */
  private readonly v7Games = new Map<string, GameStateV7>();
  /** ver9のゲーム。ver6・ver7とは別に持つ。 */
  private readonly v9Games = new Map<string, GameStateV9>();
  /** ver10のゲーム。他の版とは別に持つ。 */
  private readonly v10Games = new Map<string, GameStateV10>();
  /** ver11のゲーム。他の版とは別に持つ。 */
  private readonly v11Games = new Map<string, GameStateV11>();
  /** ver12のゲーム。他の版とは別に持つ。 */
  private readonly v12Games = new Map<string, GameStateV12>();

  /** 乱数源。テストでは決定的な関数を差し替えられるようにしておく。 */
  constructor(private readonly rng: Rng = Math.random) {}

  /** roundTimer.tsなど、GameManager外からも同じ乱数源を使う必要がある箇所用。 */
  getRng(): Rng {
    return this.rng;
  }

  getGame(code: string): GameState | undefined {
    return this.games.get(code);
  }

  getV7Game(code: string): GameStateV7 | undefined {
    return this.v7Games.get(code);
  }

  getV9Game(code: string): GameStateV9 | undefined {
    return this.v9Games.get(code);
  }

  getV10Game(code: string): GameStateV10 | undefined {
    return this.v10Games.get(code);
  }

  /** 現在ゲームが進行中(status='playing')のroom codeを全て返す(ver6・ver7・ver9・ver10)。 */
  activeGameCodes(): readonly string[] {
    return [...this.games.keys(), ...this.v7Games.keys(), ...this.v9Games.keys(), ...this.v10Games.keys(), ...this.v11Games.keys(), ...this.v12Games.keys()];
  }

  getV12Game(code: string): GameStateV12 | undefined {
    return this.v12Games.get(code);
  }

  /** ver12のsnapshotを復元する。 */
  hydrateV12Game(code: string, state: GameStateV12): boolean {
    if (this.v12Games.has(code)) {
      return true;
    }
    if ((state as Partial<GameStateV12>).rulesVersion !== V12_RULES_VERSION) {
      return false;
    }
    this.v12Games.set(code, state);
    return true;
  }

  /** ver12の操作をまとめて呼ぶ(GameManager の外から op を渡す)。 */
  v12Op(room: Room, op: (state: GameStateV12, rng: Rng) => V12Result): StoreResult<null> {
    const state = this.v12Games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'ver12のゲームは始まっていません');
    }
    const result = op(state, this.rng);
    return result.ok ? { ok: true, value: null } : fail(result.code, result.message);
  }

  pickSecretV12(room: Room, playerId: string, deck: V12DeckId): StoreResult<null> {
    return this.v12Op(room, (s, rng) => pickSecretV12(s, playerId, deck, rng));
  }

  drawV12(room: Room, playerId: string, deck: V12DeckId): StoreResult<null> {
    return this.v12Op(room, (s) => drawV12(s, playerId, deck));
  }

  placeV12(room: Room, playerId: string, toId: string | null): StoreResult<null> {
    return this.v12Op(room, (s) => placeV12(s, playerId, toId));
  }

  discardV12(room: Room, playerId: string): StoreResult<null> {
    return this.v12Op(room, (s) => discardV12(s, playerId));
  }

  stopV12(room: Room, playerId: string): StoreResult<null> {
    return this.v12Op(room, (s) => stopV12(s, playerId));
  }

  challengeV12(room: Room, playerId: string, guess: readonly number[] | null): StoreResult<null> {
    return this.v12Op(room, (s) => challengeV12(s, playerId, guess));
  }

  guardAddV12(room: Room, playerId: string, deck: V12DeckId | null): StoreResult<null> {
    return this.v12Op(room, (s) => guardAddJoinV12(s, playerId, deck));
  }

  guardKeepV12(room: Room, playerId: string, keep: boolean): StoreResult<null> {
    return this.v12Op(room, (s) => guardKeepV12(s, playerId, keep));
  }

  guardSwapV12(room: Room, playerId: string, deck: V12DeckId | null): StoreResult<null> {
    return this.v12Op(room, (s) => guardSwapV12(s, playerId, deck));
  }

  guardEscapeV12(room: Room, playerId: string, guess: readonly number[] | null): StoreResult<null> {
    return this.v12Op(room, (s) => guardEscapeV12(s, playerId, guess));
  }

  getV11Game(code: string): GameStateV11 | undefined {
    return this.v11Games.get(code);
  }

  /** ver11のsnapshotを復元する。 */
  hydrateV11Game(code: string, state: GameStateV11): boolean {
    if (this.v11Games.has(code)) {
      return true;
    }
    if ((state as Partial<GameStateV11>).rulesVersion !== V11_RULES_VERSION) {
      return false;
    }
    this.v11Games.set(code, state);
    return true;
  }

  private v11Op(room: Room, op: (state: GameStateV11) => V11Result): StoreResult<null> {
    const state = this.v11Games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'ver11のゲームは始まっていません');
    }
    const result = op(state);
    return result.ok ? { ok: true, value: null } : fail(result.code, result.message);
  }

  drawV11(room: Room, playerId: string): StoreResult<null> {
    return this.v11Op(room, (s) => drawV11(s, playerId));
  }

  placeV11(room: Room, playerId: string, toId: string | null): StoreResult<null> {
    return this.v11Op(room, (s) => placeV11(s, playerId, toId));
  }

  discardV11(room: Room, playerId: string): StoreResult<null> {
    return this.v11Op(room, (s) => discardV11(s, playerId));
  }

  stopV11(room: Room, playerId: string): StoreResult<null> {
    return this.v11Op(room, (s) => stopV11(s, playerId));
  }

  challengeV11(room: Room, playerId: string, guess: readonly number[] | null): StoreResult<null> {
    return this.v11Op(room, (s) => challengeV11(s, playerId, guess));
  }

  /** ver10のsnapshotを復元する。 */
  hydrateV10Game(code: string, state: GameStateV10): boolean {
    if (this.v10Games.has(code)) {
      return true;
    }
    if ((state as Partial<GameStateV10>).rulesVersion !== V10_RULES_VERSION) {
      return false;
    }
    this.v10Games.set(code, state);
    return true;
  }

  private v10Op(room: Room, op: (state: GameStateV10) => V10Result): StoreResult<null> {
    const state = this.v10Games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'ver10のゲームは始まっていません');
    }
    const result = op(state);
    return result.ok ? { ok: true, value: null } : fail(result.code, result.message);
  }

  drawV10(room: Room, playerId: string, targetId: string, index: number): StoreResult<null> {
    return this.v10Op(room, (s) => drawV10(s, playerId, targetId, index));
  }

  stopV10(room: Room, playerId: string): StoreResult<null> {
    return this.v10Op(room, (s) => stopV10(s, playerId));
  }

  challengeV10(room: Room, playerId: string, guess: readonly number[] | null): StoreResult<null> {
    return this.v10Op(room, (s) => challengeV10(s, playerId, guess));
  }

  /** ver9のsnapshotを復元する。 */
  hydrateV9Game(code: string, state: GameStateV9): boolean {
    if (this.v9Games.has(code)) {
      return true;
    }
    if ((state as Partial<GameStateV9>).rulesVersion !== V9_RULES_VERSION) {
      return false;
    }
    this.v9Games.set(code, state);
    return true;
  }

  private v9Op(room: Room, op: (state: GameStateV9) => V9Result): StoreResult<null> {
    const state = this.v9Games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'ver9のゲームは始まっていません');
    }
    const result = op(state);
    return result.ok ? { ok: true, value: null } : fail(result.code, result.message);
  }

  playV9(room: Room, playerId: string, index: number, mode: V9PlayMode, now: number = Date.now()): StoreResult<null> {
    return this.v9Op(room, (s) => submitPlayV9(s, playerId, index, mode, now, this.rng));
  }

  /** 締め切りを過ぎた手番を自動で解決する(roundTimer から呼ぶ)。解決したらtrue。 */
  autoPlayV9IfTimedOut(code: string, now: number = Date.now()): boolean {
    const state = this.v9Games.get(code);
    return state !== undefined && autoPlayIfTimedOutV9(state, now, this.rng);
  }

  /** ver7のsnapshotを復元する。 */
  hydrateV7Game(code: string, state: GameStateV7): boolean {
    if (this.v7Games.has(code)) {
      return true;
    }
    if ((state as Partial<GameStateV7>).rulesVersion !== V7_RULES_VERSION) {
      return false;
    }
    // 未払い・アウトの蓄積の導入前のスナップショット: 鍵の代金はもう刑期に入っているので未払いは0、もらったアウトも0から。
    for (const p of Object.values(state.players)) {
      p.unpaid ??= 0;
      p.paidAtEnd ??= 0;
      p.extraOuts ??= 0;
      // 2アウトの導入前(アウトの種類があった頃)のスナップショット: アウトはどれも1つ分、2アウトは0枚として続ける。
      (p.composition as { doubleOuts?: number }).doubleOuts ??= 0;
      p.hand = p.hand.map((c) => (c.kind === 'out' && typeof c.value !== 'number' ? { ...c, value: 1 } : c));
      // 看守イベントの導入前のスナップショット: 確定分・補正なしで続ける(めくり途中の看守の強制めくりはそのまま)。
      p.locked ??= 0;
      p.gift ??= 0;
      p.outModifier ??= 0;
      p.guardEvent ??= null;
    }
    // 進め方の導入前のスナップショット: 同時モードで続ける。捨て札(アウトの種類があった頃)は捨てる。
    const legacy = state as { playMode?: GameStateV7['playMode']; currentTurnId?: string | null; discardOuts?: number[] };
    legacy.playMode ??= 'simultaneous';
    legacy.currentTurnId ??= null;
    delete legacy.discardOuts;
    // 出目カードの山札の導入前のスナップショット: 持っているOKの目を抜いた山札を作り直す(買うフェーズは無かったので null)。
    const legacyBuy = state as { faceDeck?: number[]; buyTurnId?: string | null; buyPassedIds?: string[]; lastFaceDraw?: GameStateV7['lastFaceDraw'] };
    if (legacyBuy.faceDeck === undefined) {
      const deck = buildFaceDeck(Object.values(state.players).flatMap((p) => p.okFaces));
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [deck[i], deck[j]] = [deck[j] as number, deck[i] as number];
      }
      legacyBuy.faceDeck = deck;
    }
    legacyBuy.buyTurnId ??= null;
    legacyBuy.buyPassedIds ??= [];
    legacyBuy.lastFaceDraw ??= null;
    // 看守イベント山の導入前のスナップショット: 新しくシャッフルした山から始める。
    const legacyGuard = state as { guardDeck?: GameStateV7['guardDeck']; guardDiscard?: GameStateV7['guardDiscard']; lastGuardEvent?: GameStateV7['lastGuardEvent'] };
    if (legacyGuard.guardDeck === undefined) {
      const deck = buildGuardEventDeck();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [deck[i], deck[j]] = [deck[j]!, deck[i]!];
      }
      legacyGuard.guardDeck = deck;
    }
    legacyGuard.guardDiscard ??= [];
    legacyGuard.lastGuardEvent ??= null;
    for (const row of state.lastRoundSummary?.players ?? []) {
      const legacyRow = row as { locked?: number; gift?: number; guardEvent?: V7RoundPlayerSummary['guardEvent'] };
      legacyRow.locked ??= 0;
      legacyRow.gift ??= 0;
      legacyRow.guardEvent ??= null;
    }
    this.v7Games.set(code, state);
    return true;
  }

  private v7Op(room: Room, op: (state: GameStateV7) => V7Result): StoreResult<null> {
    const state = this.v7Games.get(room.code);
    if (state === undefined) {
      return fail('NO_GAME', 'ver7のゲームは始まっていません');
    }
    const result = op(state);
    return result.ok ? { ok: true, value: null } : fail(result.code, result.message);
  }

  flipCardV7(room: Room, playerId: string, index: number, now: number = Date.now()): StoreResult<null> {
    return this.v7Op(room, (s) => flipCardV7(s, playerId, index, now, this.rng));
  }

  stopV7(room: Room, playerId: string, now: number = Date.now()): StoreResult<null> {
    return this.v7Op(room, (s) => stopV7(s, playerId, now));
  }

  drawKeyV7(room: Room, playerId: string): StoreResult<null> {
    return this.v7Op(room, (s) => drawKeyV7(s, playerId));
  }

  passBuyV7(room: Room, playerId: string): StoreResult<null> {
    return this.v7Op(room, (s) => passBuyV7(s, playerId));
  }

  rollDieV7(room: Room, playerId: string): StoreResult<null> {
    return this.v7Op(room, (s) => rollDieV7(s, playerId, this.rng));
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
  startGame(room: Room, requestingPlayerId: string): StoreResult<GameState | GameStateV7 | GameStateV9 | GameStateV10 | GameStateV11 | GameStateV12> {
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
    this.games.delete(room.code);
    this.v7Games.delete(room.code);
    this.v9Games.delete(room.code);
    this.v10Games.delete(room.code);
    this.v11Games.delete(room.code);
    this.v12Games.delete(room.code);
    if (room.rulesVersion === 12) {
      if (room.players.length < V12_MIN_PLAYERS) {
        return fail('INVALID_PLAYER_COUNT', `ver12は${V12_MIN_PLAYERS}〜${MAX_PLAYERS}人で遊びます`);
      }
      const v12 = createGameStateV12(playerIds, this.rng);
      this.v12Games.set(room.code, v12);
      room.status = 'playing';
      return { ok: true, value: v12 };
    }
    if (room.rulesVersion === 11) {
      const v11 = createGameStateV11(playerIds, this.rng);
      this.v11Games.set(room.code, v11);
      room.status = 'playing';
      return { ok: true, value: v11 };
    }
    if (room.rulesVersion === 10) {
      const v10 = createGameStateV10(playerIds, this.rng);
      this.v10Games.set(room.code, v10);
      room.status = 'playing';
      return { ok: true, value: v10 };
    }
    if (room.rulesVersion === 9) {
      if (room.players.length < V9_MIN_PLAYERS) {
        return fail('INVALID_PLAYER_COUNT', `ver9は${V9_MIN_PLAYERS}〜${MAX_PLAYERS}人で遊びます`);
      }
      const v9 = createGameStateV9(playerIds, this.rng, Date.now());
      this.v9Games.set(room.code, v9);
      room.status = 'playing';
      return { ok: true, value: v9 };
    }
    if (room.rulesVersion === 7) {
      const v7 = createGameStateV7(playerIds, this.rng, Date.now(), room.v7Mode);
      this.v7Games.set(room.code, v7);
      room.status = 'playing';
      return { ok: true, value: v7 };
    }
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
    const v12 = this.v12Games.get(room.code);
    if (v12 !== undefined) {
      const r = markRoundResultReadV12(v12, playerId);
      return r.ok ? { ok: true, value: { advanced: this.advanceRoundIfAllRead(room) } } : fail(r.code, r.message);
    }
    const v11 = this.v11Games.get(room.code);
    if (v11 !== undefined) {
      const r = markRoundResultReadV11(v11, playerId);
      return r.ok ? { ok: true, value: { advanced: this.advanceRoundIfAllRead(room) } } : fail(r.code, r.message);
    }
    const v10 = this.v10Games.get(room.code);
    if (v10 !== undefined) {
      const r = markRoundResultReadV10(v10, playerId);
      return r.ok ? { ok: true, value: { advanced: this.advanceRoundIfAllRead(room) } } : fail(r.code, r.message);
    }
    const v9 = this.v9Games.get(room.code);
    if (v9 !== undefined) {
      const r = markRoundResultReadV9(v9, playerId);
      return r.ok ? { ok: true, value: { advanced: this.advanceRoundIfAllRead(room) } } : fail(r.code, r.message);
    }
    const v7 = this.v7Games.get(room.code);
    if (v7 !== undefined) {
      const r = markRoundResultReadV7(v7, playerId);
      return r.ok ? { ok: true, value: { advanced: this.advanceRoundIfAllRead(room) } } : fail(r.code, r.message);
    }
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
    const v12 = this.v12Games.get(room.code);
    if (v12 !== undefined) {
      if (v12.phase !== 'round_end' || !allConnectedReady(room, v12.roundResultReadyIds)) {
        return false;
      }
      return advanceFromRoundEndV12(v12, this.rng).ok;
    }
    const v11 = this.v11Games.get(room.code);
    if (v11 !== undefined) {
      if (v11.phase !== 'round_end' || !allConnectedReady(room, v11.roundResultReadyIds)) {
        return false;
      }
      return advanceFromRoundEndV11(v11, this.rng).ok;
    }
    const v10 = this.v10Games.get(room.code);
    if (v10 !== undefined) {
      if (v10.phase !== 'round_end' || !allConnectedReady(room, v10.roundResultReadyIds)) {
        return false;
      }
      return advanceFromRoundEndV10(v10, this.rng).ok;
    }
    const v9 = this.v9Games.get(room.code);
    if (v9 !== undefined) {
      if (v9.phase !== 'round_end' || !allConnectedReady(room, v9.roundResultReadyIds)) {
        return false;
      }
      return advanceFromRoundEndV9(v9, this.rng, Date.now()).ok;
    }
    const v7 = this.v7Games.get(room.code);
    if (v7 !== undefined) {
      if (v7.phase !== 'round_end' || !allConnectedReady(room, v7.roundResultReadyIds)) {
        return false;
      }
      return advanceFromRoundEndV7(v7, this.rng, Date.now()).ok;
    }
    const state = this.games.get(room.code);
    if (state === undefined || state.phase !== 'round_end' || !allConnectedReady(room, state.roundResultReadyIds)) {
      return false;
    }
    return advanceFromRoundEnd(state, this.rng).ok;
  }

  /** 結果発表中に「次のゲームへ」を押す。押した結果、全員が揃って次のゲームが始まったらrestarted=true。 */
  readyForNextGame(room: Room, playerId: string): StoreResult<{ restarted: boolean }> {
    const v12 = this.v12Games.get(room.code);
    if (v12 !== undefined) {
      const r = markReadyForNextGameV12(v12, playerId);
      return r.ok ? { ok: true, value: { restarted: this.startNextGameIfAllReady(room) } } : fail(r.code, r.message);
    }
    const v11 = this.v11Games.get(room.code);
    if (v11 !== undefined) {
      const r = markReadyForNextGameV11(v11, playerId);
      return r.ok ? { ok: true, value: { restarted: this.startNextGameIfAllReady(room) } } : fail(r.code, r.message);
    }
    const v10 = this.v10Games.get(room.code);
    if (v10 !== undefined) {
      const r = markReadyForNextGameV10(v10, playerId);
      return r.ok ? { ok: true, value: { restarted: this.startNextGameIfAllReady(room) } } : fail(r.code, r.message);
    }
    const v9 = this.v9Games.get(room.code);
    if (v9 !== undefined) {
      const r = markReadyForNextGameV9(v9, playerId);
      return r.ok ? { ok: true, value: { restarted: this.startNextGameIfAllReady(room) } } : fail(r.code, r.message);
    }
    const v7 = this.v7Games.get(room.code);
    if (v7 !== undefined) {
      const r = markReadyForNextGameV7(v7, playerId);
      return r.ok ? { ok: true, value: { restarted: this.startNextGameIfAllReady(room) } } : fail(r.code, r.message);
    }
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
    const v12 = this.v12Games.get(room.code);
    if (v12 !== undefined) {
      if (v12.phase !== 'game_end' || !allConnectedReady(room, v12.nextGameReadyIds)) {
        return false;
      }
      this.v12Games.set(room.code, createGameStateV12(v12.playerOrder, this.rng));
      return true;
    }
    const v11 = this.v11Games.get(room.code);
    if (v11 !== undefined) {
      if (v11.phase !== 'game_end' || !allConnectedReady(room, v11.nextGameReadyIds)) {
        return false;
      }
      this.v11Games.set(room.code, createGameStateV11(v11.playerOrder, this.rng));
      return true;
    }
    const v10 = this.v10Games.get(room.code);
    if (v10 !== undefined) {
      if (v10.phase !== 'game_end' || !allConnectedReady(room, v10.nextGameReadyIds)) {
        return false;
      }
      this.v10Games.set(room.code, createGameStateV10(v10.playerOrder, this.rng));
      return true;
    }
    const v9 = this.v9Games.get(room.code);
    if (v9 !== undefined) {
      if (v9.phase !== 'game_end' || !allConnectedReady(room, v9.nextGameReadyIds)) {
        return false;
      }
      this.v9Games.set(room.code, createGameStateV9(v9.playerOrder, this.rng, Date.now()));
      return true;
    }
    const v7 = this.v7Games.get(room.code);
    if (v7 !== undefined) {
      if (v7.phase !== 'game_end' || !allConnectedReady(room, v7.nextGameReadyIds)) {
        return false;
      }
      this.v7Games.set(room.code, createGameStateV7(v7.playerOrder, this.rng, Date.now(), v7.playMode));
      return true;
    }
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
