/**
 * ver7 の視点ごとのビュー(ソケットごとに個別送信する)。
 * 本人の未めくりの札だけ隠す(中身の内訳 composition は本人にも見える。並びとアウトの種類は分からない)。
 * 他の人の手札はすべて見える(ver6 の handsView と同じ考え方)。
 */

import {
  V7_DIE_FACES,
  V7_KEY_COST,
  V7_TOTAL_ROUNDS,
  type GameStateV7,
  type V7Card,
  type V7Composition,
  type V7FaceDraw,
  type V7Phase,
  type V7PlayMode,
  type V7PlayerState,
  type V7RoundSummary,
  type V7Status,
} from './engine.js';

export type V7CardView = { readonly hidden: true } | { readonly hidden: false; readonly card: V7Card; readonly flipped: boolean };

export interface V7PlayerView {
  readonly playerId: string;
  readonly seat: number;
  readonly prisonerNumber: number;
  /** 未払いを含まない刑期。 */
  readonly sentence: number;
  /** 出目カードの代金の未払い(1枚1年。ゲーム終了時に刑期へ足す)。 */
  readonly unpaid: number;
  /** ゲーム終了時に刑期へ足した未払い(game_end の表示用)。 */
  readonly paidAtEnd: number;
  readonly cuffed: boolean;
  readonly okFaces: readonly number[];
  readonly keysBought: number;
  readonly totalRelief: number;
  /** ラウンドのトップ減刑でもらったアウトの枚数(手札に毎ラウンド入る)。 */
  readonly extraOuts: number;
  readonly reliefByRound: readonly number[];
  readonly composition: V7Composition;
  readonly cards: readonly V7CardView[];
  readonly flipOrder: readonly number[];
  readonly pending: number;
  readonly outs: number;
  readonly forcedFlip: boolean;
  readonly status: V7Status;
  readonly rolled: boolean;
  readonly lastRoll: number | null;
}

export interface V7View {
  readonly rulesVersion: 7;
  readonly viewerPlayerId: string;
  readonly roundNo: number;
  readonly totalRounds: number;
  readonly phase: V7Phase;
  readonly roundTimerSeconds: number;
  readonly roundEndsAt: number | null;
  readonly keyCost: number;
  readonly dieFaces: number;
  readonly playMode: V7PlayMode;
  /** 手番順のときの、いまめくる人。 */
  readonly currentTurnId: string | null;
  /** このラウンドで配り残ったアウトの枚数(裏向き。種類は誰にも見せない)。 */
  readonly discardCount: number;
  /** セーフ出目カードの山札の残り枚数(数字は誰にも見せない)。 */
  readonly faceDeckCount: number;
  /** buy フェーズで、いま引くかパスかを選ぶ人。 */
  readonly buyTurnId: string | null;
  readonly buyPassedIds: readonly string[];
  readonly lastFaceDraw: V7FaceDraw | null;
  readonly players: readonly V7PlayerView[];
  readonly lastRoundSummary: V7RoundSummary | null;
  readonly roundResultReadyIds: readonly string[];
  readonly nextGameReadyIds: readonly string[];
  readonly winnerIds: readonly string[] | null;
}

function toPlayerView(p: V7PlayerState, viewerPlayerId: string): V7PlayerView {
  const own = p.playerId === viewerPlayerId;
  return {
    playerId: p.playerId,
    seat: p.seat,
    prisonerNumber: p.prisonerNumber,
    sentence: p.sentence,
    unpaid: p.unpaid,
    paidAtEnd: p.paidAtEnd,
    cuffed: p.cuffed,
    okFaces: [...p.okFaces],
    keysBought: p.keysBought,
    totalRelief: p.totalRelief,
    extraOuts: p.extraOuts,
    reliefByRound: [...p.reliefByRound],
    composition: p.composition,
    cards: p.hand.map((card, i): V7CardView => {
      const flipped = p.flipped[i] === true;
      return own && !flipped ? { hidden: true } : { hidden: false, card, flipped };
    }),
    flipOrder: [...p.flipOrder],
    pending: p.pending,
    outs: p.outs,
    forcedFlip: p.forcedFlip,
    status: p.status,
    rolled: p.rolled,
    lastRoll: p.lastRoll,
  };
}

export function toV7View(state: GameStateV7, viewerPlayerId: string): V7View {
  return {
    rulesVersion: 7,
    viewerPlayerId,
    roundNo: state.roundNo,
    totalRounds: V7_TOTAL_ROUNDS,
    phase: state.phase,
    roundTimerSeconds: state.roundTimerSeconds,
    roundEndsAt: state.roundEndsAt,
    keyCost: V7_KEY_COST,
    dieFaces: V7_DIE_FACES,
    playMode: state.playMode,
    currentTurnId: state.currentTurnId,
    discardCount: state.discardOuts.reduce((a, b) => a + b, 0),
    faceDeckCount: state.faceDeck.length,
    buyTurnId: state.buyTurnId,
    buyPassedIds: [...state.buyPassedIds],
    lastFaceDraw: state.lastFaceDraw,
    players: state.playerOrder.map((id) => toPlayerView(state.players[id] as V7PlayerState, viewerPlayerId)),
    lastRoundSummary: state.lastRoundSummary,
    roundResultReadyIds: [...state.roundResultReadyIds],
    nextGameReadyIds: [...state.nextGameReadyIds],
    winnerIds: state.winnerIds,
  };
}
