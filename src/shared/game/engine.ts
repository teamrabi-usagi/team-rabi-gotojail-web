/**
 * GameStateを直接書き換える状態遷移関数群。クライアント入力はここで検証する。
 * 典拠: docs/RULE_SPEC.md。
 *
 * Phase 2の範囲: createGameState / setupRound / submitLuckyPlacement。
 * flipCard / stop / tickRoundEnd / resolveRound / startNextRound / finishGame はPhase 3/4で追加する。
 */

import type { Card, CardKind, NeighborDirection, PlayerCount, ReleaseDrawnPayload, Rng, RuleOptions } from '../types.js';
import { CLASSIC_RULES, isPlayerCount, usesChanceCards } from '../types.js';
import { applyReleaseDraw, buildReleaseDeck, createInitialCuffs, isFullyReleased, type PlayerCuffState } from '../rules/cuffs.js';
import { dealMainPool, sortSafeFirst } from '../rules/deck.js';
import { forcedPosition, insertLuckyCard, isAllowedPosition, luckyRecipientSeat } from '../rules/luckyPlacement.js';
import { createInitialTokens } from '../rules/tokens.js';
import { anteTotalFor } from '../rules/ante.js';
import { canFlip, createPlayerRoundProgress, flipNext, remainingSafeCount, stopFlipping, type PlayerRoundProgress } from '../rules/flip.js';
import { resolveRound, type RoundPlayerInput } from '../rules/roundResolution.js';
import { buildGuardEventDeck, drawGuardEventCard } from '../rules/guardEventDeck.js';
import {
  JUDGE_PAUSE_MS,
  RELEASE_FLIP_TIMEOUT_MS,
  RELEASE_REVEAL_PAUSE_MS,
  ROUND_TIMER_SECONDS,
  STARTING_ZONE1,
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
    throw new Error(`requirePlayerCount(): ${n} is not a valid player count (2-5)`);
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

/**
 * 新しいGameStateを作り、1ラウンド目を始める。チャンスカードを使うルールならround_setup(挿入待ち)、
 * 使わないルール(手錠ルールの基本)なら挿入を飛ばして`now`起点でround_activeに入る。
 */
export function createGameState(
  playerIds: readonly string[],
  rng: Rng,
  ruleOptions: RuleOptions = CLASSIC_RULES,
  now: number = Date.now(),
): GameState {
  const n = requirePlayerCount(playerIds.length);
  const isCuffs = ruleOptions.ruleset === 'cuffs';

  const players: Record<string, PlayerGameState> = {};
  playerIds.forEach((id, seat) => {
    players[id] = {
      playerId: id,
      seat,
      tokens: createInitialTokens(STARTING_ZONE1),
      cuffs: isCuffs ? createInitialCuffs(ruleOptions.fiveCuffs) : null,
      mainSeven: [],
      luckyPlacementPosition: null,
      hand: null,
      progress: null,
    };
  });

  const state: GameState = {
    playerOrder: [...playerIds],
    ruleOptions,
    players,
    releaseDeck: isCuffs ? buildReleaseDeck(ruleOptions.fiveCuffs, rng) : null,
    roundNo: 0,
    phase: 'round_setup',
    pot: 0,
    bustOrder: [],
    roundTimerSeconds: ROUND_TIMER_SECONDS,
    roundEndsAt: null,
    roundStartsAt: null,
    guardEventDeck: buildGuardEventDeck(n, rng),
    pendingGuardEvent: null,
    pendingReleaseDraw: null,
    winnerIds: null,
    nextGameReadyIds: [],
  };

  setupRound(state, rng, now);
  return state;
}

/**
 * 座(アンティ)の収集(classicのみ)・配布・手札のソートを行い、round_setupへ入る。
 * チャンスカードを使わないルールでは挿入工程が無いので、7枚をそのまま手札にしてround_activeへ入る。
 * その場合`startDelayMs`(前のラウンドのジャッジ演出の待ち時間)だけ、めくり開始とタイマーを遅らせる。
 */
export function setupRound(state: GameState, rng: Rng, now: number = Date.now(), startDelayMs: number = 0): void {
  const n = requirePlayerCount(state.playerOrder.length);

  state.roundNo += 1;
  state.phase = 'round_setup';
  state.bustOrder = [];
  state.roundEndsAt = null;
  state.roundStartsAt = null;
  state.pendingGuardEvent = null;
  state.pendingReleaseDraw = null;

  // 座(アンティ)の積み増し: プレイヤーの①からは一切引かず、座を直接 人数×2 だけ増やす
  // (持ち越し分に上乗せ)。これにより①は安全フリップ変換・ラウンド勝者ボーナス(自分の意思で
  // 減らす)と、脱落時に座から受け取る分(ペナルティで増える)だけで動くようになり、
  // 「何もしなくても毎ラウンド強制的に①が減る」要素が無くなる。
  // 手錠ルールには座(アンティ)が存在しない。
  if (state.ruleOptions.ruleset === 'classic') {
    state.pot += anteTotalFor(n);
  }

  // 配布: メインプールをシャッフルして配り、各自の7枚を安全側ソートする。
  const { hands } = dealMainPool(n, rng);
  const skipChance = !usesChanceCards(state.ruleOptions);
  state.playerOrder.forEach((playerId, seat) => {
    const player = state.players[playerId] as PlayerGameState;
    const dealt = hands[seat] as readonly Card[];
    player.mainSeven = sortSafeFirst(dealt);
    player.luckyPlacementPosition = null;
    player.hand = skipChance ? player.mainSeven : null;
    player.progress = skipChance ? createPlayerRoundProgress(player.mainSeven) : null;
  });

  if (skipChance) {
    const startsAt = now + startDelayMs;
    state.phase = 'round_active';
    state.roundStartsAt = startDelayMs > 0 ? startsAt : null;
    state.roundEndsAt = startsAt + state.roundTimerSeconds * 1000;
  }
}

/** ジャッジ演出の待ち時間中(まだめくれない)ならその失敗を返す。 */
function roundNotStarted(state: GameState, now: number): Failure | null {
  if (state.roundStartsAt !== null && now < state.roundStartsAt) {
    return fail('ROUND_NOT_STARTED', 'まだラウンドが始まっていません');
  }
  return null;
}

/**
 * 座席iの持ち主(ownerPlayerId)が、自分のラッキーカードを座席(i+1)%nの手札に挿入する位置を決める。
 * 全員が配置を終えると自動的にround_activeへ遷移し、`now`を起点にタイマーを開始する。
 */
export function submitLuckyPlacement(state: GameState, ownerPlayerId: string, position: number, now: number): EngineResult {
  if (state.phase !== 'round_setup') {
    return fail('INVALID_PHASE', 'ラッキーカードを配置できるフェーズではありません');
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

/** まだラッキーカードの配置(=自分が担当する相手の挿入)を終えていないownerのplayerId一覧。 */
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
 * ラウンド終了条件(timedOut、または全員done)を満たしていれば、①②精算・座精算・
 * 終局判定(①=0到達なら即座に、そうでなければ4ラウンド到達時のみ)・次ラウンドの
 * セットアップまでを1回でまとめて行う。満たしていなければnull。
 */
export function finishRoundIfReady(state: GameState, rng: Rng, now: number, timedOut: boolean): RoundResolvedSummary | null {
  if (state.phase !== 'round_active') {
    return null;
  }
  // 看守イベントの回答待ちの間はラウンドを終了させない(対象者の回答でタイマーが再開してから判定する)。
  if (state.pendingGuardEvent !== null || state.pendingReleaseDraw !== null) {
    return null;
  }
  if (!timedOut && !allPlayersDone(state)) {
    return null;
  }

  if (state.ruleOptions.ruleset === 'cuffs') {
    return finishCuffsRound(state, rng, now, timedOut, false);
  }

  const potBeforeSettlement = state.pot;
  const bustOrder = [...state.bustOrder];

  const inputs: RoundPlayerInput[] = state.playerOrder.map((id) => {
    const p = state.players[id] as PlayerGameState;
    return { playerId: id, tokens: p.tokens, progress: p.progress as PlayerRoundProgress };
  });

  const result = resolveRound(inputs, potBeforeSettlement, bustOrder);

  const summaryPlayers = result.players.map((pr) => {
    const player = state.players[pr.playerId] as PlayerGameState;
    player.tokens = pr.tokens;
    return {
      playerId: pr.playerId,
      zone1: pr.tokens.zone1,
      zone2: pr.tokens.zone2,
      safeFlipConversion: pr.safeFlipConversion,
      roundWinnerBonusApplied: pr.roundWinnerBonusApplied,
      antePayout: pr.antePayout,
      ...captureFinalHand(player),
    };
  });

  state.pot = result.potRemaining;

  const timerCarrySeconds = carryTimer(state, now, timedOut);

  const summary: RoundResolvedSummary = {
    roundNo: state.roundNo,
    players: summaryPlayers,
    roundWinnerIds: result.roundWinnerIds,
    cuffResult: null,
    potBeforeSettlement,
    bustOrder,
    potCarryOver: result.potRemaining,
    timerCarrySeconds,
    timedOut,
  };

  state.phase = 'round_end';

  // ①(残り刑期)が0に到達したプレイヤーがいれば、4ラウンドを待たずその時点で即座に勝利とする
  // (同時に複数人が0に到達した場合は同率優勝)。以前は4ラウンド固定で「最後に①が最少の人が勝ち」
  // だったが、①は0未満にならない(0floor)ため、妥当なプレイだとほぼ全員が0に張り付いて
  // 同率優勝だらけになる問題があった。0到達即終了にすることで、「0に張り付いて消化試合をする」
  // 状況自体が発生しなくなる。
  const zeroedPlayerIds = state.playerOrder.filter((id) => (state.players[id] as PlayerGameState).tokens.zone1 === 0);

  if (zeroedPlayerIds.length > 0) {
    state.winnerIds = zeroedPlayerIds;
    state.phase = 'game_end';
  } else if (state.roundNo >= TOTAL_ROUNDS) {
    finishGame(state);
  } else {
    setupRound(state, rng, now, JUDGE_PAUSE_MS);
  }

  return summary;
}

/**
 * setupRound/finishGameがこの後player.hand/progressを次ラウンド用に上書きするため、
 * 一斉公開演出に使う「このラウンドの最終的な手札」はここで(上書き前に)捕捉しておく。
 */
function captureFinalHand(player: PlayerGameState): { finalHand: readonly Card[]; flippedCountAtEnd: number; busted: boolean } {
  return {
    finalHand: player.hand ?? [],
    flippedCountAtEnd: player.progress?.flippedCount ?? 0,
    busted: player.progress?.busted ?? false,
  };
}

/** 砂時計の持ち越し: 時間切れなら次ラウンドは満タン、そうでなければ残り時間をそのまま次ラウンドへ。 */
function carryTimer(state: GameState, now: number, timedOut: boolean): number {
  const remainingMs = state.roundEndsAt !== null ? Math.max(0, state.roundEndsAt - now) : 0;
  const timerCarrySeconds = timedOut ? ROUND_TIMER_SECONDS : Math.ceil(remainingMs / 1000);
  state.roundTimerSeconds = timerCarrySeconds;
  state.roundEndsAt = null;
  return timerCarrySeconds;
}

/** 生存者のうち`score`が最大(同数なら全員)のplayerId。生存者がいなければ空。 */
function topSurvivors(survivors: readonly PlayerGameState[], score: (p: PlayerRoundProgress) => number): string[] {
  if (survivors.length === 0) {
    return [];
  }
  const scores = survivors.map((p) => score(p.progress as PlayerRoundProgress));
  const best = Math.max(...scores);
  return survivors.filter((_, i) => scores[i] === best).map((p) => p.playerId);
}

/**
 * 手錠ルールのラウンド終了処理(docs/RULE_SPEC.md §14)。
 * 生存者の中で①「残り最少」・②「捨て最多」に該当した人を決め、その人たちが手錠解除カードを1枚ずつ
 * (両方に該当しても1枚)めくるのを待つ状態(pendingReleaseDraw)にする。実際のドローはflipReleaseCardで行う。
 * 該当者がいなければそのまま次のラウンドへ。
 * `endedByChance`はチャンス効果で最後の手錠が外れた直後に呼ぶ場合で、①②の判定は行わずにゲームを終える。
 */
function finishCuffsRound(state: GameState, rng: Rng, now: number, timedOut: boolean, endedByChance: boolean): RoundResolvedSummary {
  const players = state.playerOrder.map((id) => state.players[id] as PlayerGameState);
  const survivors = players.filter((p) => p.progress !== null && !p.progress.busted);

  const leastRemainingIds = endedByChance ? [] : topSurvivors(survivors, (pr) => -remainingSafeCount(pr));
  // 生存者がめくった札は全て安全札なので、めくった枚数=このラウンドで捨てた安全札の枚数。
  const mostDiscardedIds = endedByChance ? [] : topSurvivors(survivors, (pr) => pr.flippedCount);
  const qualifierSet = new Set([...leastRemainingIds, ...mostDiscardedIds]);
  const qualifierIds = state.playerOrder.filter((id) => qualifierSet.has(id));

  const summary: RoundResolvedSummary = {
    roundNo: state.roundNo,
    players: players.map((p) => ({
      playerId: p.playerId,
      zone1: p.tokens.zone1,
      zone2: p.tokens.zone2,
      safeFlipConversion: 0,
      roundWinnerBonusApplied: false,
      antePayout: 0,
      ...captureFinalHand(p),
    })),
    roundWinnerIds: qualifierIds,
    cuffResult: { leastRemainingIds, mostDiscardedIds, endedByChance },
    potBeforeSettlement: 0,
    bustOrder: [...state.bustOrder],
    potCarryOver: 0,
    timerCarrySeconds: carryTimer(state, now, timedOut),
    timedOut,
  };

  state.phase = 'round_end';

  if (endedByChance) {
    endCuffsGameIfReleased(state);
  } else if (qualifierIds.length > 0) {
    // ジャッジ演出の後にめくることになるので、その分も締め切りに足す。
    state.pendingReleaseDraw = {
      source: 'roundEnd',
      remainingPlayerIds: qualifierIds,
      deadline: now + JUDGE_PAUSE_MS + RELEASE_FLIP_TIMEOUT_MS,
      pausedRemainingMs: 0,
      guardAfter: false,
    };
  } else {
    setupRound(state, rng, now, JUDGE_PAUSE_MS);
  }

  return summary;
}

/** 手錠が全部外れた人がいればgame_endにしてtrue(同じタイミングで外れた人は同率優勝)。 */
function endCuffsGameIfReleased(state: GameState): boolean {
  const releasedIds = state.playerOrder.filter((id) => isFullyReleased((state.players[id] as PlayerGameState).cuffs as PlayerCuffState));
  if (releasedIds.length === 0) {
    return false;
  }
  state.winnerIds = releasedIds;
  state.phase = 'game_end';
  state.pendingReleaseDraw = null;
  return true;
}

export type FlipReleaseCardResult =
  | {
      readonly ok: true;
      readonly drawn: ReleaseDrawnPayload;
      /** チャンスの次の札が看守付きだった場合、手錠解除カードをめくった後に発生する。 */
      readonly guardEvent: TriggeredGuardEvent | null;
      /** チャンス効果で最後の手錠が外れた、またはめくったことでラウンドの終了条件が揃った場合。 */
      readonly roundSummary: RoundResolvedSummary | null;
    }
  | Failure;

/**
 * 自分の番の手錠解除カードをめくる(docs/RULE_SPEC.md §14)。
 * ラウンド終了時のドローなら、既に外れた部位の札はダブり札として手元に残す(2枚で好きな1箇所)。
 * チャンス効果のドローなら捨て札にし、止めていたタイマーを再開する。
 */
export function flipReleaseCard(state: GameState, playerId: string, rng: Rng, now: number, auto: boolean = false): FlipReleaseCardResult {
  const pending = state.pendingReleaseDraw;
  if (pending === null) {
    return fail('NO_PENDING_RELEASE', 'めくる手錠解除カードがありません');
  }
  if (!pending.remainingPlayerIds.includes(playerId)) {
    return fail('NOT_YOUR_RELEASE', 'あなたがめくる番ではありません');
  }

  const player = state.players[playerId] as PlayerGameState;
  const keepDuplicate = pending.source === 'roundEnd';
  const r = applyReleaseDraw(player.cuffs as PlayerCuffState, state.releaseDeck ?? { drawPile: [], discardPile: [] }, keepDuplicate, rng);
  player.cuffs = r.cuffs;
  state.releaseDeck = r.deck;
  const drawn: ReleaseDrawnPayload = {
    playerId,
    source: pending.source,
    drawn: r.drawn,
    outcome: r.outcome,
    exchangedFor: r.exchangedFor,
    released: r.released,
    auto,
  };

  if (pending.source === 'chance') {
    state.pendingReleaseDraw = null;
    // 最後の手錠が外れたら、ラウンドの途中でもその時点で勝利してゲーム終了。
    if (isFullyReleased(r.cuffs)) {
      const roundSummary = finishCuffsRound(state, rng, now, false, true);
      return { ok: true, drawn, guardEvent: null, roundSummary };
    }
    state.roundEndsAt = now + pending.pausedRemainingMs;
    const guardEvent = pending.guardAfter ? triggerGuardEvent(state, playerId, rng, now) : null;
    return { ok: true, drawn, guardEvent, roundSummary: finishRoundIfReady(state, rng, now, false) };
  }

  const remainingPlayerIds = pending.remainingPlayerIds.filter((id) => id !== playerId);
  if (remainingPlayerIds.length > 0) {
    state.pendingReleaseDraw = { ...pending, remainingPlayerIds };
    return { ok: true, drawn, guardEvent: null, roundSummary: null };
  }

  state.pendingReleaseDraw = null;
  if (!endCuffsGameIfReleased(state)) {
    setupRound(state, rng, now, RELEASE_REVEAL_PAUSE_MS);
  }
  return { ok: true, drawn, guardEvent: null, roundSummary: null };
}

/** 締め切りを過ぎた手錠解除カードを、残っている人の分だけサーバーが代わりにめくる(切断対策)。 */
export function autoFlipExpiredReleaseCards(state: GameState, rng: Rng, now: number): FlipReleaseCardResult[] {
  const results: FlipReleaseCardResult[] = [];
  while (state.pendingReleaseDraw !== null && now >= state.pendingReleaseDraw.deadline) {
    const next = state.pendingReleaseDraw.remainingPlayerIds[0] as string;
    results.push(flipReleaseCard(state, next, rng, now, true));
  }
  return results;
}

/** 4ラウンドを終えても誰も①=0に到達しなかった場合のフォールバック: ①が最も少ないプレイヤー(同率優勝あり)を勝者にする。 */
export function finishGame(state: GameState): void {
  const zone1Values = state.playerOrder.map((id) => (state.players[id] as PlayerGameState).tokens.zone1);
  const minZone1 = Math.min(...zone1Values);
  state.winnerIds = state.playerOrder.filter((id) => (state.players[id] as PlayerGameState).tokens.zone1 === minZone1);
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
  if (state.pendingReleaseDraw !== null) {
    return fail('RELEASE_PENDING', '手錠解除カードがめくられるのを待っています');
  }
  const notStartedFlip = roundNotStarted(state, now);
  if (notStartedFlip !== null) {
    return notStartedFlip;
  }

  const player = getPlayer(state, playerId);
  if (player === undefined || player.hand === null || player.progress === null) {
    return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  }
  if (!canFlip(player.progress)) {
    return fail('CANNOT_FLIP', 'めくれません(脱落済み・停止済み、または手札を使い切っています)');
  }

  const chanceWasPending = player.progress.luckyBonusPending;
  const flipResult = flipNext(player.progress);
  player.progress = flipResult.progress;

  if (flipResult.outcome === 'bomb') {
    state.bustOrder.push(playerId);
  }

  // 手錠ルールのチャンス効果: チャンスの次の札がセーフなら、手錠解除カードを1枚めくる。
  // 本人がクリックしてめくるまで、全員のめくり/やめるとタイマーを止める(看守イベントと同じ扱い)。
  // この札が看守付きなら、看守イベントは手錠解除カードをめくった後に起こす。
  if (state.ruleOptions.ruleset === 'cuffs' && chanceWasPending && flipResult.outcome === 'safe' && player.cuffs !== null) {
    state.pendingReleaseDraw = {
      source: 'chance',
      remainingPlayerIds: [playerId],
      deadline: now + RELEASE_FLIP_TIMEOUT_MS,
      pausedRemainingMs: state.roundEndsAt !== null ? Math.max(0, state.roundEndsAt - now) : 0,
      guardAfter: flipResult.flippedCard.kind === 'guard',
    };
    state.roundEndsAt = null;
    return { ok: true, outcome: flipResult.outcome, flippedKind: flipResult.flippedCard.kind, guardEvent: null, roundSummary: null };
  }

  let guardEvent: TriggeredGuardEvent | null = null;
  if (flipResult.outcome === 'safe' && flipResult.flippedCard.kind === 'guard') {
    guardEvent = triggerGuardEvent(state, playerId, rng, now);
  }

  const roundSummary = finishRoundIfReady(state, rng, now, false);

  return { ok: true, outcome: flipResult.outcome, flippedKind: flipResult.flippedCard.kind, guardEvent, roundSummary };
}

export type StopResult =
  | { readonly ok: true; readonly roundSummary: RoundResolvedSummary | null }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 自分の意思で、このラウンドはこれ以上めくらないと宣言する。 */
export function stop(state: GameState, playerId: string, rng: Rng, now: number): StopResult {
  if (state.phase !== 'round_active') {
    return fail('INVALID_PHASE', 'やめを宣言できるフェーズではありません');
  }
  if (state.pendingGuardEvent !== null) {
    return fail('GUARD_EVENT_PENDING', '看守イベントの回答待ちです');
  }
  if (state.pendingReleaseDraw !== null) {
    return fail('RELEASE_PENDING', '手錠解除カードがめくられるのを待っています');
  }
  const notStartedStop = roundNotStarted(state, now);
  if (notStartedStop !== null) {
    return notStartedStop;
  }

  const player = getPlayer(state, playerId);
  if (player === undefined || player.progress === null) {
    return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  }
  if (!canFlip(player.progress)) {
    return fail('CANNOT_STOP', 'すでに脱落・停止済み、または手札を使い切っています');
  }

  player.progress = stopFlipping(player.progress);
  const roundSummary = finishRoundIfReady(state, rng, now, false);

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
export function respondToGuardEvent(state: GameState, playerId: string, count: number, rng: Rng, now: number): RespondToGuardEventResult {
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

  const roundSummary = finishRoundIfReady(state, rng, now, false);

  return {
    ok: true,
    resolved: { targetPlayerId: pending.targetPlayerId, neighborPlayerId: pending.neighborPlayerId, direction: pending.direction, count },
    roundSummary,
  };
}
