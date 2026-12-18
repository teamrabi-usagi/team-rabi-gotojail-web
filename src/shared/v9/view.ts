/**
 * ver9 の本人視点のビュー。ソケットごとに個別に送る。
 * - 手札は本人の分だけ。他人は枚数だけ。
 * - 伏せた罠は、持ち主には数字まで、他の人には「誰の罠か・枚数」だけ。
 * - 選び終わったかどうかは全員に見えるが、何を選んだかは本人にだけ。
 * - 直前の手番の結果: 表のカードは全員に見える。罠で出したカードは、持ち主か、掛かって表になったものだけ数字が見える。
 */

import {
  canTrapV9,
  v9TrapLimit,
  type GameStateV9,
  type V9Card,
  type V9FaceOutcome,
  type V9Phase,
  type V9PlayMode,
  type V9RoundSummary,
  type V9Spring,
  type V9TableCard,
} from './engine.js';

export interface V9PlayerView {
  readonly playerId: string;
  readonly handCount: number;
  readonly chosen: boolean;
  readonly trapsUsed: number;
  /** 伏せたまま残っている罠の数。 */
  readonly hiddenTraps: number;
  readonly roundYears: number;
  readonly roundScores: readonly number[];
  readonly total: number;
}

export interface V9PlayView {
  readonly playerId: string;
  readonly mode: V9PlayMode;
  /** 見えないときはnull(他人の伏せた罠)。 */
  readonly card: V9Card | null;
  readonly outcome: V9FaceOutcome | null;
  readonly years: number;
  readonly auto: boolean;
}

export interface V9TurnView {
  readonly seq: number;
  readonly roundNo: number;
  readonly turnNo: number;
  readonly plays: readonly V9PlayView[];
  readonly springs: readonly V9Spring[];
}

export interface V9View {
  readonly rulesVersion: 9;
  readonly viewerPlayerId: string;
  readonly playerOrder: readonly string[];
  readonly phase: V9Phase;
  readonly roundNo: number;
  readonly turnNo: number;
  readonly deckCount: number;
  readonly turnEndsAt: number | null;
  readonly trapLimit: number;
  readonly players: readonly V9PlayerView[];
  /** 本人の手札。 */
  readonly myHand: readonly V9Card[];
  readonly myChoice: { readonly index: number; readonly mode: V9PlayMode } | null;
  readonly canTrap: boolean;
  /** 本人の伏せた罠の数字。 */
  readonly myTraps: readonly number[];
  readonly table: readonly V9TableCard[];
  readonly lastTurn: V9TurnView | null;
  readonly lastRoundSummary: V9RoundSummary | null;
  readonly roundResultReadyIds: readonly string[];
  readonly nextGameReadyIds: readonly string[];
  readonly winnerIds: readonly string[] | null;
}

export function toV9View(state: GameStateV9, viewerPlayerId: string): V9View {
  const me = state.players[viewerPlayerId];
  const lastTurn: V9TurnView | null =
    state.lastTurn === null
      ? null
      : {
          seq: state.lastTurn.seq,
          roundNo: state.lastTurn.roundNo,
          turnNo: state.lastTurn.turnNo,
          springs: state.lastTurn.springs,
          plays: state.lastTurn.plays.map((p) => {
            const visible = p.mode === 'face' || p.playerId === viewerPlayerId || !stillHidden(state, p.card.id);
            return { playerId: p.playerId, mode: p.mode, card: visible ? p.card : null, outcome: p.outcome, years: p.years, auto: p.auto };
          }),
        };
  return {
    rulesVersion: 9,
    viewerPlayerId,
    playerOrder: state.playerOrder,
    phase: state.phase,
    roundNo: state.roundNo,
    turnNo: state.turnNo,
    deckCount: state.deck.length,
    turnEndsAt: state.turnEndsAt,
    trapLimit: v9TrapLimit(state.playerOrder.length),
    players: state.playerOrder.map((id) => {
      const p = state.players[id]!;
      return {
        playerId: id,
        handCount: p.hand.length,
        chosen: p.choice !== null,
        trapsUsed: p.trapsUsed,
        hiddenTraps: state.traps.filter((t) => t.ownerId === id).length,
        roundYears: p.roundYears,
        roundScores: p.roundScores,
        total: p.total,
      };
    }),
    myHand: me?.hand ?? [],
    myChoice: me?.choice ?? null,
    canTrap: me !== undefined && canTrapV9(state, viewerPlayerId),
    myTraps: state.traps.filter((t) => t.ownerId === viewerPlayerId).map((t) => t.card.number),
    table: state.table,
    lastTurn,
    lastRoundSummary: state.lastRoundSummary,
    roundResultReadyIds: state.roundResultReadyIds,
    nextGameReadyIds: state.nextGameReadyIds,
    winnerIds: state.winnerIds,
  };
}

/** そのカードがまだ伏せた罠として場に残っているか(回戦が終わったら公開してよい)。 */
function stillHidden(state: GameStateV9, cardId: number): boolean {
  return state.phase === 'round_active' && state.traps.some((t) => t.card.id === cardId);
}
