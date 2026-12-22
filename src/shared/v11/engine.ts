/**
 * ver11(引いて置くか、渡して山分け)のルール。純粋TS、DOM非依存。GameStateV11 を直接書き換える関数群。
 * カード(53枚・グループ1〜4・上乗せ札)と手錠の言い当ては ver10 のものを使う。ルールは 2026-12-22 オーナー決定。
 *
 * - 3回戦。回戦の始めに53枚を混ぜ、5枚を見ずに除いて、各自に3枚。手札は本人だけ見えない。手札はその回戦のあいだ固定。
 * - 手番は1人ずつ(スタートは回戦ごとに1人ずつずれる)。残っている人は「止める」か「山札から1枚引く」。
 *   引いた札は次のどちらかに置く。置いたら次の人の手番。
 *   - 自分の手元: 札の★がまるごと点。自分の手札か自分の手元(渡された札も含む)に同じ数字があればアウト(その回の★を全部失う)。
 *   - 他の人に渡して山分け: まだ残っている人の手元に置く。相手は山分けの値をもらい、渡した人も同じ値の★トークンをもらう。
 *     相手の手札か手元に同じ数字があれば渡せない。
 *   - 捨てる: ★なし、全員に見える捨て札へ。いつでも選べる(2026-12-22 オーナー決定)。
 * - 止めた人は★が確定。残り1人になっても続けてよい。山札が尽きたら残っている人は全員確定。
 * - アウトした人だけ、手錠が付いていれば手札3枚の数字を言える。2つ以上合えば手錠が外れる(ずっと)。外れても罰なし。答えたら手札をオープン。
 * - 3回戦だけ、その回戦の★を2倍にする(1・2回戦は1倍)。合計＝1回戦＋2回戦＋3回戦×2。
 * - ゲーム終了時、手錠が外れている人は合計に +★5(固定。倍にしない。2026-12-22 オーナー決定、それまでは×2)。一番多い人が勝ち(同点は同時優勝)。
 */

import type { Rng } from '../types.js';
import {
  buildV10Deck,
  v10GuessMatches,
  V10_BURN,
  V10_GUESS_MATCHES_TO_UNCUFF,
  V10_HAND_SIZE,
  V10_MAX_NUMBER,
  V10_MIN_NUMBER,
  type V10Card,
} from '../v10/engine.js';

export const V11_RULES_VERSION = 11;
export const V11_TOTAL_ROUNDS = 3;
export const V11_MIN_PLAYERS = 2;
export const V11_MAX_PLAYERS = 6;
/** 手錠が外れている人のゲーム終了時のボーナス(合計に足す。倍にしない)。 */
export const V11_UNCUFFED_BONUS = 5;
/** 最終の回戦(3回戦)の★の倍率。 */
export const V11_FINAL_ROUND_MULTIPLIER = 2;

/** その回戦の★の倍率(3回戦だけ2倍)。 */
export function v11RoundMultiplier(roundNo: number): number {
  return roundNo === V11_TOTAL_ROUNDS ? V11_FINAL_ROUND_MULTIPLIER : 1;
}

export type V11Card = V10Card;

/** 山分けの値(渡した人と渡された人がそれぞれもらう★)。★1→1、★2→1、★3→2、★4→2、★5→2(2026-12-22 オーナー決定、それまでは3)。 */
export function v11ShareOf(stars: number): number {
  return [0, 1, 1, 2, 2, 2][stars] ?? 2;
}

export type V11Status = 'active' | 'stopped' | 'out';
export type V11StopReason = 'self' | 'deckOut';

/** 手元の札。fromId=null は自分で置いた札、それ以外は渡してくれた人。 */
export interface V11KeptCard {
  readonly card: V11Card;
  readonly fromId: string | null;
}

export interface V11PlayerState {
  readonly playerId: string;
  /** 手札(配られた順のまま。並べ替えない。本人には見えない。回戦のあいだ固定)。 */
  hand: V11Card[];
  kept: V11KeptCard[];
  /** 渡して山分けでもらった★トークン。 */
  tokens: number;
  status: V11Status;
  handcuffed: boolean;
  challengeUsed: boolean;
  roundScores: number[];
  total: number;
}

