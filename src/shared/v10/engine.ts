/**
 * ver10(公開ババ抜き)のルール。純粋TS、DOM非依存。GameStateV10 を直接書き換える関数群。
 * ルール全文はオーナー案(2026-12-21 時点の最新)。
 *
 * - カード53枚。グループ1(1〜6 各2枚 ★1)・グループ2(7〜10 各3枚 ★2)・グループ3(11〜13 各5枚 ★3)・グループ4(14〜15 各7枚 ★4)。
 *   各グループの2枚(3・5 / 8・10 / 11・13 / 14・15 の1枚ずつ)は★が1つ多い上乗せ札。
 * - 3回戦。回戦の始めに53枚を混ぜ、5枚を見ずに除いて、各自に3枚。手札は本人だけ見えない。いつも昇順。
 * - 手番は1人ずつ(スタートは回戦ごとに1人ずつずれる)。残っている人は「止める」か「抜く」。
 *   抜く: 残っている他人の手札から1枚。自分の手札か手元に同じ数字があればアウト(手元を全部失う)、なければ手元に置く(★が点)。
 *   どちらでも、抜いた人が山札から1枚引いて、抜かれた人の手札の昇順の位置に入れる。
 * - 残り1人になったら自動で止まる。山札が尽きたら残っている人は全員止まる。
 * - アウトした時だけ、手錠が付いている人は手札3枚の数字を1回だけ言い当てられる(パス可・外れても罰なし)。3つのうち2つ以上合えば手錠が外れる(ずっと)。
 *   (2026-12-22 オーナー決定。それまでは止めた時にもチャンスがあり、3つとも当てる必要があった)
 * - ゲーム終了時、手錠が外れている人は3回戦の★合計が2倍。一番多い人が勝ち(同点は同時優勝)。
 */

import type { Rng } from '../types.js';

export const V10_RULES_VERSION = 10;
export const V10_TOTAL_ROUNDS = 3;
export const V10_HAND_SIZE = 3;
/** 回戦の始めに見ずに除く枚数。 */
export const V10_BURN = 5;
export const V10_MIN_PLAYERS = 2;
export const V10_MAX_PLAYERS = 6;
export const V10_MIN_NUMBER = 1;
export const V10_MAX_NUMBER = 15;
/** 手錠が外れるのに必要な当たりの数(3枚のうち)。 */
export const V10_GUESS_MATCHES_TO_UNCUFF = 2;

/** 言い当てた数字のうち手札と合った数(重複する数字は個数で数える)。 */
export function v10GuessMatches(hand: readonly number[], guess: readonly number[]): number {
  const left = [...hand];
  let hits = 0;
  for (const n of guess) {
    const i = left.indexOf(n);
    if (i >= 0) {
      left.splice(i, 1);
      hits++;
    }
  }
  return hits;
}

/** 手錠を外した人の倍率。 */
export const V10_UNCUFFED_MULTIPLIER = 2;

export interface V10Group {
  readonly group: 1 | 2 | 3 | 4;
  readonly from: number;
  readonly to: number;
  readonly copies: number;
  readonly stars: number;
  /** 上乗せ札(★+1)が1枚ずつある数字。 */
  readonly bonusNumbers: readonly number[];
}

export const V10_GROUPS: readonly V10Group[] = [
  { group: 1, from: 1, to: 6, copies: 2, stars: 1, bonusNumbers: [3, 5] },
  { group: 2, from: 7, to: 10, copies: 3, stars: 2, bonusNumbers: [8, 10] },
  { group: 3, from: 11, to: 13, copies: 5, stars: 3, bonusNumbers: [11, 13] },
  { group: 4, from: 14, to: 15, copies: 7, stars: 4, bonusNumbers: [14, 15] },
];

export function v10GroupOf(number: number): V10Group {
  const g = V10_GROUPS.find((x) => number >= x.from && number <= x.to);
  if (g === undefined) throw new Error(`ver10 に ${number} の札はありません`);
  return g;
}

/** その数字の札が山全体に何枚あるか。 */
export function v10CopiesOf(number: number): number {
  return v10GroupOf(number).copies;
}

export interface V10Card {
  readonly id: number;
  readonly number: number;
  readonly stars: number;
  /** 上乗せ札(★が1つ多い)か。 */
  readonly bonus: boolean;
  readonly group: 1 | 2 | 3 | 4;
}

/** 53枚の山(並びはまだ混ぜていない)。 */
export function buildV10Deck(): V10Card[] {
  const cards: V10Card[] = [];
  for (const g of V10_GROUPS) {
    for (let n = g.from; n <= g.to; n++) {
      for (let k = 0; k < g.copies; k++) {
        const bonus = k === 0 && g.bonusNumbers.includes(n);
        cards.push({ id: cards.length, number: n, stars: g.stars + (bonus ? 1 : 0), bonus, group: g.group });
      }
    }
  }
  return cards;
}

