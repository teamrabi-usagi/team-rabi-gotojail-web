/**
 * ver12 の本人視点のビュー。ソケットごとに個別に送る。
 * - 手札は本人の分だけ隠す(回戦中は枚数だけ)。止めたか、アウトして言い当て(またはパス)が済んだらオープン。
 * - 看守のイベント中の各自の選び(引いた札など)は本人にだけ。結果は全員が選び終わってから lastGuard で全員に。
 */

import {
  v12BalanceTargets,
  v12GiveTargets,
  v12ChallengerId,
  v12FinalScore,
  v12PardonAsk,
  v12UprightBonus,
  v12UprightBonusPerCard,
  v12RoundYears,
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
  readonly field: readonly V12FieldCard[];
  readonly tokens: number;
  /** アウト中に①罪の上乗せで得た★。 */
  readonly outBonus: number;
  readonly received: number;
  /** 囚人番号(席の順に No.1〜No.6。みのがし札に書いてある)。 */
  readonly prisonerNo: number;
  /** みのがし札をもう使ったか(ゲーム中1回) / みのがし札を置いた山(この回戦は引けない)。 */
  readonly pardonUsed: boolean;
  readonly blockedDeck: V12DeckId | null;
  readonly handcuffed: boolean;
  /** この回戦の★見込み(3回戦の縦の札のボーナスも含む)。 */
  readonly roundYears: number;
  /** この回戦の縦の札のボーナス / ゲーム全体での合計。 */
  readonly uprightBonus: number;
  readonly uprightBonusTotal: number;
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
  /** この回戦で、縦に置いた札1枚ごとに足す★(3回戦だけ1)。 */
  readonly uprightBonusPerCard: number;
  /** みのがし札を使うかどうかの答え待ち(先頭)。 */
  readonly pardonAsk: { readonly playerId: string; readonly card: V12Card; readonly cause: 'hand' | 'field' } | null;
  readonly deckCounts: Readonly<Record<V12DeckId, number>>;
  readonly turnPlayerId: string | null;
  readonly challengerId: string | null;
  readonly pendingCard: V12Card | null;
  /** 手番の人が引いた札を渡せる相手(まだ続けている人で、渡された枚数の差の条件を満たす人。数字は問わない)。 */
  readonly balanceTargets: readonly string[];
  /** そのうち、手札にも場にも同じ数字が無くて実際に渡せる相手。 */
  readonly giveTargets: readonly string[];
  /** 看守イベント山の残り枚数。 */
  readonly eventDeckCount: number;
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
  const inRound = state.phase === 'round_active' || state.phase === 'guard';
  const turn = state.currentTurnId;
  const g = state.guard;
  const mine = g?.choices[viewerPlayerId];
  return {
    rulesVersion: 12,
    viewerPlayerId,
    playerOrder: state.playerOrder,
    phase: state.phase,
    roundNo: state.roundNo,
    uprightBonusPerCard: v12UprightBonusPerCard(state.roundNo),
    pardonAsk: (() => {
      const a = v12PardonAsk(state);
      return a === null ? null : { playerId: a.playerId, card: a.card, cause: a.cause };
    })(),
    deckCounts: Object.fromEntries(V12_DECK_IDS.map((d) => [d, state.decks[d].length])) as Record<V12DeckId, number>,
    turnPlayerId: v12TurnPlayerId(state),
    challengerId: v12ChallengerId(state),
    pendingCard: state.pendingCard,
    balanceTargets: state.pendingCard !== null && turn !== null ? v12BalanceTargets(state, turn) : [],
    giveTargets: state.pendingCard !== null && turn !== null ? v12GiveTargets(state, turn, state.pendingCard) : [],
    eventDeckCount: state.eventDeck.length,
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
    lastGuard: state.lastGuard === null ? null : maskGuardRecord(state.lastGuard, viewerPlayerId),
    players: state.playerOrder.map((id) => {
      const p = state.players[id]!;
      const own = id === viewerPlayerId;
      const handHidden = inRound && own && (p.status === 'active' || state.challengeQueue.includes(id));
      return {
        playerId: id,
        status: p.status,
        handCount: p.hand.length,
        hand: handHidden ? null : p.hand,
        field: p.field,
        tokens: p.tokens,
        outBonus: p.outBonus,
        received: p.received,
        prisonerNo: state.playerOrder.indexOf(id) + 1,
        pardonUsed: p.pardonUsed,
        blockedDeck: p.blockedDeck,
        handcuffed: p.handcuffed,
        roundYears: v12RoundYears(p) + v12UprightBonus(p, state.roundNo),
        uprightBonus: v12UprightBonus(p, state.roundNo),
        uprightBonusTotal: p.uprightBonusTotal,
        roundScores: p.roundScores,
        total: p.total,
        finalScore: v12FinalScore(p),
      };
    }),
    discard: state.discard,
    events: state.events.map((e) => (e.kind === 'guard' ? { ...e, record: maskGuardRecord(e.record, viewerPlayerId) } : e)),
    lastRoundSummary: state.lastRoundSummary,
    roundResultReadyIds: state.roundResultReadyIds,
    nextGameReadyIds: state.nextGameReadyIds,
    winnerIds: state.winnerIds,
  };
}

/** ②罪の交換で「捨てた」人の札は伏せたまま捨てるので、本人以外には見せない。 */
function maskGuardRecord(rec: V12GuardRecord, viewerPlayerId: string): V12GuardRecord {
  if (rec.kind === 'escape') return rec;
  return {
    ...rec,
    results: rec.results.map((r) => (r.outcome === 'discarded' && r.playerId !== viewerPlayerId ? { ...r, drawn: null } : r)),
  };
}
