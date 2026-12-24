/**
 * ver12 の本人視点のビュー。ソケットごとに個別に送る。
 * - 手札は本人の分だけ隠す(回戦中は枚数だけ)。止めたか、アウトして言い当て(またはパス)が済んだらオープン。
 * - 自分だけ知っている札は本人にだけ見せる(回戦が終わったら全員に)。
 * - 看守のイベント中の各自の選び(引いた札など)は本人にだけ。結果は全員が選び終わってから lastGuard で全員に。
 */

import {
  v12BalanceTargets,
  v12ChallengerId,
  v12FinalScore,
  v12RoundMultiplier,
  v12RoundYears,
  v12SafeGiveTargets,
  v12TurnPlayerId,
  V12_DECK_IDS,
  type GameStateV12,
  type V12Card,
  type V12DeckId,
  type V12Event,
  type V12FieldCard,
  type V12GuardKind,
  type V12GuardRecord,
  type V12Phase,
  type V12RoundSummary,
  type V12Status,
} from './engine.js';

export interface V12PlayerView {
  readonly playerId: string;
  readonly status: V12Status;
  readonly handCount: number;
  /** 本人の回戦中の手札は null(見えない)。 */
  readonly hand: readonly V12Card[] | null;
  /** 自分だけ知っている札(本人にだけ。取っていれば secretTaken=true)。 */
  readonly secret: V12Card | null;
  readonly secretTaken: boolean;
  readonly field: readonly V12FieldCard[];
  readonly tokens: number;
  readonly received: number;
  readonly handcuffed: boolean;
  readonly roundYears: number;
  readonly roundScores: readonly number[];
  readonly total: number;
  readonly finalScore: number;
}

export interface V12GuardView {
  readonly kind: V12GuardKind;
  readonly drawerId: string;
  readonly deck: V12DeckId;
  readonly eligibleIds: readonly string[];
  readonly doneIds: readonly string[];
  /** 本人の選び(本人が対象でなければ null)。 */
  readonly mine: { readonly deck: V12DeckId | null; readonly paid: V12Card | null; readonly drawn: V12Card | null } | null;
}

export interface V12View {
  readonly rulesVersion: 12;
  readonly viewerPlayerId: string;
  readonly playerOrder: readonly string[];
  readonly phase: V12Phase;
  readonly roundNo: number;
  readonly roundMultiplier: number;
  readonly deckCounts: Readonly<Record<V12DeckId, number>>;
  readonly turnPlayerId: string | null;
  readonly challengerId: string | null;
  readonly pendingCard: V12Card | null;
  /** 手番の人が引いた札について: 枚数の差の条件で渡せる相手 / そのうち同じ数字が無い(安全な)相手。 */
  readonly balanceTargets: readonly string[];
  readonly safeGiveTargets: readonly string[];
  readonly guard: V12GuardView | null;
  readonly lastGuard: V12GuardRecord | null;
  readonly players: readonly V12PlayerView[];
  readonly discard: readonly V12Card[];
  readonly events: readonly V12Event[];
  readonly lastRoundSummary: V12RoundSummary | null;
  readonly roundResultReadyIds: readonly string[];
  readonly nextGameReadyIds: readonly string[];
  readonly winnerIds: readonly string[] | null;
}

export function toV12View(state: GameStateV12, viewerPlayerId: string): V12View {
  const inRound = state.phase === 'secret' || state.phase === 'round_active' || state.phase === 'guard';
  const turn = state.currentTurnId;
  const g = state.guard;
  const mine = g?.choices[viewerPlayerId];
  return {
    rulesVersion: 12,
    viewerPlayerId,
    playerOrder: state.playerOrder,
    phase: state.phase,
    roundNo: state.roundNo,
    roundMultiplier: v12RoundMultiplier(state.roundNo),
    deckCounts: Object.fromEntries(V12_DECK_IDS.map((d) => [d, state.decks[d].length])) as Record<V12DeckId, number>,
    turnPlayerId: v12TurnPlayerId(state),
    challengerId: v12ChallengerId(state),
    pendingCard: state.pendingCard,
    balanceTargets: state.pendingCard !== null && turn !== null ? v12BalanceTargets(state, turn) : [],
    safeGiveTargets: state.pendingCard !== null && turn !== null ? v12SafeGiveTargets(state, turn, state.pendingCard) : [],
    guard:
      g === null
        ? null
        : {
            kind: g.kind,
            drawerId: g.drawerId,
            deck: g.deck,
            eligibleIds: g.eligibleIds,
            doneIds: g.doneIds,
            mine: mine === undefined ? null : { deck: mine.deck, paid: mine.paid, drawn: mine.drawn },
          },
    lastGuard: state.lastGuard,
    players: state.playerOrder.map((id) => {
      const p = state.players[id]!;
      const own = id === viewerPlayerId;
      const handHidden = inRound && own && (p.status === 'active' || state.challengeQueue.includes(id));
      return {
        playerId: id,
        status: p.status,
        handCount: p.hand.length,
        hand: handHidden ? null : p.hand,
        secret: own || !inRound ? p.secret : null,
        secretTaken: p.secret !== null,
        field: p.field,
        tokens: p.tokens,
        received: p.received,
        handcuffed: p.handcuffed,
        roundYears: v12RoundYears(p),
        roundScores: p.roundScores,
        total: p.total,
        finalScore: v12FinalScore(p),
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