export type V10Status = 'active' | 'stopped' | 'out';

/** 止まった理由: 自分で / 残り1人になった / 山札が尽きた。 */
export type V10StopReason = 'self' | 'lastOne' | 'deckOut';

export interface V10PlayerState {
  readonly playerId: string;
  /** 手札(いつも昇順。本人には見えない)。 */
  hand: V10Card[];
  /** この回戦でセーフで置いた札。 */
  kept: V10Card[];
  status: V10Status;
  handcuffed: boolean;
  /** この回戦で言い当てのチャンスをもう使ったか(アウトしたときの1回だけ)。 */
  challengeUsed: boolean;
  roundScores: number[];
  total: number;
}

/** 回戦中の出来事(全員に公開。ただし補充札は抜かれた本人には view で隠す)。 */
export type V10Event =
  | {
      readonly kind: 'draw';
      readonly seq: number;
      readonly drawerId: string;
      readonly targetId: string;
      /** 抜いた位置(抜かれた人の手札の、抜く前の並びで左=0)。 */
      readonly fromIndex: number;
      readonly card: V10Card;
      readonly result: 'safe' | 'out';
      /** アウトのとき、かぶった札(手札か手元)。 */
      readonly clashWith: 'hand' | 'kept' | null;
      /** 補充した札(山札が空なら null)と、入った位置(補充後の並びで左=0)。 */
      readonly refill: V10Card | null;
      readonly refillIndex: number | null;
      /** アウトで失った手元の札。 */
      readonly lost: readonly V10Card[];
      /** アウトを宣言した人(抜く本人には自分の手札が見えないので、抜かれた人が宣言する)。セーフなら null。 */
      readonly declaredBy: string | null;
    }
  | { readonly kind: 'stop'; readonly seq: number; readonly playerId: string; readonly reason: V10StopReason }
  | {
      readonly kind: 'challenge';
      readonly seq: number;
      readonly playerId: string;
      /** パスなら null。 */
      readonly guess: readonly number[] | null;
      /** 手札と合った数(重複は個数で数える)。 */
      readonly matches: number;
      readonly success: boolean;
      /** 言い当てのあとにオープンした手札(当たり・外れ・パスのどれでも)。 */
      readonly hand: readonly V10Card[];
    };

export type V10Phase = 'round_active' | 'round_end' | 'game_end';

export interface V10RoundSummaryRow {
  readonly playerId: string;
  readonly status: V10Status;
  readonly kept: readonly V10Card[];
  readonly years: number;
  readonly total: number;
  /** 回戦の終わりの手札(全員に公開)。 */
  readonly hand: readonly V10Card[];
  readonly handcuffed: boolean;
}

export interface V10RoundSummary {
  readonly roundNo: number;
  readonly players: readonly V10RoundSummaryRow[];
  /** 見ずに除いた5枚(回戦が終わったので公開)。 */
  readonly burned: readonly V10Card[];
}

export interface GameStateV10 {
  readonly rulesVersion: typeof V10_RULES_VERSION;
  readonly playerOrder: readonly string[];
  readonly players: Record<string, V10PlayerState>;
  phase: V10Phase;
  roundNo: number;
  /** 山札(末尾から引く)。 */
  deck: V10Card[];
  /** 見ずに除いた札。 */
  burned: V10Card[];
  /** アウトで捨てた札(抜いた札と失った手元)。全員に見える。 */
  discard: V10Card[];
  /** 手番の人(言い当て待ちの間もそのまま)。round_active 以外は null。 */
  currentTurnId: string | null;
  /** 言い当てのチャンス待ちの人(先頭から順に)。空でなければ手番より先に処理する。 */
  challengeQueue: string[];
  /** この回戦の出来事。 */
  events: V10Event[];
  eventSeq: number;
  lastRoundSummary: V10RoundSummary | null;
  roundResultReadyIds: string[];
  nextGameReadyIds: string[];
  winnerIds: string[] | null;
}

export type V10Result = { ok: true } | { ok: false; code: string; message: string };