export type V11Event =
  | {
      readonly kind: 'place';
      readonly seq: number;
      readonly playerId: string;
      readonly card: V11Card;
      /** 自分の手元なら null、渡したならその相手。 */
      readonly toId: string | null;
      /** discarded: 渡せる相手がいないので捨てた(★なし)。 */
      readonly result: 'safe' | 'out' | 'given' | 'discarded';
      /** アウトのとき、かぶった札(手札か手元)。 */
      readonly clashWith: 'hand' | 'kept' | null;
      /** 渡したときの山分けの値(各自)。 */
      readonly share: number;
      /** アウトで失った★。 */
      readonly lostYears: number;
    }
  | { readonly kind: 'stop'; readonly seq: number; readonly playerId: string; readonly reason: V11StopReason }
  | {
      readonly kind: 'challenge';
      readonly seq: number;
      readonly playerId: string;
      readonly guess: readonly number[] | null;
      readonly matches: number;
      readonly success: boolean;
      readonly hand: readonly V11Card[];
    };

export type V11Phase = 'round_active' | 'round_end' | 'game_end';

export interface V11RoundSummaryRow {
  readonly playerId: string;
  readonly status: V11Status;
  readonly kept: readonly V11KeptCard[];
  readonly tokens: number;
  /** その回戦の★(素点)。 */
  readonly years: number;
  /** 倍率(3回戦は2)と、倍率をかけた★(合計に足す値)。 */
  readonly multiplier: number;
  readonly weightedYears: number;
  readonly total: number;
  readonly hand: readonly V11Card[];
  readonly handcuffed: boolean;
}

export interface V11RoundSummary {
  readonly roundNo: number;
  readonly players: readonly V11RoundSummaryRow[];
  readonly burned: readonly V11Card[];
}

export interface GameStateV11 {
  readonly rulesVersion: typeof V11_RULES_VERSION;
  readonly playerOrder: readonly string[];
  readonly players: Record<string, V11PlayerState>;
  phase: V11Phase;
  roundNo: number;
  deck: V11Card[];
  burned: V11Card[];
  /** アウトで失った札(全員に見える)。 */
  discard: V11Card[];
  currentTurnId: string | null;
  /** 手番の人が引いて、まだ置いていない札(全員に見える)。 */
  pendingCard: V11Card | null;
  challengeQueue: string[];
  events: V11Event[];
  eventSeq: number;
  lastRoundSummary: V11RoundSummary | null;
  roundResultReadyIds: string[];
  nextGameReadyIds: string[];
  winnerIds: string[] | null;
}

export type V11Result = { ok: true } | { ok: false; code: string; message: string };

function fail(code: string, message: string): V11Result {
  return { ok: false, code, message };
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

/** 手元の札1枚の★(自分で置いた札は★、渡された札は山分けの値)。 */
export function v11KeptValue(k: V11KeptCard): number {
  return k.fromId === null ? k.card.stars : v11ShareOf(k.card.stars);
}

/** この回戦の★(アウトなら0)。 */
export function v11RoundYears(p: V11PlayerState): number {
  if (p.status === 'out') return 0;
  return p.tokens + p.kept.reduce((s, k) => s + v11KeptValue(k), 0);
}

export function createGameStateV11(playerIds: readonly string[], rng: Rng): GameStateV11 {
  if (playerIds.length < V11_MIN_PLAYERS || playerIds.length > V11_MAX_PLAYERS) {
    throw new Error(`ver11 は ${V11_MIN_PLAYERS}〜${V11_MAX_PLAYERS} 人で遊びます`);
  }
  const players: Record<string, V11PlayerState> = {};
  for (const id of playerIds) {
    players[id] = { playerId: id, hand: [], kept: [], tokens: 0, status: 'active', handcuffed: true, challengeUsed: false, roundScores: [], total: 0 };
  }
  const state: GameStateV11 = {
    rulesVersion: V11_RULES_VERSION,
    playerOrder: [...playerIds],
    players,
    phase: 'round_active',
    roundNo: 0,
    deck: [],
    burned: [],
    discard: [],
    currentTurnId: null,
    pendingCard: null,
    challengeQueue: [],
    events: [],
    eventSeq: 0,
    lastRoundSummary: null,
    roundResultReadyIds: [],
    nextGameReadyIds: [],
    winnerIds: null,
  };
  startRound(state, rng);
  return state;
}

function startRound(state: GameStateV11, rng: Rng): void {
  state.roundNo += 1;
  state.phase = 'round_active';
  state.deck = shuffle(buildV10Deck(), rng);
  state.burned = state.deck.splice(state.deck.length - V10_BURN, V10_BURN);
  state.discard = [];
  state.events = [];
  state.challengeQueue = [];
  state.pendingCard = null;
  state.roundResultReadyIds = [];
  for (const id of state.playerOrder) {
    const p = state.players[id]!;
    p.hand = [];
    p.kept = [];
    p.tokens = 0;
    p.status = 'active';
    p.challengeUsed = false;
  }
  for (let k = 0; k < V10_HAND_SIZE; k++) {
    for (const id of state.playerOrder) state.players[id]!.hand.push(state.deck.pop()!);
  }
  // 手札は昇順に並べず、配られた順のまま(2026-12-22 オーナー決定)。
  state.currentTurnId = state.playerOrder[(state.roundNo - 1) % state.playerOrder.length]!;
}

function activeIds(state: GameStateV11): string[] {
  return state.playerOrder.filter((id) => state.players[id]!.status === 'active');
}

export function v11ChallengerId(state: GameStateV11): string | null {
  return state.phase === 'round_active' ? (state.challengeQueue[0] ?? null) : null;
}

/** いま手番で動ける人(言い当て待ちの間は null)。 */
export function v11TurnPlayerId(state: GameStateV11): string | null {
  return state.phase === 'round_active' && state.challengeQueue.length === 0 ? state.currentTurnId : null;
}

/** その人の手札か手元に、その数字があるか。 */
export function v11Has(p: V11PlayerState, number: number): boolean {
  return p.hand.some((c) => c.number === number) || p.kept.some((k) => k.card.number === number);
}

/** 引いた札を渡せる相手(まだ残っている他人で、手札にも手元にも同じ数字が無い人)。 */
export function v11GiveTargets(state: GameStateV11, giverId: string, card: V11Card): string[] {
  return state.playerOrder.filter((id) => id !== giverId && state.players[id]!.status === 'active' && !v11Has(state.players[id]!, card.number));
}

function checkTurn(state: GameStateV11, playerId: string): V11Result | null {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'いまは手番ではありません');
  if (state.challengeQueue.length > 0) return fail('CHALLENGE_PENDING', '言い当ての答えを待っています');
  if (state.currentTurnId !== playerId) return fail('NOT_YOUR_TURN', 'あなたの手番ではありません');
  return null;
}

