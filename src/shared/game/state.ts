/**
 * GameState全体の型とゲーム定数。
 * 典拠: docs/RULE_SPEC.md。
 */

import type { Card, NeighborDirection, RuleOptions } from '../types.js';
import type { PlayerTokens } from '../rules/tokens.js';
import type { PlayerRoundProgress } from '../rules/flip.js';
import type { GuardEventDeckState } from '../rules/guardEventDeck.js';
import type { PlayerCuffState, ReleaseDeckState } from '../rules/cuffs.js';

export const TOTAL_ROUNDS = 4;
export const STARTING_ZONE1 = 25;
export const ROUND_TIMER_SECONDS = 300;

/**
 * チャンスカードを使わないルールで、前のラウンドの精算からそのまま次のラウンドに入るときの待ち時間。
 * クライアントのジャッジ演出(roundJudge.tsのOVERLAY_LIFETIME_MS=4.6秒)が終わるまでめくれず、タイマーも進まない。
 * チャンスカードを使うルールでは挿入フェーズが間に入り、全員の挿入後にタイマーが始まるので不要。
 */
export const JUDGE_PAUSE_MS = 5000;

/** 手錠解除カードを本人がめくらないまま(切断など)この時間が過ぎたら、サーバーが代わりにめくる。 */
export const RELEASE_FLIP_TIMEOUT_MS = 30_000;

/** ラウンド終了時の最後の手錠解除カードがめくられてから、次のラウンドでめくれるようになるまでの待ち時間(めくった結果の演出用)。 */
export const RELEASE_REVEAL_PAUSE_MS = 3000;

export type RoundPhase = 'round_setup' | 'round_active' | 'round_end' | 'game_end';

export interface PlayerGameState {
  readonly playerId: string;
  /** 座席(0..n-1)。ゲーム全体で固定。 */
  readonly seat: number;
  /** classicのみ意味を持つ。cuffsでは初期値のまま使わない。 */
  tokens: PlayerTokens;
  /** cuffsのみ。classicではnull。 */
  cuffs: PlayerCuffState | null;
  /** このプレイヤー自身に配られ、安全側ソート済みの7枚(ラッキー挿入前)。 */
  mainSeven: readonly Card[];
  /** このプレイヤーの手札に挿入するラッキーカードの位置。持ち主(別のプレイヤー)が決める。 */
  luckyPlacementPosition: number | null;
  /** ラッキー挿入後の8枚。挿入が済むまでnull(round_setup中)。 */
  hand: readonly Card[] | null;
  /** めくり進行。handが確定するまでnull。 */
  progress: PlayerRoundProgress | null;
}

export interface RoundResolvedPlayerSummary {
  readonly playerId: string;
  readonly zone1: number;
  readonly zone2: number;
  readonly safeFlipConversion: number;
  readonly roundWinnerBonusApplied: boolean;
  readonly antePayout: number;
  /** このラウンドで実際に配られていた8枚(めくっていなかった分も含む)。終了時の一斉公開演出専用。 */
  readonly finalHand: readonly Card[];
  /** このラウンド中に実際にめくっていた枚数。これより後ろは終了時に初公開される。 */
  readonly flippedCountAtEnd: number;
  readonly busted: boolean;
}

export interface CuffRoundResult {
  /** ①「残り最少」に該当した生存者(同数なら全員)。 */
  readonly leastRemainingIds: readonly string[];
  /** ②「捨て最多」に該当した生存者(同数なら全員)。 */
  readonly mostDiscardedIds: readonly string[];
  /** チャンスカード経由で最後の手錠が外れ、ラウンド途中でゲームが終わった場合のみtrue(①②の判定は行わない)。 */
  readonly endedByChance: boolean;
}

export interface RoundResolvedSummary {
  readonly roundNo: number;
  readonly players: readonly RoundResolvedPlayerSummary[];
  /** classic: ラウンド勝者。cuffs: ①∪②の該当者(手錠解除カードをめくる人)。 */
  readonly roundWinnerIds: readonly string[];
  /** cuffsのみ。classicではnull。 */
  readonly cuffResult: CuffRoundResult | null;
  readonly potBeforeSettlement: number;
  readonly bustOrder: readonly string[];
  readonly potCarryOver: number;
  readonly timerCarrySeconds: number;
  readonly timedOut: boolean;
}

