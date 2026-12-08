/**
 * GameStateを直接書き換える状態遷移関数群。クライアント入力はここで検証する。
 * 典拠: docs/RULE_SPEC.md(ver6)。
 */

import type { Card, CardKind, ChanceRole, NeighborDirection, PlayerCount, Rng } from '../types.js';
import { isPlayerCount } from '../types.js';
import { dealMainPool, sortSafeFirst } from '../rules/deck.js';
import { forcedPosition, insertLuckyCard, isAllowedPosition, luckyRecipientSeat } from '../rules/luckyPlacement.js';
import { canFlip, createPlayerRoundProgress, flipNext, stopFlipping, type PlayerRoundProgress } from '../rules/flip.js';
import { decideWinners, resolveRound, roundMultiplier } from '../rules/roundResolution.js';
import { buildGuardEventDeck, drawGuardEventCard } from '../rules/guardEventDeck.js';
import {
  ROUND_TIMER_SECONDS,
  RULES_VERSION,
  STARTING_SENTENCE,
  TOTAL_ROUNDS,
  type GameState,
  type PendingGuardEvent,
  type PlayerGameState,
  type RoundResolvedSummary,
} from './state.js';

interface Failure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

export type EngineResult = { readonly ok: true } | Failure;

function fail(code: string, message: string): Failure {
  return { ok: false, code, message };
}

function requirePlayerCount(n: number): PlayerCount {
  if (!isPlayerCount(n)) {
    throw new Error(`requirePlayerCount(): ${n} is not a valid player count (2-6)`);
  }
  return n;
}

function getPlayer(state: GameState, playerId: string): PlayerGameState | undefined {
  return state.players[playerId];
}

/** 座席seatから見た`direction`隣の座席。本プロジェクトの既存の慣習(luckyRecipientSeat)に合わせ、
 * seat+1を「左隣」、seat-1を「右隣」とする。 */
function neighborSeat(seat: number, n: number, direction: NeighborDirection): number {
  return direction === 'left' ? (seat + 1) % n : (seat - 1 + n) % n;
}

/** 新しいGameStateを作り、1ラウンド目のround_setup(チャンス挿入待ち)に入る。 */
export function createGameState(playerIds: readonly string[], rng: Rng): GameState {
  const n = requirePlayerCount(playerIds.length);

  const players: Record<string, PlayerGameState> = {};
  playerIds.forEach((id, seat) => {
    players[id] = {
      playerId: id,
      seat,
      sentence: STARTING_SENTENCE,
      receivedByRound: [],
      mainSeven: [],
      luckyPlacementPosition: null,
      hand: null,
      progress: null,
      chanceReturnedThisRound: 0,
    };
  });

  const state: GameState = {
    rulesVersion: RULES_VERSION,
    playerOrder: [...playerIds],
    players,
    roundNo: 0,
    phase: 'round_setup',
    bustOrder: [],
    roundTimerSeconds: ROUND_TIMER_SECONDS,
    roundEndsAt: null,
    guardEventDeck: buildGuardEventDeck(n, rng),
    pendingGuardEvent: null,
    winnerIds: null,
    nextGameReadyIds: [],
    lastRoundSummary: null,
    roundResultReadyIds: [],
  };

  setupRound(state, rng);
  return state;
}

/** 配布・手札のソートを行い、round_setup(チャンス挿入待ち)へ入る。 */
export function setupRound(state: GameState, rng: Rng): void {
  const n = requirePlayerCount(state.playerOrder.length);

  state.roundNo += 1;
  state.phase = 'round_setup';
  state.bustOrder = [];
  state.roundEndsAt = null;
  state.pendingGuardEvent = null;
  state.lastRoundSummary = null;
  state.roundResultReadyIds = [];

  // 配布: メインプールをシャッフルして配り、各自の7枚を安全側ソートする。
  const { hands } = dealMainPool(n, rng);
  state.playerOrder.forEach((playerId, seat) => {
    const player = state.players[playerId] as PlayerGameState;
    player.mainSeven = sortSafeFirst(hands[seat] as readonly Card[]);
    player.luckyPlacementPosition = null;
    player.hand = null;
    player.progress = null;
    player.chanceReturnedThisRound = 0;
  });
}

/**
 * 座席iの持ち主(ownerPlayerId)が、自分のチャンスカードを座席(i+1)%nの手札に挿入する位置を決める。
 * 全員が配置を終えると自動的にround_activeへ遷移し、`now`を起点にタイマーを開始する。
 */