function markStopped(state: GameStateV11, playerId: string, reason: V11StopReason): void {
  state.players[playerId]!.status = 'stopped';
  state.events.push({ kind: 'stop', seq: ++state.eventSeq, playerId, reason });
}

/** 手番を進める。山札が尽きたら残っている人は全員確定。全員終わったら回戦終了。 */
function afterAction(state: GameStateV11, actorId: string): void {
  if (state.deck.length === 0) {
    for (const id of activeIds(state)) markStopped(state, id, 'deckOut');
  }
  const n = state.playerOrder.length;
  const from = state.playerOrder.indexOf(actorId);
  state.currentTurnId = null;
  for (let k = 1; k <= n; k++) {
    const id = state.playerOrder[(from + k) % n]!;
    if (state.players[id]!.status === 'active') {
      state.currentTurnId = id;
      break;
    }
  }
  maybeEndRound(state);
}

function maybeEndRound(state: GameStateV11): void {
  if (state.challengeQueue.length > 0 || activeIds(state).length > 0) return;
  endRound(state);
}

/** 止める: 手元の★が確定。 */
export function stopV11(state: GameStateV11, playerId: string): V11Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  if (state.pendingCard !== null) return fail('MUST_PLACE', '引いた札を置いてください');
  markStopped(state, playerId, 'self');
  afterAction(state, playerId);
  return { ok: true };
}

/** 山札から1枚引く(引いた札は置くまで pendingCard)。 */
export function drawV11(state: GameStateV11, playerId: string): V11Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  if (state.pendingCard !== null) return fail('MUST_PLACE', '引いた札を置いてください');
  const card = state.deck.pop();
  if (card === undefined) return fail('DECK_EMPTY', '山札がありません');
  state.pendingCard = card;
  return { ok: true };
}

/** 引いた札を置く。toId=null なら自分の手元、それ以外はその人に渡して山分け。 */
export function placeV11(state: GameStateV11, playerId: string, toId: string | null): V11Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  const card = state.pendingCard;
  if (card === null) return fail('NO_CARD', '先に山札から1枚引いてください');
  const me = state.players[playerId]!;
  if (toId !== null) {
    if (!v11GiveTargets(state, playerId, card).includes(toId)) return fail('INVALID_TARGET', 'その人には渡せません');
    const share = v11ShareOf(card.stars);
    state.players[toId]!.kept.push({ card, fromId: playerId });
    me.tokens += share;
    state.pendingCard = null;
    state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card, toId, result: 'given', clashWith: null, share, lostYears: 0 });
    afterAction(state, playerId);
    return { ok: true };
  }
  const inHand = me.hand.some((c) => c.number === card.number);
  const inKept = me.kept.some((k) => k.card.number === card.number);
  let lostYears = 0;
  if (inHand || inKept) {
    lostYears = v11RoundYears(me);
    state.discard.push(card, ...me.kept.map((k) => k.card));
    me.kept = [];
    me.tokens = 0;
    me.status = 'out';
  } else {
    me.kept.push({ card, fromId: null });
  }
  state.pendingCard = null;
  state.events.push({
    kind: 'place',
    seq: ++state.eventSeq,
    playerId,
    card,
    toId: null,
    result: me.status === 'out' ? 'out' : 'safe',
    clashWith: inHand ? 'hand' : inKept ? 'kept' : null,
    share: 0,
    lostYears,
  });
  if (me.status === 'out' && me.handcuffed && !me.challengeUsed) state.challengeQueue.push(playerId);
  afterAction(state, playerId);
  return { ok: true };
}