/**
 * 看守マーク付きカードをめくった瞬間に発生する、進行を一時停止させる強制イベント。
 * nullでない間、全員の`flip`/`stop`は拒否され、ラウンドタイマーも一時停止する
 * (`roundEndsAt`はnullのまま維持)。対象者が`respondToGuardEvent`で回答すると解消される。
 */
export interface PendingGuardEvent {
  readonly drawerPlayerId: string;
  readonly targetPlayerId: string;
  readonly targetPrisonerNumber: number;
  readonly neighborPlayerId: string;
  readonly direction: NeighborDirection;
  /** 一時停止した瞬間に残っていたミリ秒。再開時にこの値だけ`roundEndsAt`を伸ばす。 */
  readonly pausedRemainingMs: number;
}

/** 手錠解除カードを、本人がクリックしてめくるのを待っている状態。 */
export interface PendingReleaseDraw {
  /** roundEnd: ラウンド終了時の①②該当者のドロー。chance: チャンスの次の札がセーフだった時のドロー。 */
  readonly source: 'roundEnd' | 'chance';
  /** まだめくっていない人(座席順)。 */
  readonly remainingPlayerIds: readonly string[];
  /** これを過ぎたら、残りの人の分をサーバーが代わりにめくる(epoch ms)。 */
  readonly deadline: number;
  /** chanceのみ: 一時停止した瞬間に残っていたラウンドの残り時間。めくった後にこの分だけタイマーを再開する。 */
  readonly pausedRemainingMs: number;
  /** chanceのみ: チャンスの次にめくった札が看守付きだった。手錠解除カードをめくった後に看守イベントを起こす。 */
  readonly guardAfter: boolean;
}

export interface GameState {
  /** 座席順のplayerId配列(index=seat)。ゲーム全体で固定。 */
  readonly playerOrder: readonly string[];
  /** ゲーム開始時に決まり、以後変わらない。古いsnapshotには無いため、復元時にCLASSIC_RULESで補う。 */
  readonly ruleOptions: RuleOptions;
  players: Record<string, PlayerGameState>;
  /** cuffsのみ。classicではnull。 */
  releaseDeck: ReleaseDeckState | null;
  /** 1始まり。createGameState直後は1。 */
  roundNo: number;
  phase: RoundPhase;
  /** 中央の座(アンティ)。ラウンドをまたいで持ち越される。 */
  pot: number;
  /** 今ラウンドで実際にbustした順(playerId)。ラウンドごとにリセットする。 */
  bustOrder: string[];
  /** 今ラウンド開始時に使うカウントダウンの長さ(秒)。砂時計の持ち越しルールで変動する。 */
  roundTimerSeconds: number;
  /** round_activeが始まった時点のepoch ms。round_active以外、または看守イベント中はnull。 */
  roundEndsAt: number | null;
  /** round_activeでも、この時刻(epoch ms)まではめくれない(ジャッジ演出の待ち時間)。待ちが無ければnull。 */
  roundStartsAt: number | null;
  guardEventDeck: GuardEventDeckState;
  /** 看守マーク付きカードをめくった直後、対象者の回答待ちの間だけセットされる。 */
  pendingGuardEvent: PendingGuardEvent | null;
  /** 手錠ルールのみ。手錠解除カードをめくる人を待っている間だけセットされる。chance中はめくり/やめるもタイマーも止まる。 */
  pendingReleaseDraw: PendingReleaseDraw | null;
  /** game_endになるまでnull。同率優勝あり。 */
  winnerIds: readonly string[] | null;
  /** game_end中に「次のゲームへ」を押したplayerId。接続中の全員が揃うと同じメンバー・同じルールで次のゲームを始める。 */
  nextGameReadyIds: string[];
}
