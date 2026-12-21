/**
 * ver10 の本人視点のビュー。ソケットごとに個別に送る。
 * - 手札は本人の分だけ隠す(回戦中は枚数だけ)。他人の手札・全員の手元・捨て札は全員に見える。
 * - 出来事のログは全員に見えるが、本人の手札へ入った補充札だけは本人に隠す(入った位置は見える)。
 * - 回戦が終わったら(round_end/game_end)本人の手札も公開する。
 */

import {
  V10_HAND_SIZE,
  V10_MAX_NUMBER,
  V10_MIN_NUMBER,
  v10ChallengerId,
  v10FinalScore,
  v10TurnPlayerId,
  type GameStateV10,
  type V10Card,
  type V10Event,
  type V10Phase,
  type V10RoundSummary,
  type V10Status,
} from './engine.js';

export interface V10PlayerView {
  readonly playerId: string;
  readonly status: V10Status;
  readonly handCount: number;
  /** 本人の回戦中の手札は null(見えない)。 */
  readonly hand: readonly V10Card[] | null;
  readonly kept: readonly V10Card[];
  readonly handcuffed: boolean;
  /** この回戦の★(アウトなら0)。 */
  readonly roundYears: number;
  readonly roundScores: readonly number[];
  readonly total: number;
  /** 手錠が外れていれば2倍した得点。 */
  readonly finalScore: number;
}

export type V10EventView =
  | (Omit<Extract<V10Event, { kind: 'draw' }>, 'refill'> & { readonly refill: V10Card | null; readonly refillHidden: boolean })
  | Extract<V10Event, { kind: 'stop' }>
  | Extract<V10Event, { kind: 'challenge' }>;

/** 本人の手札の各位置に入りうる数字の範囲(抜かれた札と補充の位置から分かる分だけ)。 */
export interface V10SlotBounds {
  readonly lo: number;
  readonly hi: number;
}

export interface V10View {
  readonly rulesVersion: 10;
  readonly viewerPlayerId: string;
  readonly playerOrder: readonly string[];
  readonly phase: V10Phase;
  readonly roundNo: number;
  readonly deckCount: number;
  readonly burnedCount: number;
  readonly turnPlayerId: string | null;
  readonly challengerId: string | null;
  readonly players: readonly V10PlayerView[];
  readonly discard: readonly V10Card[];
  readonly events: readonly V10EventView[];
  readonly myHandBounds: readonly V10SlotBounds[];
  readonly lastRoundSummary: V10RoundSummary | null;
  readonly roundResultReadyIds: readonly string[];
  readonly nextGameReadyIds: readonly string[];
  readonly winnerIds: readonly string[] | null;
}

export function toV10View(state: GameStateV10, viewerPlayerId: string): V10View {
  const hideOwn = state.phase === 'round_active';
  return {
    rulesVersion: 10,
    viewerPlayerId,
    playerOrder: state.playerOrder,
    phase: state.phase,
    roundNo: state.roundNo,
    deckCount: state.deck.length,
    burnedCount: state.burned.length,
    turnPlayerId: v10TurnPlayerId(state),
    challengerId: v10ChallengerId(state),
    players: state.playerOrder.map((id) => {
      const p = state.players[id]!;
      return {
        playerId: id,
        status: p.status,
        handCount: p.hand.length,
        // 本人の手札は、止めた/アウトして言い当て(またはパス)が済んだらオープンする。
        hand: hideOwn && id === viewerPlayerId && (p.status === 'active' || state.challengeQueue.includes(id)) ? null : p.hand,
        kept: p.kept,
        handcuffed: p.handcuffed,
        roundYears: p.status === 'out' ? 0 : p.kept.reduce((s, c) => s + c.stars, 0),
        roundScores: p.roundScores,
        total: p.total,
        finalScore: v10FinalScore(p),
      };
    }),
    discard: state.discard,
    events: state.events.map((e) => {
      if (e.kind !== 'draw') return e;
      const hidden = hideOwn && e.targetId === viewerPlayerId;
      return { ...e, refill: hidden ? null : e.refill, refillHidden: hidden };
    }),
    myHandBounds: handBounds(state.events, viewerPlayerId),
    lastRoundSummary: state.lastRoundSummary,
    roundResultReadyIds: state.roundResultReadyIds,
    nextGameReadyIds: state.nextGameReadyIds,
    winnerIds: state.winnerIds,
  };
}

/**
 * この回戦のログから、本人の手札の各位置に入りうる数字の範囲を出す。
 * 手札はいつも昇順なので、抜かれた札 x より左の札は x 以下、右の札は x 以上。補充札の位置は前後の範囲で挟まれる。
 */
export function handBounds(events: readonly V10Event[], playerId: string): V10SlotBounds[] {
  let slots: { lo: number; hi: number }[] = Array.from({ length: V10_HAND_SIZE }, () => ({ lo: V10_MIN_NUMBER, hi: V10_MAX_NUMBER }));
  for (const e of events) {
    if (e.kind !== 'draw' || e.targetId !== playerId) continue;
    const x = e.card.number;
    slots = slots.map((s, i) => (i < e.fromIndex ? { lo: s.lo, hi: Math.min(s.hi, x) } : i > e.fromIndex ? { lo: Math.max(s.lo, x), hi: s.hi } : s));
    slots.splice(e.fromIndex, 1);
    if (e.refillIndex !== null) slots.splice(e.refillIndex, 0, { lo: V10_MIN_NUMBER, hi: V10_MAX_NUMBER });
    // 昇順なので、左の下限は右へ、右の上限は左へ伝わる。
    for (let i = 1; i < slots.length; i++) slots[i]!.lo = Math.max(slots[i]!.lo, slots[i - 1]!.lo);
    for (let i = slots.length - 2; i >= 0; i--) slots[i]!.hi = Math.min(slots[i]!.hi, slots[i + 1]!.hi);
  }
  return slots;
}
