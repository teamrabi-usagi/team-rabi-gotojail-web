/**
 * GameState -> クライアントへ送ってよい公開情報への変換(sanitizer層)。
 * カード種別データ(自分/他人の手札の内容)は一切含めない -- それは handsView.ts の責務。
 */

import type { NeighborDirection, RuleOptions } from '../types.js';
import type { CuffLocation } from '../rules/cuffs.js';
import { TOTAL_ROUNDS, type GameState, type RoundPhase } from './state.js';
import { pendingLuckyPlacementOwners } from './engine.js';

export interface PublicPlayerGameState {
  readonly playerId: string;
  readonly seat: number;
  readonly zone1: number;
  readonly zone2: number;
  /** 手錠ルールのみ(classicではnull)。囚人カード上の手錠は卓上で全員に見えている公開情報。 */
  readonly cuffs: { readonly locked: readonly CuffLocation[]; readonly held: readonly CuffLocation[] } | null;
}

export interface PublicPendingGuardEvent {
  readonly drawerPlayerId: string;
  readonly targetPlayerId: string;
  readonly targetPrisonerNumber: number;
  readonly neighborPlayerId: string;
  readonly direction: NeighborDirection;
}

export interface PublicGameState {
  readonly ruleOptions: RuleOptions;
  readonly roundNo: number;
  /** 手錠ルールにはラウンド数の上限が無いためnull。 */
  readonly totalRounds: number | null;
  /** 手錠ルールのみ。手錠解除カードの山札・捨て札の枚数(classicではnull)。 */
  readonly releaseDeck: { readonly drawPile: number; readonly discardPile: number } | null;
  readonly phase: RoundPhase;
  readonly pot: number;
  readonly players: readonly PublicPlayerGameState[];
  readonly bustOrder: readonly string[];
  readonly roundTimerSeconds: number;
  readonly roundEndsAt: number | null;
  /** round_activeでも、この時刻まではめくれない(ジャッジ演出の待ち時間)。待ちが無ければnull。 */
  readonly roundStartsAt: number | null;
  readonly winnerIds: readonly string[] | null;
  /** game_end中に「次のゲームへ」を押したplayerId。 */
  readonly nextGameReadyIds: readonly string[];
  /** round_setup中、まだ自分の担当(相手へのラッキー挿入)を終えていないplayerId一覧。 */
  readonly pendingLuckyPlacementOwners: readonly string[];
  /** 看守マーク付きカードがめくられ、対象者の回答待ちで進行が一時停止している間だけnullでない。 */
  readonly pendingGuardEvent: PublicPendingGuardEvent | null;
  /** 手錠ルールのみ。手錠解除カードがめくられるのを待っている間だけnullでない。 */
  readonly pendingReleaseDraw: {
    readonly source: 'roundEnd' | 'chance';
    readonly remainingPlayerIds: readonly string[];
    readonly deadline: number;
  } | null;
}

export function toPublicGameState(state: GameState): PublicGameState {
  return {
    ruleOptions: state.ruleOptions,
    roundNo: state.roundNo,
    totalRounds: state.ruleOptions.ruleset === 'cuffs' ? null : TOTAL_ROUNDS,
    releaseDeck:
      state.releaseDeck === null
        ? null
        : { drawPile: state.releaseDeck.drawPile.length, discardPile: state.releaseDeck.discardPile.length },
    phase: state.phase,
    pot: state.pot,
    players: state.playerOrder.map((id) => {
      const p = state.players[id];
      return {
        playerId: id,
        seat: p?.seat ?? 0,
        zone1: p?.tokens.zone1 ?? 0,
        zone2: p?.tokens.zone2 ?? 0,
        cuffs: p?.cuffs != null ? { locked: p.cuffs.locked, held: p.cuffs.held } : null,
      };
    }),
    bustOrder: state.bustOrder,
    roundTimerSeconds: state.roundTimerSeconds,
    roundEndsAt: state.roundEndsAt,
    roundStartsAt: state.roundStartsAt,
    winnerIds: state.winnerIds,
    nextGameReadyIds: state.nextGameReadyIds,
    pendingLuckyPlacementOwners: pendingLuckyPlacementOwners(state),
    pendingReleaseDraw:
      state.pendingReleaseDraw === null
        ? null
        : {
            source: state.pendingReleaseDraw.source,
            remainingPlayerIds: state.pendingReleaseDraw.remainingPlayerIds,
            deadline: state.pendingReleaseDraw.deadline,
          },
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