export function submitLuckyPlacement(state: GameState, ownerPlayerId: string, position: number, now: number): EngineResult {
  if (state.phase !== 'round_setup') {
    return fail('INVALID_PHASE', 'チャンスカードを配置できるフェーズではありません');
  }

  const owner = getPlayer(state, ownerPlayerId);
  if (owner === undefined) {
    return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  }

  const n = requirePlayerCount(state.playerOrder.length);
  const recipientSeat = luckyRecipientSeat(owner.seat, n);
  const recipientPlayerId = state.playerOrder[recipientSeat] as string;
  const recipient = state.players[recipientPlayerId] as PlayerGameState;

  if (recipient.hand !== null) {
    return fail('ALREADY_PLACED', 'すでに配置済みです');
  }

  if (!isAllowedPosition(recipient.mainSeven, position)) {
    const forced = forcedPosition(recipient.mainSeven);
    return forced !== null
      ? fail('FORCED_POSITION_REQUIRED', '手札が全て爆弾のため、先頭に配置する必要があります')
      : fail('INVALID_POSITION', '不正な配置位置です');
  }

  recipient.luckyPlacementPosition = position;
  recipient.hand = insertLuckyCard(recipient.mainSeven, position);
  recipient.progress = createPlayerRoundProgress(recipient.hand);

  if (state.playerOrder.every((id) => (state.players[id] as PlayerGameState).hand !== null)) {
    state.phase = 'round_active';
    state.roundEndsAt = now + state.roundTimerSeconds * 1000;
  }

  return { ok: true };
}

/** まだチャンスカードの配置(=自分が担当する相手の挿入)を終えていないownerのplayerId一覧。 */
export function pendingLuckyPlacementOwners(state: GameState): readonly string[] {
  if (state.phase !== 'round_setup') {
    return [];
  }
  const n = requirePlayerCount(state.playerOrder.length);
  return state.playerOrder.filter((ownerId) => {
    const owner = state.players[ownerId] as PlayerGameState;
    const recipientSeat = luckyRecipientSeat(owner.seat, n);
    const recipientId = state.playerOrder[recipientSeat] as string;
    return (state.players[recipientId] as PlayerGameState).hand === null;
  });
}

/** そのプレイヤーが、このラウンドでもう何もすることがない状態(脱落/停止/手札を使い切った)か。 */
function isPlayerDoneThisRound(player: PlayerGameState): boolean {
  const progress = player.progress;
  if (progress === null) {
    return false;
  }
  return progress.busted || progress.stopped || progress.flippedCount >= progress.hand.length;
}

function allPlayersDone(state: GameState): boolean {
  return state.playerOrder.every((id) => isPlayerDoneThisRound(state.players[id] as PlayerGameState));
}

/**
 * ラウンド終了条件(timedOut、または全員done)を満たしていれば、順位付けと刑期の受け取りを行い、
 * round_end(結果の確認待ち)に入る。満たしていなければnull。
 * 次のラウンド(最終ラウンドの後は結果発表)へは、全員が結果を読んでから advanceFromRoundEnd() で進む。
 */
export function finishRoundIfReady(state: GameState, now: number, timedOut: boolean): RoundResolvedSummary | null {
  if (state.phase !== 'round_active') {
    return null;
  }
  // 看守イベントの回答待ちの間はラウンドを終了させない(対象者の回答でタイマーが再開してから判定する)。
  if (state.pendingGuardEvent !== null) {
    return null;
  }
  if (!timedOut && !allPlayersDone(state)) {
    return null;
  }

  const results = resolveRound(
    state.playerOrder.map((id) => ({ playerId: id, progress: (state.players[id] as PlayerGameState).progress as PlayerRoundProgress })),
    state.roundNo,
  );

  const summaryPlayers = results.map((r) => {
    const player = state.players[r.playerId] as PlayerGameState;
    player.sentence += r.received;
    // ボムの中に入れられたチャンスを抱えたまま生き残ったら、受け取った後にさらに1枚返す(0枚未満にはしない)。
    const bombChanceReturned = Math.min(r.bombChanceReturn, player.sentence);
    player.sentence -= bombChanceReturned;
    player.receivedByRound.push(r.received);
    return {
      playerId: r.playerId,
      rank: r.rank,
      remainingSafe: r.remainingSafe,
      received: r.received,
      chanceReturned: player.chanceReturnedThisRound,
      bombChanceReturned,
      sentence: player.sentence,
      finalHand: player.hand ?? [],
      flippedCountAtEnd: player.progress?.flippedCount ?? 0,
      busted: r.busted,
    };
  });

  const summary: RoundResolvedSummary = {
    roundNo: state.roundNo,
    multiplier: roundMultiplier(state.roundNo),
    players: summaryPlayers,
    bustOrder: [...state.bustOrder],
    timerCarrySeconds: carryTimer(state, now, timedOut),
    timedOut,
  };

  state.phase = 'round_end';
  state.lastRoundSummary = summary;
  state.roundResultReadyIds = [];

  return summary;
}

