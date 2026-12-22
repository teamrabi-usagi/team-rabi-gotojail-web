/**
 * ver11 の本人視点のビュー。ソケットごとに個別に送る。
 * - 手札は本人の分だけ隠す(回戦中は枚数だけ)。アウトして言い当て(またはパス)が済んだら、または止めたらオープン。
 * - 引いた札(置く前)・全員の手元・トークン・捨て札は全員に見える。
 */

import {
  v11ChallengerId,
  v11FinalScore,
  v11GiveTargets,
  v11RoundMultiplier,
  v11RoundYears,
  v11TurnPlayerId,
  type GameStateV11,
  type V11Card,
  type V11Event,
  type V11KeptCard,
  type V11Phase,
  type V11RoundSummary,
  type V11Status,
} from './engine.js';

export interface V11PlayerView {
  readonly playerId: string;
  readonly status: V11Status;
  readonly handCount: number;
  /** 本人の回戦中の手札は null(見えない)。 */
  readonly hand: readonly V11Card[] | null;
  readonly kept: readonly V11KeptCard[];
  readonly tokens: number;
  readonly handcuffed: boolean;
  /** この回戦の★見込み(アウトなら0)。 */
  readonly roundYears: number;
  readonly roundScores: readonly number[];
  readonly total: number;
  readonly finalScore: number;
}

export interface V11View {
  readonly rulesVersion: 11;
  readonly viewerPlayerId: string;
  readonly playerOrder: readonly string[];
  readonly phase: V11Phase;
  readonly roundNo: number;
  /** この回戦の★の倍率(3回戦だけ2)。 */
  readonly roundMultiplier: number;
  readonly deckCount: number;
  readonly burnedCount: number;
  readonly turnPlayerId: string | null;
  readonly challengerId: string | null;
  /** 手番の人が引いて、まだ置いていない札。 */
  readonly pendingCard: V11Card | null;
  /** 引いた札を渡せる相手(手番の人が引いた札について)。 */
  readonly giveTargets: readonly string[];
  readonly players: readonly V11PlayerView[];
  readonly discard: readonly V11Card[];
  readonly events: readonly V11Event[];
  readonly lastRoundSummary: V11RoundSummary | null;
  readonly roundResultReadyIds: readonly string[];
  readonly nextGameReadyIds: readonly string[];
  readonly winnerIds: readonly string[] | null;
}

export function toV11View(state: GameStateV11, viewerPlayerId: string): V11View {
  const hideOwn = state.phase === 'round_active';
  return {
    rulesVersion: 11,
    viewerPlayerId,
    playerOrder: state.playerOrder,
    phase: state.phase,
    roundNo: state.roundNo,
    roundMultiplier: v11RoundMultiplier(state.roundNo),
    deckCount: state.deck.length,
    burnedCount: state.burned.length,
    turnPlayerId: v11TurnPlayerId(state),
    challengerId: v11ChallengerId(state),
    pendingCard: state.pendingCard,
    giveTargets: state.pendingCard !== null && state.currentTurnId !== null ? v11GiveTargets(state, state.currentTurnId, state.pendingCard) : [],
    players: state.playerOrder.map((id) => {
      const p = state.players[id]!;
      return {
        playerId: id,
        status: p.status,
        handCount: p.hand.length,
        hand: hideOwn && id === viewerPlayerId && (p.status === 'active' || state.challengeQueue.includes(id)) ? null : p.hand,
        kept: p.kept,
        tokens: p.tokens,
        handcuffed: p.handcuffed,
        roundYears: v11RoundYears(p),
        roundScores: p.roundScores,
        total: p.total,
        finalScore: v11FinalScore(p),
      };
    }),
    discard: state.discard,
    events: state.events,
    lastRoundSummary: state.lastRoundSummary,
    roundResultReadyIds: state.roundResultReadyIds,
    nextGameReadyIds: state.nextGameReadyIds,
    winnerIds: state.winnerIds,
  };
}