function fail(code: string, message: string): V10Result {
  return { ok: false, code, message };
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

function byNumber(a: V10Card, b: V10Card): number {
  return a.number - b.number || a.id - b.id;
}

/** 昇順を崩さない差し込み位置(同じ数字の後ろ)。 */
function insertSorted(hand: V10Card[], card: V10Card): number {
  let i = 0;
  while (i < hand.length && hand[i]!.number <= card.number) i++;
  hand.splice(i, 0, card);
  return i;
}

export function createGameStateV10(playerIds: readonly string[], rng: Rng): GameStateV10 {
  if (playerIds.length < V10_MIN_PLAYERS || playerIds.length > V10_MAX_PLAYERS) {
    throw new Error(`ver10 は ${V10_MIN_PLAYERS}〜${V10_MAX_PLAYERS} 人で遊びます`);
  }
  const players: Record<string, V10PlayerState> = {};
  for (const id of playerIds) {
    players[id] = { playerId: id, hand: [], kept: [], status: 'active', handcuffed: true, challengeUsed: false, roundScores: [], total: 0 };
  }
  const state: GameStateV10 = {
    rulesVersion: V10_RULES_VERSION,
    playerOrder: [...playerIds],
    players,
    phase: 'round_active',
    roundNo: 0,
    deck: [],
    burned: [],
    discard: [],
    currentTurnId: null,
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

function startRound(state: GameStateV10, rng: Rng): void {
  state.roundNo += 1;
  state.phase = 'round_active';
  state.deck = shuffle(buildV10Deck(), rng);
  state.burned = state.deck.splice(state.deck.length - V10_BURN, V10_BURN);
  state.discard = [];
  state.events = [];
  state.challengeQueue = [];
  state.roundResultReadyIds = [];
  for (const id of state.playerOrder) {
    const p = state.players[id]!;
    p.hand = [];
    p.kept = [];
    p.status = 'active';
    p.challengeUsed = false;
  }
  for (let k = 0; k < V10_HAND_SIZE; k++) {
    for (const id of state.playerOrder) state.players[id]!.hand.push(state.deck.pop()!);
  }
  for (const id of state.playerOrder) state.players[id]!.hand.sort(byNumber);
  // 1回戦は1番目の席、2回戦は2番目の席…から(人数を超えたら1番目に戻る)。
  state.currentTurnId = state.playerOrder[(state.roundNo - 1) % state.playerOrder.length]!;
}

function activeIds(state: GameStateV10): string[] {
  return state.playerOrder.filter((id) => state.players[id]!.status === 'active');
}

/** 言い当て待ちの人(いなければ null)。 */
export function v10ChallengerId(state: GameStateV10): string | null {
  return state.phase === 'round_active' ? (state.challengeQueue[0] ?? null) : null;
}

/** いま手番で「止める/抜く」を選べる人(言い当て待ちの間は null)。 */
export function v10TurnPlayerId(state: GameStateV10): string | null {
  return state.phase === 'round_active' && state.challengeQueue.length === 0 ? state.currentTurnId : null;
}

/** その人の手札から抜けるか(残っている他人)。 */
export function v10CanDrawFrom(state: GameStateV10, drawerId: string, targetId: string): boolean {
  return targetId !== drawerId && state.players[targetId]?.status === 'active';
}

function markStopped(state: GameStateV10, playerId: string, reason: V10StopReason): void {
  const p = state.players[playerId]!;
  p.status = 'stopped';
  state.events.push({ kind: 'stop', seq: ++state.eventSeq, playerId, reason });
  // 手錠チャレンジはアウトの人だけ(2026-12-22 オーナー決定)。止めた人にはチャンスなし。
}

function queueChallenge(state: GameStateV10, playerId: string): void {
  const p = state.players[playerId]!;
  if (p.handcuffed && !p.challengeUsed && !state.challengeQueue.includes(playerId)) state.challengeQueue.push(playerId);
}

/** 自動で止まる処理(残り1人・山札切れ)をして、次の手番の人を決める。全員終わっていたら回戦終了。 */
function afterAction(state: GameStateV10, actorId: string): void {
  const active = activeIds(state);
  if (active.length > 0 && state.deck.length === 0) {
    for (const id of active) markStopped(state, id, 'deckOut');
  } else if (active.length === 1) {
    markStopped(state, active[0]!, 'lastOne');
  }
  const stillActive = activeIds(state);
  if (stillActive.length === 0) {
    state.currentTurnId = null;
  } else {
    // 時計回りに、次の残っている人。
    const n = state.playerOrder.length;
    const from = state.playerOrder.indexOf(actorId);
    for (let k = 1; k <= n; k++) {
      const id = state.playerOrder[(from + k) % n]!;
      if (state.players[id]!.status === 'active') {
        state.currentTurnId = id;
        break;
      }
    }
  }
  maybeEndRound(state);
}

function maybeEndRound(state: GameStateV10): void {
  if (state.challengeQueue.length > 0 || activeIds(state).length > 0) return;
  endRound(state);
}

function checkTurn(state: GameStateV10, playerId: string): V10Result | null {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'いまは手番ではありません');
  if (state.challengeQueue.length > 0) return fail('CHALLENGE_PENDING', '言い当ての答えを待っています');
  if (state.currentTurnId !== playerId) return fail('NOT_YOUR_TURN', 'あなたの手番ではありません');
  return null;
}

/** 止める: 手元が確定し、その回はおしまい。 */
export function stopV10(state: GameStateV10, playerId: string): V10Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  markStopped(state, playerId, 'self');
  afterAction(state, playerId);
  return { ok: true };
}

/** 抜く: targetId の手札の index 番目(左=小さい方から0)を抜く。 */
export function drawV10(state: GameStateV10, playerId: string, targetId: string, index: number): V10Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  if (!v10CanDrawFrom(state, playerId, targetId)) return fail('INVALID_TARGET', 'その人の手札からは抜けません');
  const target = state.players[targetId]!;
  if (!Number.isInteger(index) || index < 0 || index >= target.hand.length) return fail('INVALID_CARD', 'その札は抜けません');
  const me = state.players[playerId]!;
  const [card] = target.hand.splice(index, 1) as [V10Card];
  const inHand = me.hand.some((c) => c.number === card.number);
  const inKept = me.kept.some((c) => c.number === card.number);
  let lost: V10Card[] = [];
  if (inHand || inKept) {
    lost = me.kept;
    me.kept = [];
    state.discard.push(card, ...lost);
    me.status = 'out';
  } else {
    me.kept.push(card);
  }
  const refill = state.deck.pop() ?? null;
  const refillIndex = refill === null ? null : insertSorted(target.hand, refill);
  state.events.push({
    kind: 'draw',
    seq: ++state.eventSeq,
    drawerId: playerId,
    targetId,
    fromIndex: index,
    card,
    result: me.status === 'out' ? 'out' : 'safe',
    clashWith: inHand ? 'hand' : inKept ? 'kept' : null,
    refill,
    refillIndex,
    lost,
    declaredBy: me.status === 'out' ? targetId : null,
  });
  // 言い当てのチャンスはアウトの時だけ(セーフならそのまま次の人の手番)。
  if (me.status === 'out') queueChallenge(state, playerId);
  afterAction(state, playerId);
  return { ok: true };
}

