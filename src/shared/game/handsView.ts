/**
 * 視点ごとにマスクした「手札ビュー」を作る唯一の場所。
 * 典拠: docs/RULE_SPEC.md §視覚性(核心メカニクス)、docs/WEB_ARCHITECTURE.md §6。
 *
 * 自分の手札は、自分がまだめくっていないカードだけ`revealed:false`になる。
 * 他プレイヤーの手札、および自分が既にめくったカードはそのまま見える。
 * round_setup中(まだチャンス挿入が済んでいない)はmainSeven(7枚)だけをこの規則で見せる。
 */

import type { Card, CardKind, ChanceRole } from '../types.js';
import type { GameState, PlayerGameState } from './state.js';

export type HandCardView =
  | {
      readonly revealed: true;
      readonly kind: CardKind;
      readonly number: number | null;
      readonly flipped: boolean;
      /** チャンスカードのみ。差し込まれた位置で決まった扱い(他人の手札・めくった後の自分の札で見える)。 */
      readonly chanceRole: ChanceRole | null;
    }
  | { readonly revealed: false };

export interface PlayerHandView {
  readonly playerId: string;
  readonly seat: number;
  readonly cardCount: number;
  readonly cards: readonly HandCardView[];
  readonly flippedCount: number;
  readonly busted: boolean;
  readonly bustedAtFlipIndex: number | null;
  readonly stopped: boolean;
  /** チャンス挿入が済み、8枚の最終手札が確定しているか(round_setup中はfalse)。 */
  readonly handReady: boolean;
  /** 直前にチャンス扱いのチャンスカードをめくり、次の札がセーフなら刑期を1枚返せる状態か。 */
  readonly luckyBonusPending: boolean;
}

export interface HandsView {
  readonly viewerPlayerId: string;
  readonly hands: readonly PlayerHandView[];
}

function maskCard(card: Card, flipped: boolean, isOwnHand: boolean): HandCardView {
  if (!isOwnHand || flipped) {
    return { revealed: true, kind: card.kind, number: card.number, flipped, chanceRole: card.chanceRole ?? null };
  }
  return { revealed: false };
}

function toHandViewForPlayer(player: PlayerGameState, viewerPlayerId: string): PlayerHandView {
  const isOwnHand = player.playerId === viewerPlayerId;

  if (player.hand === null) {
    return {
      playerId: player.playerId,
      seat: player.seat,
      cardCount: player.mainSeven.length,
      cards: player.mainSeven.map((card) => maskCard(card, false, isOwnHand)),
      flippedCount: 0,
      busted: false,
      bustedAtFlipIndex: null,
      stopped: false,
      handReady: false,
      luckyBonusPending: false,
    };
  }

  const progress = player.progress;
  const flippedCount = progress?.flippedCount ?? 0;

  return {
    playerId: player.playerId,
    seat: player.seat,
    cardCount: player.hand.length,
    cards: player.hand.map((card, idx) => maskCard(card, idx < flippedCount, isOwnHand)),
    flippedCount,
    busted: progress?.busted ?? false,
    bustedAtFlipIndex: progress?.bustedAtFlipIndex ?? null,
    stopped: progress?.stopped ?? false,
    handReady: true,
    luckyBonusPending: progress?.luckyBonusPending ?? false,
  };
}

export function toHandsView(state: GameState, viewerPlayerId: string): HandsView {
  return {
    viewerPlayerId,
    hands: state.playerOrder.map((playerId) => toHandViewForPlayer(state.players[playerId] as PlayerGameState, viewerPlayerId)),
  };
}