/** round_end(ラウンド結果の表示中)に「読んだ」を押したことを記録する。二度押しは無視する。 */
export function markRoundResultRead(state: GameState, playerId: string): EngineResult {
  if (state.phase !== 'round_end') {
    return fail('INVALID_PHASE', 'ラウンドの結果を表示中ではありません');
  }
  if (getPlayer(state, playerId) === undefined) {
    return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  }
  if (!state.roundResultReadyIds.includes(playerId)) {
    state.roundResultReadyIds.push(playerId);
  }
  return { ok: true };
}

/**
 * round_endから先へ進める: 最終ラウンドの後なら終局判定して結果発表(game_end)へ、それ以外は次ラウンドの配布へ。
 * 「全員が読んだか」の判定は接続状態を知っている呼び出し側(GameManager)で行う。
 */
export function advanceFromRoundEnd(state: GameState, rng: Rng): EngineResult {
  if (state.phase !== 'round_end') {
    return fail('INVALID_PHASE', 'ラウンドの結果を表示中ではありません');
  }
  if (state.roundNo >= TOTAL_ROUNDS) {
    state.lastRoundSummary = null;
    state.roundResultReadyIds = [];
    finishGame(state);
  } else {
    setupRound(state, rng);
  }
  return { ok: true };
}

/** 砂時計の持ち越し: 時間切れなら次ラウンドは満タン、そうでなければ残り時間をそのまま次ラウンドへ。
 * 結果の確認待ち(round_end)の間はroundEndsAtをnullのままにするので、砂時計は進まない。 */
function carryTimer(state: GameState, now: number, timedOut: boolean): number {
  const remainingMs = state.roundEndsAt !== null ? Math.max(0, state.roundEndsAt - now) : 0;
  const timerCarrySeconds = timedOut ? ROUND_TIMER_SECONDS : Math.ceil(remainingMs / 1000);
  state.roundTimerSeconds = timerCarrySeconds;
  state.roundEndsAt = null;
  return timerCarrySeconds;
}

/** 4ラウンド終了時: 刑期最少の人が勝ち。同数なら最終ラウンドで受け取った枚数が少ない人。それでも同じなら同時優勝。 */
export function finishGame(state: GameState): void {
  state.winnerIds = decideWinners(
    state.playerOrder.map((id) => {
      const p = state.players[id] as PlayerGameState;
      return { playerId: id, sentence: p.sentence, finalRoundReceived: p.receivedByRound[p.receivedByRound.length - 1] ?? 0 };
    }),
  );
  state.phase = 'game_end';
}

/** 結果発表(game_end)中に「次のゲームへ」を押したことを記録する。二度押しは無視する。 */
export function markReadyForNextGame(state: GameState, playerId: string): EngineResult {
  if (state.phase !== 'game_end') {
    return fail('INVALID_PHASE', 'まだゲームが終わっていません');
  }
  if (getPlayer(state, playerId) === undefined) {
    return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  }
  if (!state.nextGameReadyIds.includes(playerId)) {
    state.nextGameReadyIds.push(playerId);
  }
  return { ok: true };
}

export interface TriggeredGuardEvent {
  readonly drawerPlayerId: string;
  readonly targetPlayerId: string;
  readonly targetPrisonerNumber: number;
  readonly neighborPlayerId: string;
  readonly direction: NeighborDirection;
}

