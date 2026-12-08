/**
 * GameState全体の型とゲーム定数。
 * 典拠: docs/RULE_SPEC.md(ver6)。
 */

import type { Card, NeighborDirection } from '../types.js';
import type { PlayerRoundProgress } from '../rules/flip.js';
import type { GuardEventDeckState } from '../rules/guardEventDeck.js';

export { TOTAL_ROUNDS, FINAL_ROUND_MULTIPLIER } from '../rules/roundResolution.js';

/** 全員この枚数の刑期トークンから始める。 */
export const STARTING_SENTENCE = 4;
export const ROUND_TIMER_SECONDS = 300;

/** 保存済みsnapshotのルール版。これと違うゲーム(ver6より前のルール)は復元しない。 */
export const RULES_VERSION = 6;

/** round_endはラウンド結果の確認待ち(接続中の全員が「読んだ」を押すまで止まる。砂時計も止まったまま)。 */
export type RoundPhase ='round_setup' | 'round_active' | 'round_end' | 'game_end';

export interface PlayerGameState {
  readonly playerId: string;
  /** 座席(0..n-1)。ゲーム全体で固定。 */
  readonly seat: number;
  /** 手元の刑期トークンの枚数。少ないほど良い。 */
  sentence: number;
  /** ラウンドごとに受け取った枚数(チャンスで返した分は含まない)。最終ラウンドの値はタイブレークに使う。 */
  receivedByRound: number[];
  /** このプレイヤー自身に配られ、安全側ソート済みの7枚(チャンス挿入前)。 */
  mainSeven: readonly Card[];
  /** このプレイヤーの手札に挿入するチャンスカードの位置。持ち主(別のプレイヤー)が決める。 */
  luckyPlacementPosition: number | null;
  /** チャンス挿入後の8枚。挿入が済むまでnull(round_setup中)。 */
  hand: readonly Card[] | null;
  /** めくり進行。handが確定するまでnull。 */
  progress: PlayerRoundProgress | null;
  /** このラウンド中にチャンス効果で返した刑期トークンの枚数。 */
  chanceReturnedThisRound: number;
}

export interface RoundResolvedPlayerSummary {
  readonly playerId: string;
  /** 生存者の順位(同数は同順位)。爆発した人はnull。 */
  readonly rank: number | null;
  readonly remainingSafe: number;
  /** このラウンドで受け取った刑期トークン。 */
  readonly received: number;
  /** このラウンド中にチャンス効果で返した刑期トークン。 */
  readonly chanceReturned: number;
  /** ボムの中に入れられたチャンスを抱えたまま生き残ったので、精算時に返した刑期トークン(0か1)。 */
  readonly bombChanceReturned: number;
  /** 精算後の刑期トークン。 */
  readonly sentence: number;
  /** このラウンドで実際に配られていた8枚(めくっていなかった分も含む)。終了時の一斉公開演出専用。 */
  readonly finalHand: readonly Card[];
  /** このラウンド中に実際にめくっていた枚数。これより後ろは終了時に初公開される。 */
  readonly flippedCountAtEnd: number;
  readonly busted: boolean;
}

export interface RoundResolvedSummary {
  readonly roundNo: number;
  /** このラウンドの倍率(最終ラウンドだけ3)。 */
  readonly multiplier: number;
  readonly players: readonly RoundResolvedPlayerSummary[];
  readonly bustOrder: readonly string[];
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

export interface GameState {
  /** ルールの版。snapshotから復元するとき、古いルールのゲームを弾くのに使う。 */
  readonly rulesVersion: number;
  /** 座席順のplayerId配列(index=seat)。ゲーム全体で固定。 */
  readonly playerOrder: readonly string[];
  players: Record<string, PlayerGameState>;
  /** 1始まり。createGameState直後は1。 */
  roundNo: number;
  phase: RoundPhase;
  /** 今ラウンドで実際にbustした順(playerId)。ラウンドごとにリセットする。 */
  bustOrder: string[];
  /** 今ラウンド開始時に使うカウントダウンの長さ(秒)。砂時計の持ち越しルールで変動する。 */
  roundTimerSeconds: number;
  /** round_activeが始まった時点のepoch ms。round_active以外、または看守イベント中はnull。 */
  roundEndsAt: number | null;
  guardEventDeck: GuardEventDeckState;
  /** 看守マーク付きカードをめくった直後、対象者の回答待ちの間だけセットされる。 */
  pendingGuardEvent: PendingGuardEvent | null;
  /** game_endになるまでnull。同率優勝あり。 */
  winnerIds: readonly string[] | null;
  /** game_end中に「次のゲームへ」を押したplayerId。接続中の全員が揃うと同じメンバーで次のゲームを始める。 */
  nextGameReadyIds: string[];
  /** round_end中だけnullでない。直前のラウンドの精算結果(全員が読み終えるまで表示し続ける。再接続した人にも見せる)。 */
  lastRoundSummary: RoundResolvedSummary | null;
  /** round_end中に結果を「読んだ」を押したplayerId。接続中の全員が揃うと次のラウンド(最終ラウンドの後は結果発表)へ進む。 */
  roundResultReadyIds: string[];
}