/** 捨てる: いつでも選べる。★は何ももらえず、札は全員に見える捨て札へ。 */
export function discardV11(state: GameStateV11, playerId: string): V11Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  const card = state.pendingCard;
  if (card === null) return fail('NO_CARD', '先に山札から1枚引いてください');
  state.discard.push(card);
  state.pendingCard = null;
  state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card, toId: null, result: 'discarded', clashWith: null, share: 0, lostYears: 0 });
  afterAction(state, playerId);
  return { ok: true };
}

/** 言い当て(アウトした人だけ)。guess=null はパス。3つのうち2つ以上合えば手錠が外れる。 */
export function challengeV11(state: GameStateV11, playerId: string, guess: readonly number[] | null): V11Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_active' || state.challengeQueue[0] !== playerId) return fail('NO_CHALLENGE', 'いまは言い当てのチャンスではありません');
  const p = state.players[playerId]!;
  let sorted: number[] | null = null;
  if (guess !== null) {
    if (!Array.isArray(guess) || guess.length !== p.hand.length || !guess.every((n) => Number.isInteger(n) && n >= V10_MIN_NUMBER && n <= V10_MAX_NUMBER)) {
      return fail('INVALID_GUESS', `${V10_MIN_NUMBER}〜${V10_MAX_NUMBER}の数字を${p.hand.length}つ選んでください`);
    }
    sorted = [...guess].sort((a, b) => a - b);
  }
  const matches = sorted === null ? 0 : v10GuessMatches(p.hand.map((c) => c.number), sorted);
  const success = matches >= V10_GUESS_MATCHES_TO_UNCUFF;
  if (success) p.handcuffed = false;
  p.challengeUsed = true;
  state.challengeQueue.shift();
  state.events.push({ kind: 'challenge', seq: ++state.eventSeq, playerId, guess: sorted, matches, success, hand: [...p.hand] });
  maybeEndRound(state);
  return { ok: true };
}

function endRound(state: GameStateV11): void {
  const rows: V11RoundSummaryRow[] = state.playerOrder.map((id) => {
    const p = state.players[id]!;
    const years = v11RoundYears(p);
    const multiplier = v11RoundMultiplier(state.roundNo);
    const weightedYears = years * multiplier;
    // roundScores は素点、total は倍率をかけた合計。
    p.roundScores.push(years);
    p.total += weightedYears;
    return { playerId: id, status: p.status, kept: p.kept, tokens: p.tokens, years, multiplier, weightedYears, total: p.total, hand: p.hand, handcuffed: p.handcuffed };
  });
  state.lastRoundSummary = { roundNo: state.roundNo, players: rows, burned: state.burned };
  state.phase = 'round_end';
  state.currentTurnId = null;
  state.roundResultReadyIds = [];
}

export function v11FinalScore(p: V11PlayerState): number {
  return p.total + (p.handcuffed ? 0 : V11_UNCUFFED_BONUS);
}

export function v11Winners(state: GameStateV11): string[] {
  const best = Math.max(...state.playerOrder.map((id) => v11FinalScore(state.players[id]!)));
  return state.playerOrder.filter((id) => v11FinalScore(state.players[id]!) === best);
}

export function markRoundResultReadV11(state: GameStateV11, playerId: string): V11Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (!state.roundResultReadyIds.includes(playerId)) state.roundResultReadyIds.push(playerId);
  return { ok: true };
}

export function advanceFromRoundEndV11(state: GameStateV11, rng: Rng): V11Result {
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (state.roundNo >= V11_TOTAL_ROUNDS) {
    state.phase = 'game_end';
    state.winnerIds = v11Winners(state);
    state.nextGameReadyIds = [];
    return { ok: true };
  }
  startRound(state, rng);
  return { ok: true };
}

export function markReadyForNextGameV11(state: GameStateV11, playerId: string): V11Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'game_end') return fail('INVALID_PHASE', 'まだゲームは終わっていません');
  if (!state.nextGameReadyIds.includes(playerId)) state.nextGameReadyIds.push(playerId);
  return { ok: true };
}