/** 言い当て: 手札3枚の数字(順不同で受け取り、昇順で比べる)。guess=null はパス。 */
export function challengeV10(state: GameStateV10, playerId: string, guess: readonly number[] | null): V10Result {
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

function roundYearsOf(p: V10PlayerState): number {
  return p.status === 'out' ? 0 : p.kept.reduce((s, c) => s + c.stars, 0);
}

function endRound(state: GameStateV10): void {
  const rows: V10RoundSummaryRow[] = state.playerOrder.map((id) => {
    const p = state.players[id]!;
    const years = roundYearsOf(p);
    p.roundScores.push(years);
    p.total += years;
    return { playerId: id, status: p.status, kept: p.kept, years, total: p.total, hand: p.hand, handcuffed: p.handcuffed };
  });
  state.lastRoundSummary = { roundNo: state.roundNo, players: rows, burned: state.burned };
  state.phase = 'round_end';
  state.currentTurnId = null;
  state.roundResultReadyIds = [];
}

/** ゲーム終了時の得点(手錠が外れていれば2倍)。 */
export function v10FinalScore(p: V10PlayerState): number {
  return p.total * (p.handcuffed ? 1 : V10_UNCUFFED_MULTIPLIER);
}

export function v10Winners(state: GameStateV10): string[] {
  const best = Math.max(...state.playerOrder.map((id) => v10FinalScore(state.players[id]!)));
  return state.playerOrder.filter((id) => v10FinalScore(state.players[id]!) === best);
}

export function markRoundResultReadV10(state: GameStateV10, playerId: string): V10Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (!state.roundResultReadyIds.includes(playerId)) state.roundResultReadyIds.push(playerId);
  return { ok: true };
}

/** 回戦の結果から次へ(3回戦の後は結果発表)。 */
export function advanceFromRoundEndV10(state: GameStateV10, rng: Rng): V10Result {
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (state.roundNo >= V10_TOTAL_ROUNDS) {
    state.phase = 'game_end';
    state.winnerIds = v10Winners(state);
    state.nextGameReadyIds = [];
    return { ok: true };
  }
  startRound(state, rng);
  return { ok: true };
}

export function markReadyForNextGameV10(state: GameStateV10, playerId: string): V10Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'game_end') return fail('INVALID_PHASE', 'まだゲームは終わっていません');
  if (!state.nextGameReadyIds.includes(playerId)) state.nextGameReadyIds.push(playerId);
  return { ok: true };
}
