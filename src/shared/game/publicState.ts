/**
 * GameState -> クライアントへ送ってよい公開情報への変換(sanitizer層)。
 * カード種別データ(自分/他人の手札の内容)は一切含めない -- それは handsView.ts の責務。
 */

import type { NeighborDirection } from '../types.js';
import { roundMultiplier } from '../rules/roundResolution.js';
import { TOTAL_ROUNDS, type GameState, type RoundPhase, type RoundResolvedSummary } from './state.js';
import { pendingLuckyPlacementOwners } from './engine.js';

export interface PublicPlayerGameState {
  readonly playerId: string;
  readonly seat: number;
  /** 手元の刑期トークンの枚数(卓上で全員に見えている)。 */
  readonly sentence: number;
  /** ラウンドごとに受け取った枚数。 */
  readonly receivedByRound: readonly number[];
}

export interface PublicPendingGuardEvent {
  readonly drawerPlayerId: string;
  readonly targetPlayerId: string;
  readonly targetPrisonerNumber: number;
  readonly neighborPlayerId: string;
  readonly direction: NeighborDirection;
}

export interface PublicGameState {
  readonly roundNo: number;
  readonly totalRounds: number;
  /** 今のラウンドの倍率(最終ラウンドだけ3)。 */
  readonly roundMultiplier: number;
  readonly phase: RoundPhase;
  readonly players: readonly PublicPlayerGameState[];
  readonly bustOrder: readonly string[];
  readonly roundTimerSeconds: number;
  readonly roundEndsAt: number | null;
  readonly winnerIds: readonly string[] | null;
  /** game_end中に「次のゲームへ」を押したplayerId。 */
  readonly nextGameReadyIds: readonly string[];
  /** round_end中だけnullでない。直前のラウンドの精算結果(ラウンドが終わって全員に公開済みの情報だけ)。 */
  readonly lastRoundSummary: RoundResolvedSummary | null;
  /** round_end中に結果を「読んだ」を押したplayerId。 */
  readonly roundResultReadyIds: readonly string[];
  /** round_setup中、まだ自分の担当(相手へのチャンス挿入)を終えていないplayerId一覧。 */
  readonly pendingLuckyPlacementOwners: readonly string[];
  /** 看守マーク付きカードがめくられ、対象者の回答待ちで進行が一時停止している間だけnullでない。 */
  readonly pendingGuardEvent: PublicPendingGuardEvent | null;
}

export function toPublicGameState(state: GameState): PublicGameState {
  return {
    roundNo: state.roundNo,
    totalRounds: TOTAL_ROUNDS,
    roundMultiplier: roundMultiplier(state.roundNo),
    phase: state.phase,
    players: state.playerOrder.map((id) => {
      const p = state.players[id];
      return {
        playerId: id,
        seat: p?.seat ?? 0,
        sentence: p?.sentence ?? 0,
        receivedByRound: p?.receivedByRound ?? [],
      };
    }),
    bustOrder: state.bustOrder,
    roundTimerSeconds: state.roundTimerSeconds,
    roundEndsAt: state.roundEndsAt,
    winnerIds: state.winnerIds,
    nextGameReadyIds: state.nextGameReadyIds,
    lastRoundSummary: state.lastRoundSummary,
    roundResultReadyIds: state.roundResultReadyIds,
    pendingLuckyPlacementOwners: pendingLuckyPlacementOwners(state),
    pendingGuardEvent:
      state.pendingGuardEvent === null
        ? null
        : {
            drawerPlayerId: state.pendingGuardEvent.drawerPlayerId,
            targetPlayerId: state.pendingGuardEvent.targetPlayerId,
            targetPrisonerNumber: state.pendingGuardEvent.targetPrisonerNumber,
            neighborPlayerId: state.pendingGuardEvent.neighborPlayerId,
            direction: state.pendingGuardEvent.direction,
          },
  };
}