export type FlipCardResult =
  | {
      readonly ok: true;
      readonly outcome: 'safe' | 'bomb';
      readonly flippedKind: CardKind;
      /** めくった札がチャンスカードならその扱い。 */
      readonly chanceRole: ChanceRole | null;
      /** チャンス効果で刑期トークンを返した枚数(0か1。手元が0枚なら0)。 */
      readonly chanceReturned: number;
      readonly guardEvent: TriggeredGuardEvent | null;
      readonly roundSummary: RoundResolvedSummary | null;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 看守マーク付きカードがめくられた瞬間の処理: イベントを1枚引き、進行を一時停止する。 */
function triggerGuardEvent(state: GameState, drawerPlayerId: string, rng: Rng, now: number): TriggeredGuardEvent {
  const n = requirePlayerCount(state.playerOrder.length);
  const { card, deck } = drawGuardEventCard(state.guardEventDeck, rng);
  state.guardEventDeck = deck;

  const targetSeat = card.prisonerNumber - 1;
  const targetPlayerId = state.playerOrder[targetSeat] as string;
  const neighborPlayerId = state.playerOrder[neighborSeat(targetSeat, n, card.direction)] as string;

  const pausedRemainingMs = state.roundEndsAt !== null ? Math.max(0, state.roundEndsAt - now) : 0;
  state.roundEndsAt = null;

  const pending: PendingGuardEvent = {
    drawerPlayerId,
    targetPlayerId,
    targetPrisonerNumber: card.prisonerNumber,
    neighborPlayerId,
    direction: card.direction,
    pausedRemainingMs,
  };
  state.pendingGuardEvent = pending;

  return pending;
}

/** 自分の手札の次の1枚をめくる。手番の順序はない(各自好きなタイミングで呼べる)。 */
export function flipCard(state: GameState, playerId: string, rng: Rng, now: number): FlipCardResult {
  if (state.phase !== 'round_active') {
    return fail('INVALID_PHASE', 'めくれるフェーズではありません');
  }
  if (state.pendingGuardEvent !== null) {
    return fail('GUARD_EVENT_PENDING', '看守イベントの回答待ちです');
  }

  const player = getPlayer(state, playerId);
  if (player === undefined || player.hand === null || player.progress === null) {
    return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  }
  if (!canFlip(player.progress)) {
    return fail('CANNOT_FLIP', 'めくれません(脱落済み・停止済み、または手札を使い切っています)');
  }

  const flipResult = flipNext(player.progress);
  player.progress = flipResult.progress;

  if (flipResult.outcome === 'bomb') {
    state.bustOrder.push(playerId);
  }

  // チャンス効果: チャンスの次にめくった札がセーフなら、刑期トークンを1枚返す(0枚未満にはしない)。
  let chanceReturned = 0;
  if (flipResult.chanceRewarded && player.sentence > 0) {
    player.sentence -= 1;
    player.chanceReturnedThisRound += 1;
    chanceReturned = 1;
  }

  let guardEvent: TriggeredGuardEvent | null = null;
  if (flipResult.outcome === 'safe' && flipResult.flippedCard.kind === 'guard') {
    guardEvent = triggerGuardEvent(state, playerId, rng, now);
  }

  const roundSummary = finishRoundIfReady(state, now, false);

  return {
    ok: true,
    outcome: flipResult.outcome,
    flippedKind: flipResult.flippedCard.kind,
    chanceRole: flipResult.flippedCard.chanceRole ?? null,
    chanceReturned,
    guardEvent,
    roundSummary,
  };
}

export type StopResult =
  | { readonly ok: true; readonly roundSummary: RoundResolvedSummary | null }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 自分の意思で、このラウンドはこれ以上めくらないと宣言する。 */
export function stop(state: GameState, playerId: string, now: number): StopResult {
  if (state.phase !== 'round_active') {
    return fail('INVALID_PHASE', 'やめを宣言できるフェーズではありません');
  }
  if (state.pendingGuardEvent !== null) {
    return fail('GUARD_EVENT_PENDING', '看守イベントの回答待ちです');
  }

  const player = getPlayer(state, playerId);
  if (player === undefined || player.progress === null) {
    return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  }
  if (!canFlip(player.progress)) {
    return fail('CANNOT_STOP', 'すでに脱落・停止済み、または手札を使い切っています');
  }

  player.progress = stopFlipping(player.progress);
  const roundSummary = finishRoundIfReady(state, now, false);

  return { ok: true, roundSummary };
}

export interface ResolvedGuardEvent {
  readonly targetPlayerId: string;
  readonly neighborPlayerId: string;
  readonly direction: NeighborDirection;
  readonly count: number;
}

export type RespondToGuardEventResult =
  | { readonly ok: true; readonly resolved: ResolvedGuardEvent; readonly roundSummary: RoundResolvedSummary | null }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 看守イベントの対象者が、指定された隣人について「あと何枚捨てられるか」を回答する。回答した瞬間にタイマーが再開する。 */
export function respondToGuardEvent(state: GameState, playerId: string, count: number, now: number): RespondToGuardEventResult {
  if (state.phase !== 'round_active') {
    return fail('INVALID_PHASE', '看守イベントに回答できるフェーズではありません');
  }
  const pending = state.pendingGuardEvent;
  if (pending === null) {
    return fail('NO_PENDING_EVENT', '回答すべき看守イベントがありません');
  }
  if (pending.targetPlayerId !== playerId) {
    return fail('NOT_YOUR_EVENT', 'このイベントの回答者はあなたではありません');
  }
  if (!Number.isInteger(count) || count < 0 || count > 8) {
    return fail('INVALID_COUNT', '不正な回答です');
  }

  state.pendingGuardEvent = null;
  state.roundEndsAt = now + pending.pausedRemainingMs;

  const roundSummary = finishRoundIfReady(state, now, false);

  return {
    ok: true,
    resolved: { targetPlayerId: pending.targetPlayerId, neighborPlayerId: pending.neighborPlayerId, direction: pending.direction, count },
    roundSummary,
  };
}
