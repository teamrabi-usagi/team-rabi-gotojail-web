/**
 * ver12(3つの山札)のルール。純粋TS、DOM非依存。GameStateV12 を直接書き換える関数群。ルール全文は 2026-12-25 時点のオーナー案。
 *
 * - 山札は3つ: 軽い山(1〜6 各3枚、自分に置くと★2)・ふつうの山(7〜11 各4枚、★3)・重い山(12〜15 各6枚、★4)。計62枚。
 *   看守札3枚(①罪の上乗せ ②罪の交換 ③脱獄の企て)を各山に1枚ずつ混ぜる(どの山にどれかは回戦ごとにシャッフル)。
 * - 回戦の準備: 各山から1枚ずつ配って手札3枚(本人には見えない。並べ替えない)。
 *   全員、好きな山から1枚「自分だけ知っている札」を取る(★にも手札にも数えない)。そのあと看守札を混ぜる。
 * - 手番(時計回り、スタートは回戦ごとに交代): 「止める」か「好きな山から1枚引く」。引いた札は次の3つから選ぶ。
 *   1. 自分の場に置く: 山の★。自分の手札か自分の場(渡された札も)と同じ数字ならアウト。
 *   2. 山分け: 他の人の場に横向きに置く。渡された人も渡した人も★1(渡した人はトークン)。
 *      相手の手札か場と同じ数字を渡したら、渡した人が特殊アウト。渡された枚数の差は1枚まで(まだ続けている人、本人を除く)。
 *   3. 捨てる(表向き)。
 * - 看守札を引いたら、その手番は看守のイベントで終わる(対象はまだ止めていない・アウトしていない人)。
 *   ① 罪の上乗せ: 場に札がある人は、1枚払って参加できる。好きな山から1枚引き、表にする(自分の場に置く)か捨てるかを選ぶ。
 *      表にしてアウトにならなければ、その札の★に加えて★2。
 *   ② 罪の交換: 全員、場の★が一番低い札を1枚捨て、好きな山から1枚引いて中身を見ずに自分の場に置く(同じ数字ならアウト)。
 *   ③ 脱獄の企て: 手錠付きで場に札がある人は、1枚払って参加できる。手札の数字を2つ当てれば手錠が外れる。
 * - アウト: その回戦の★を全部失う。アウトした人(手錠付き)だけ、手札の数字を2つ当てれば手錠が外れる。外れても罰なし。
 * - 全員が止めるかアウトしたら回戦終了。山札が全部尽きても終了。3回戦、3回戦だけ★×2。
 *   最終点＝1回戦＋2回戦＋3回戦×2＋(手錠が外れていれば★7、倍にしない)。一番多い人が勝ち。3〜6人。
 *
 * 仮決め(Web版): 払う札は場で★が一番低い札(自動)。看守のイベント中に引いた看守札はそのまま捨てて引き直す。
 * 自分だけ知っている札は看守札を混ぜる前に取る。看守のイベントの結果は全員が決め終わってからまとめて見せる。
 * 言い当ては2つの数字を選ぶ(同じ数字は個数で数える)。
 */

import type { Rng } from '../types.js';

export const V12_RULES_VERSION = 12;
export const V12_TOTAL_ROUNDS = 3;
export const V12_MIN_PLAYERS = 3;
export const V12_MAX_PLAYERS = 6;
export const V12_UNCUFFED_BONUS = 7;
export const V12_FINAL_ROUND_MULTIPLIER = 2;
/** 山分けで、渡された人・渡した人がそれぞれもらう★。 */
export const V12_SHARE = 1;
/** ①罪の上乗せで、表にしてアウトにならなかったときに足す★。 */
export const V12_ADD_BONUS = 2;
/** 言い当てで当てる数字の数。 */
export const V12_GUESS_SIZE = 2;
export const V12_MIN_NUMBER = 1;
export const V12_MAX_NUMBER = 15;

export type V12DeckId = 'light' | 'normal' | 'heavy';
export const V12_DECK_IDS: readonly V12DeckId[] = ['light', 'normal', 'heavy'];

export interface V12DeckSpec {
  readonly id: V12DeckId;
  readonly label: string;
  readonly from: number;
  readonly to: number;
  readonly copies: number;
  readonly stars: number;
}

export const V12_DECKS: readonly V12DeckSpec[] = [
  { id: 'light', label: '軽い山', from: 1, to: 6, copies: 3, stars: 2 },
  { id: 'normal', label: 'ふつうの山', from: 7, to: 11, copies: 4, stars: 3 },
  { id: 'heavy', label: '重い山', from: 12, to: 15, copies: 6, stars: 4 },
];

export function v12DeckSpec(id: V12DeckId): V12DeckSpec {
  return V12_DECKS.find((d) => d.id === id)!;
}

export function v12DeckOfNumber(n: number): V12DeckSpec {
  const d = V12_DECKS.find((x) => n >= x.from && n <= x.to);
  if (d === undefined) throw new Error(`ver12 に ${n} の札はありません`);
  return d;
}

export function isV12DeckId(v: unknown): v is V12DeckId {
  return v === 'light' || v === 'normal' || v === 'heavy';
}

export type V12GuardKind = 'add' | 'swap' | 'escape';
export const V12_GUARD_LABELS: Readonly<Record<V12GuardKind, string>> = {
  add: '① 罪の上乗せ',
  swap: '② 罪の交換',
  escape: '③ 脱獄の企て',
};

export interface V12Card {
  readonly id: number;
  readonly deck: V12DeckId;
  /** 看守札は 0。 */
  readonly number: number;
  /** 自分の場に置いたときの★(看守札は 0)。 */
  readonly stars: number;
  readonly guard: V12GuardKind | null;
}

export interface V12FieldCard {
  readonly card: V12Card;
  /** 自分で置いた札は null、渡された札は渡した人。 */
  readonly fromId: string | null;
  /** ①罪の上乗せで足された★。 */
  readonly bonus: number;
}

export type V12Status = 'active' | 'stopped' | 'out';

export interface V12PlayerState {
  readonly playerId: string;
  /** 手札(配られた順。本人には見えない)。 */
  hand: V12Card[];
  /** 自分だけ知っている札(本人にだけ見える)。 */
  secret: V12Card | null;
  field: V12FieldCard[];
  /** 山分けでもらった★トークン。 */
  tokens: number;
  /** この回戦で渡された枚数(払って減っても戻らない)。 */
  received: number;
  status: V12Status;
  handcuffed: boolean;
  challengeUsed: boolean;
  roundScores: number[];
  total: number;
}

export type V12OutCause = 'hand' | 'field' | 'special';

export type V12Event =
  | {
      readonly kind: 'place';
      readonly seq: number;
      readonly playerId: string;
      readonly card: V12Card;
      readonly toId: string | null;
      readonly result: 'safe' | 'out' | 'given' | 'specialOut' | 'discarded';
      readonly cause: V12OutCause | null;
      readonly lostYears: number;
    }
  | { readonly kind: 'stop'; readonly seq: number; readonly playerId: string; readonly reason: 'self' | 'deckOut' }
  | { readonly kind: 'guard'; readonly seq: number; readonly record: V12GuardRecord }
  | {
      readonly kind: 'challenge';
      readonly seq: number;
      readonly playerId: string;
      readonly guess: readonly number[] | null;
      readonly success: boolean;
      readonly hand: readonly V12Card[];
    };

/** 看守のイベントでの1人ぶんの結果(全員が決め終わってから公開)。 */
export interface V12GuardResult {
  readonly playerId: string;
  readonly joined: boolean;
  readonly paid: V12Card | null;
  readonly deck: V12DeckId | null;
  readonly drawn: V12Card | null;
  /** add: 表にしたか。 */
  readonly kept: boolean | null;
  /** escape: 言った数字。 */
  readonly guess: readonly number[] | null;
  readonly outcome: 'pass' | 'safe' | 'out' | 'discarded' | 'escaped' | 'failed' | 'nothing';
  readonly lostYears: number;
}

export interface V12GuardRecord {
  readonly roundNo: number;
  readonly kind: V12GuardKind;
  readonly drawerId: string;
  readonly deck: V12DeckId;
  readonly results: readonly V12GuardResult[];
}

/** 看守のイベントの途中(各自の選び途中)。 */
export interface V12GuardPending {
  readonly kind: V12GuardKind;
  readonly drawerId: string;
  readonly deck: V12DeckId;
  /** 選ぶ人(イベントの時点で止めていない・アウトしていない人のうち、参加できる人)。 */
  readonly eligibleIds: readonly string[];
  /** 選び終わった人。 */
  doneIds: string[];
  /** 各自の選び(本人にだけ見せる)。 */
  choices: Record<string, { deck: V12DeckId | null; paid: V12Card | null; drawn: V12Card | null; kept: boolean | null; guess: number[] | null }>;
}

export type V12Phase = 'secret' | 'round_active' | 'guard' | 'round_end' | 'game_end';

export interface V12RoundSummaryRow {
  readonly playerId: string;
  readonly status: V12Status;
  readonly field: readonly V12FieldCard[];
  readonly tokens: number;
  readonly years: number;
  readonly multiplier: number;
  readonly weightedYears: number;
  readonly total: number;
  readonly hand: readonly V12Card[];
  readonly secret: V12Card | null;
  readonly handcuffed: boolean;
}

export interface V12RoundSummary {
  readonly roundNo: number;
  readonly players: readonly V12RoundSummaryRow[];
}

export interface GameStateV12 {
  readonly rulesVersion: typeof V12_RULES_VERSION;
  readonly playerOrder: readonly string[];
  readonly players: Record<string, V12PlayerState>;
  phase: V12Phase;
  roundNo: number;
  /** 3つの山札(末尾から引く)。 */
  decks: Record<V12DeckId, V12Card[]>;
  /** 捨て札(表向き。看守札も)。 */
  discard: V12Card[];
  currentTurnId: string | null;
  pendingCard: V12Card | null;
  guard: V12GuardPending | null;
  lastGuard: V12GuardRecord | null;
  challengeQueue: string[];
  events: V12Event[];
  eventSeq: number;
  lastRoundSummary: V12RoundSummary | null;
  roundResultReadyIds: string[];
  nextGameReadyIds: string[];
  winnerIds: string[] | null;
}

export type V12Result = { ok: true } | { ok: false; code: string; message: string };

function fail(code: string, message: string): V12Result {
  return { ok: false, code, message };
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

export function v12RoundMultiplier(roundNo: number): number {
  return roundNo === V12_TOTAL_ROUNDS ? V12_FINAL_ROUND_MULTIPLIER : 1;
}

/** 場の札1枚の★(自分で置いた札は山の★＋上乗せ、渡された札は★1)。 */
export function v12FieldValue(f: V12FieldCard): number {
  return (f.fromId === null ? f.card.stars : V12_SHARE) + f.bonus;
}

/** この回戦の★(アウトなら0)。 */
export function v12RoundYears(p: V12PlayerState): number {
  if (p.status === 'out') return 0;
  return p.tokens + p.field.reduce((s, f) => s + v12FieldValue(f), 0);
}

export function v12FinalScore(p: V12PlayerState): number {
  return p.total + (p.handcuffed ? 0 : V12_UNCUFFED_BONUS);
}

/** 3つの山(看守札なし)。 */
export function buildV12NumberDecks(): Record<V12DeckId, V12Card[]> {
  let id = 0;
  const decks = { light: [], normal: [], heavy: [] } as Record<V12DeckId, V12Card[]>;
  for (const d of V12_DECKS) {
    for (let n = d.from; n <= d.to; n++) {
      for (let k = 0; k < d.copies; k++) decks[d.id].push({ id: id++, deck: d.id, number: n, stars: d.stars, guard: null });
    }
  }
  return decks;
}

/** 言い当て: 言った数字(2つ)が手札に含まれているか(同じ数字は個数で数える)。 */
export function v12GuessHits(hand: readonly V12Card[], guess: readonly number[]): boolean {
  const left = hand.map((c) => c.number);
  for (const n of guess) {
    const i = left.indexOf(n);
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

function validGuess(guess: unknown): guess is number[] {
  return Array.isArray(guess) && guess.length === V12_GUESS_SIZE && guess.every((n) => Number.isInteger(n) && n >= V12_MIN_NUMBER && n <= V12_MAX_NUMBER);
}

export function createGameStateV12(playerIds: readonly string[], rng: Rng): GameStateV12 {
  if (playerIds.length < V12_MIN_PLAYERS || playerIds.length > V12_MAX_PLAYERS) {
    throw new Error(`ver12 は ${V12_MIN_PLAYERS}〜${V12_MAX_PLAYERS} 人で遊びます`);
  }
  const players: Record<string, V12PlayerState> = {};
  for (const id of playerIds) {
    players[id] = {
      playerId: id,
      hand: [],
      secret: null,
      field: [],
      tokens: 0,
      received: 0,
      status: 'active',
      handcuffed: true,
      challengeUsed: false,
      roundScores: [],
      total: 0,
    };
  }
  const state: GameStateV12 = {
    rulesVersion: V12_RULES_VERSION,
    playerOrder: [...playerIds],
    players,
    phase: 'secret',
    roundNo: 0,
    decks: { light: [], normal: [], heavy: [] },
    discard: [],
    currentTurnId: null,
    pendingCard: null,
    guard: null,
    lastGuard: null,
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

/** 回戦の準備: 3つの山を切って各自に1枚ずつ配り、「自分だけ知っている札」を選ぶ段階へ。看守札は全員が選んでから混ぜる。 */
function startRound(state: GameStateV12, rng: Rng): void {
  state.roundNo += 1;
  state.phase = 'secret';
  const decks = buildV12NumberDecks();
  for (const id of V12_DECK_IDS) shuffle(decks[id], rng);
  state.decks = decks;
  state.discard = [];
  state.events = [];
  state.challengeQueue = [];
  state.pendingCard = null;
  state.guard = null;
  state.lastGuard = null;
  state.roundResultReadyIds = [];
  for (const id of state.playerOrder) {
    const p = state.players[id]!;
    p.hand = V12_DECK_IDS.map((d) => state.decks[d].pop()!);
    p.secret = null;
    p.field = [];
    p.tokens = 0;
    p.received = 0;
    p.status = 'active';
    p.challengeUsed = false;
  }
  state.currentTurnId = state.playerOrder[(state.roundNo - 1) % state.playerOrder.length]!;
}

/** 自分だけ知っている札を、好きな山から1枚取る。 */
export function pickSecretV12(state: GameStateV12, playerId: string, deck: V12DeckId, rng: Rng): V12Result {
  const p = state.players[playerId];
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'secret') return fail('INVALID_PHASE', 'いまは自分だけ知っている札を取る時間ではありません');
  if (p.secret !== null) return fail('ALREADY', 'もう取りました');
  if (!isV12DeckId(deck) || state.decks[deck].length === 0) return fail('INVALID_DECK', 'その山からは取れません');
  p.secret = state.decks[deck].pop()!;
  if (state.playerOrder.every((id) => state.players[id]!.secret !== null)) {
    // 看守札を各山に1枚ずつ混ぜる(どの山にどれかは回戦ごとにシャッフル)。
    const kinds = shuffle<V12GuardKind>(['add', 'swap', 'escape'], rng);
    V12_DECK_IDS.forEach((d, i) => {
      state.decks[d].push({ id: 1000 + state.roundNo * 10 + i, deck: d, number: 0, stars: 0, guard: kinds[i]! });
      shuffle(state.decks[d], rng);
    });
    state.phase = 'round_active';
  }
  return { ok: true };
}

function activeIds(state: GameStateV12): string[] {
  return state.playerOrder.filter((id) => state.players[id]!.status === 'active');
}

export function v12ChallengerId(state: GameStateV12): string | null {
  return state.phase === 'round_active' ? (state.challengeQueue[0] ?? null) : null;
}

export function v12TurnPlayerId(state: GameStateV12): string | null {
  return state.phase === 'round_active' && state.challengeQueue.length === 0 ? state.currentTurnId : null;
}

/** その人の手札か場に、その数字があるか。 */
export function v12Has(p: V12PlayerState, number: number): boolean {
  return p.hand.some((c) => c.number === number) || p.field.some((f) => f.card.number === number);
}

/** 渡された枚数の差を1枚までにするため、いま渡せる相手(まだ続けている人のうち渡された枚数が一番少ない人。本人を除く)。数字は問わない。 */
export function v12BalanceTargets(state: GameStateV12, giverId: string): string[] {
  const others = activeIds(state).filter((id) => id !== giverId);
  if (others.length === 0) return [];
  const min = Math.min(...others.map((id) => state.players[id]!.received));
  return others.filter((id) => state.players[id]!.received === min);
}

/** 安全に渡せる相手(枚数の差の条件を満たし、相手の手札にも場にも同じ数字が無い人)。 */
export function v12SafeGiveTargets(state: GameStateV12, giverId: string, card: V12Card): string[] {
  return v12BalanceTargets(state, giverId).filter((id) => !v12Has(state.players[id]!, card.number));
}

function checkTurn(state: GameStateV12, playerId: string): V12Result | null {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'いまは手番ではありません');
  if (state.challengeQueue.length > 0) return fail('CHALLENGE_PENDING', '言い当ての答えを待っています');
  if (state.currentTurnId !== playerId) return fail('NOT_YOUR_TURN', 'あなたの手番ではありません');
  return null;
}

/** アウトにする(その回戦の★を全部失う)。失った★を返す。 */
function bust(state: GameStateV12, p: V12PlayerState): number {
  const lost = v12RoundYears(p);
  state.discard.push(...p.field.map((f) => f.card));
  p.field = [];
  p.tokens = 0;
  p.status = 'out';
  if (p.handcuffed && !p.challengeUsed && !state.challengeQueue.includes(p.playerId)) state.challengeQueue.push(p.playerId);
  return lost;
}

function decksEmpty(state: GameStateV12): boolean {
  return V12_DECK_IDS.every((d) => state.decks[d].length === 0);
}

/** 手番を進める。山札が全部尽きたら残っている人は確定。全員終わったら回戦終了。 */
function afterAction(state: GameStateV12, actorId: string): void {
  if (decksEmpty(state)) {
    for (const id of activeIds(state)) {
      state.players[id]!.status = 'stopped';
      state.events.push({ kind: 'stop', seq: ++state.eventSeq, playerId: id, reason: 'deckOut' });
    }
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

function maybeEndRound(state: GameStateV12): void {
  if (state.phase !== 'round_active' || state.challengeQueue.length > 0 || activeIds(state).length > 0) return;
  endRound(state);
}

export function stopV12(state: GameStateV12, playerId: string): V12Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  if (state.pendingCard !== null) return fail('MUST_PLACE', '引いた札を置いてください');
  state.players[playerId]!.status = 'stopped';
  state.events.push({ kind: 'stop', seq: ++state.eventSeq, playerId, reason: 'self' });
  afterAction(state, playerId);
  return { ok: true };
}

/** 好きな山から1枚引く。看守札ならそのまま看守のイベントへ。 */
export function drawV12(state: GameStateV12, playerId: string, deck: V12DeckId): V12Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  if (state.pendingCard !== null) return fail('MUST_PLACE', '引いた札を置いてください');
  if (!isV12DeckId(deck)) return fail('INVALID_DECK', 'その山はありません');
  const card = state.decks[deck].pop();
  if (card === undefined) return fail('DECK_EMPTY', 'その山はもうありません');
  if (card.guard !== null) {
    state.discard.push(card);
    startGuard(state, playerId, card.guard, deck);
    return { ok: true };
  }
  state.pendingCard = card;
  return { ok: true };
}

/** 引いた札を置く。toId=null は自分の場、それ以外はその人に渡して山分け。 */
export function placeV12(state: GameStateV12, playerId: string, toId: string | null): V12Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  const card = state.pendingCard;
  if (card === null) return fail('NO_CARD', '先に山札から1枚引いてください');
  const me = state.players[playerId]!;
  if (toId !== null) {
    if (!v12BalanceTargets(state, playerId).includes(toId)) {
      return fail('INVALID_TARGET', 'その人には渡せません(まだ続けている人で、渡された枚数が一番少ない人だけ)');
    }
    state.pendingCard = null;
    const target = state.players[toId]!;
    if (v12Has(target, card.number)) {
      // 相手の手札か場と同じ数字を渡した: 渡した人が特殊アウト。
      state.discard.push(card);
      const lost = bust(state, me);
      state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card, toId, result: 'specialOut', cause: 'special', lostYears: lost });
      afterAction(state, playerId);
      return { ok: true };
    }
    target.field.push({ card, fromId: playerId, bonus: 0 });
    target.received += 1;
    me.tokens += V12_SHARE;
    state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card, toId, result: 'given', cause: null, lostYears: 0 });
    afterAction(state, playerId);
    return { ok: true };
  }
  state.pendingCard = null;
  const inHand = me.hand.some((c) => c.number === card.number);
  const inField = me.field.some((f) => f.card.number === card.number);
  if (inHand || inField) {
    state.discard.push(card);
    const lost = bust(state, me);
    state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card, toId: null, result: 'out', cause: inHand ? 'hand' : 'field', lostYears: lost });
  } else {
    me.field.push({ card, fromId: null, bonus: 0 });
    state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card, toId: null, result: 'safe', cause: null, lostYears: 0 });
  }
  afterAction(state, playerId);
  return { ok: true };
}

/** 捨てる(表向き、★なし)。いつでも選べる。 */
export function discardV12(state: GameStateV12, playerId: string): V12Result {
  const bad = checkTurn(state, playerId);
  if (bad !== null) return bad;
  const card = state.pendingCard;
  if (card === null) return fail('NO_CARD', '先に山札から1枚引いてください');
  state.pendingCard = null;
  state.discard.push(card);
  state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card, toId: null, result: 'discarded', cause: null, lostYears: 0 });
  afterAction(state, playerId);
  return { ok: true };
}

/** 言い当て(アウトした人だけ)。guess=null はパス。手札の数字を2つ当てれば手錠が外れる。 */
export function challengeV12(state: GameStateV12, playerId: string, guess: readonly number[] | null): V12Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_active' || state.challengeQueue[0] !== playerId) return fail('NO_CHALLENGE', 'いまは言い当てのチャンスではありません');
  if (guess !== null && !validGuess(guess)) return fail('INVALID_GUESS', `${V12_MIN_NUMBER}〜${V12_MAX_NUMBER}の数字を${V12_GUESS_SIZE}つ選んでください`);
  const p = state.players[playerId]!;
  const success = guess !== null && v12GuessHits(p.hand, guess);
  if (success) p.handcuffed = false;
  p.challengeUsed = true;
  state.challengeQueue.shift();
  state.events.push({ kind: 'challenge', seq: ++state.eventSeq, playerId, guess: guess === null ? null : [...guess], success, hand: [...p.hand] });
  maybeEndRound(state);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 看守札
// ---------------------------------------------------------------------------

/** 場で★が一番低い札の位置(同じなら渡された札・先に置いた札)。場が空なら -1。 */
export function v12LowestFieldIndex(p: V12PlayerState): number {
  let best = -1;
  p.field.forEach((f, i) => {
    if (best < 0 || v12FieldValue(f) < v12FieldValue(p.field[best]!)) best = i;
  });
  return best;
}

/** その看守のイベントで選ぶ人。 */
export function v12GuardEligible(state: GameStateV12, kind: V12GuardKind): string[] {
  return activeIds(state).filter((id) => {
    const p = state.players[id]!;
    if (kind === 'swap') return true;
    if (kind === 'add') return p.field.length > 0;
    return p.field.length > 0 && p.handcuffed;
  });
}

function startGuard(state: GameStateV12, drawerId: string, kind: V12GuardKind, deck: V12DeckId): void {
  const eligibleIds = v12GuardEligible(state, kind);
  state.guard = { kind, drawerId, deck, eligibleIds, doneIds: [], choices: {} };
  for (const id of eligibleIds) state.guard.choices[id] = { deck: null, paid: null, drawn: null, kept: null, guess: null };
  state.phase = 'guard';
  maybeResolveGuard(state);
}

/** 山から数字の札を1枚引く(看守札が出たら捨てて引き直す)。無ければ null。 */
function drawNumber(state: GameStateV12, deck: V12DeckId): V12Card | null {
  for (;;) {
    const c = state.decks[deck].pop();
    if (c === undefined) return null;
    if (c.guard === null) return c;
    state.discard.push(c);
  }
}

function hasNumberCard(state: GameStateV12, deck: V12DeckId): boolean {
  return state.decks[deck].some((c) => c.guard === null);
}

function anyNumberCard(state: GameStateV12): boolean {
  return V12_DECK_IDS.some((d) => hasNumberCard(state, d));
}

function payLowest(p: V12PlayerState, state: GameStateV12): V12Card | null {
  const i = v12LowestFieldIndex(p);
  if (i < 0) return null;
  const [paid] = p.field.splice(i, 1);
  state.discard.push(paid!.card);
  return paid!.card;
}

function checkGuard(state: GameStateV12, playerId: string, kind: V12GuardKind): V12Result | null {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'guard' || state.guard === null || state.guard.kind !== kind) return fail('INVALID_PHASE', 'いまはその看守のイベントではありません');
  if (!state.guard.eligibleIds.includes(playerId)) return fail('NOT_ELIGIBLE', 'このイベントには参加できません');
  if (state.guard.doneIds.includes(playerId)) return fail('ALREADY', 'もう選びました');
  return null;
}

/**
 * ①罪の上乗せ: deck=null は参加しない。deck を選ぶと場の★が一番低い札を払って、その山から1枚引く(本人にだけ見える)。
 * そのあと guardKeepV12 で「表にする/捨てる」を選ぶ。
 */
export function guardAddJoinV12(state: GameStateV12, playerId: string, deck: V12DeckId | null): V12Result {
  const bad = checkGuard(state, playerId, 'add');
  if (bad !== null) return bad;
  const g = state.guard!;
  const ch = g.choices[playerId]!;
  if (ch.drawn !== null) return fail('ALREADY', 'もう引きました。表にするか捨てるかを選んでください');
  if (deck === null) {
    g.doneIds.push(playerId);
    maybeResolveGuard(state);
    return { ok: true };
  }
  if (!isV12DeckId(deck) || !hasNumberCard(state, deck)) return fail('INVALID_DECK', 'その山からは引けません');
  ch.deck = deck;
  ch.paid = payLowest(state.players[playerId]!, state);
  ch.drawn = drawNumber(state, deck);
  return { ok: true };
}

/** ①罪の上乗せ: 引いた札を表にする(keep=true、自分の場に置く)か捨てる。 */
export function guardKeepV12(state: GameStateV12, playerId: string, keep: boolean): V12Result {
  const bad = checkGuard(state, playerId, 'add');
  if (bad !== null) return bad;
  const ch = state.guard!.choices[playerId]!;
  if (ch.drawn === null) return fail('NO_CARD', '先に山を選んで引いてください');
  ch.kept = keep === true;
  state.guard!.doneIds.push(playerId);
  maybeResolveGuard(state);
  return { ok: true };
}

/** ②罪の交換: 引く山を選ぶ(山札が全部無いときだけ deck=null)。 */
export function guardSwapV12(state: GameStateV12, playerId: string, deck: V12DeckId | null): V12Result {
  const bad = checkGuard(state, playerId, 'swap');
  if (bad !== null) return bad;
  if (deck === null) {
    if (anyNumberCard(state)) return fail('INVALID_DECK', '引く山を選んでください');
  } else if (!isV12DeckId(deck) || !hasNumberCard(state, deck)) {
    return fail('INVALID_DECK', 'その山からは引けません');
  }
  state.guard!.choices[playerId]!.deck = deck;
  state.guard!.doneIds.push(playerId);
  maybeResolveGuard(state);
  return { ok: true };
}

/** ③脱獄の企て: guess=null は参加しない。数字を2つ言うと、場の★が一番低い札を払って挑戦する。 */
export function guardEscapeV12(state: GameStateV12, playerId: string, guess: readonly number[] | null): V12Result {
  const bad = checkGuard(state, playerId, 'escape');
  if (bad !== null) return bad;
  if (guess !== null && !validGuess(guess)) return fail('INVALID_GUESS', `${V12_MIN_NUMBER}〜${V12_MAX_NUMBER}の数字を${V12_GUESS_SIZE}つ選んでください`);
  state.guard!.choices[playerId]!.guess = guess === null ? null : [...guess];
  state.guard!.doneIds.push(playerId);
  maybeResolveGuard(state);
  return { ok: true };
}

/** 全員が選び終わったら、看守のイベントをまとめて解決し、引いた人の手番を終える。 */
function maybeResolveGuard(state: GameStateV12): void {
  const g = state.guard;
  if (g === null || g.eligibleIds.some((id) => !g.doneIds.includes(id))) return;
  const results: V12GuardResult[] = [];
  for (const id of state.playerOrder) {
    if (!g.eligibleIds.includes(id)) continue;
    const p = state.players[id]!;
    const ch = g.choices[id]!;
    const base = { playerId: id, joined: false, paid: null, deck: null, drawn: null, kept: null, guess: null, lostYears: 0 };
    if (g.kind === 'add') {
      if (ch.drawn === null) {
        results.push({ ...base, joined: ch.deck !== null, paid: ch.paid, deck: ch.deck, outcome: ch.deck === null ? 'pass' : 'nothing' });
        continue;
      }
      const common = { ...base, joined: true, paid: ch.paid, deck: ch.deck, drawn: ch.drawn, kept: ch.kept };
      if (ch.kept !== true) {
        state.discard.push(ch.drawn);
        results.push({ ...common, outcome: 'discarded' });
      } else if (v12Has(p, ch.drawn.number)) {
        state.discard.push(ch.drawn);
        results.push({ ...common, outcome: 'out', lostYears: bust(state, p) });
      } else {
        p.field.push({ card: ch.drawn, fromId: null, bonus: V12_ADD_BONUS });
        results.push({ ...common, outcome: 'safe' });
      }
    } else if (g.kind === 'swap') {
      const paid = payLowest(p, state);
      const drawn = ch.deck === null ? null : drawNumber(state, ch.deck);
      const common = { ...base, joined: true, paid, deck: ch.deck, drawn };
      if (drawn === null) {
        results.push({ ...common, outcome: 'nothing' });
      } else if (v12Has(p, drawn.number)) {
        state.discard.push(drawn);
        results.push({ ...common, outcome: 'out', lostYears: bust(state, p) });
      } else {
        p.field.push({ card: drawn, fromId: null, bonus: 0 });
        results.push({ ...common, outcome: 'safe' });
      }
    } else {
      if (ch.guess === null) {
        results.push({ ...base, outcome: 'pass' });
        continue;
      }
      const paid = payLowest(p, state);
      const success = v12GuessHits(p.hand, ch.guess);
      if (success) p.handcuffed = false;
      results.push({ ...base, joined: true, paid, guess: ch.guess, outcome: success ? 'escaped' : 'failed' });
    }
  }
  const record: V12GuardRecord = { roundNo: state.roundNo, kind: g.kind, drawerId: g.drawerId, deck: g.deck, results };
  state.lastGuard = record;
  state.events.push({ kind: 'guard', seq: ++state.eventSeq, record });
  state.guard = null;
  state.phase = 'round_active';
  afterAction(state, g.drawerId);
}

// ---------------------------------------------------------------------------
// 回戦の終わり・ゲームの終わり
// ---------------------------------------------------------------------------

function endRound(state: GameStateV12): void {
  const multiplier = v12RoundMultiplier(state.roundNo);
  const rows: V12RoundSummaryRow[] = state.playerOrder.map((id) => {
    const p = state.players[id]!;
    const years = v12RoundYears(p);
    const weightedYears = years * multiplier;
    p.roundScores.push(years);
    p.total += weightedYears;
    return {
      playerId: id,
      status: p.status,
      field: p.field,
      tokens: p.tokens,
      years,
      multiplier,
      weightedYears,
      total: p.total,
      hand: p.hand,
      secret: p.secret,
      handcuffed: p.handcuffed,
    };
  });
  state.lastRoundSummary = { roundNo: state.roundNo, players: rows };
  state.phase = 'round_end';
  state.currentTurnId = null;
  state.roundResultReadyIds = [];
}

export function v12Winners(state: GameStateV12): string[] {
  const best = Math.max(...state.playerOrder.map((id) => v12FinalScore(state.players[id]!)));
  return state.playerOrder.filter((id) => v12FinalScore(state.players[id]!) === best);
}

export function markRoundResultReadV12(state: GameStateV12, playerId: string): V12Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (!state.roundResultReadyIds.includes(playerId)) state.roundResultReadyIds.push(playerId);
  return { ok: true };
}

export function advanceFromRoundEndV12(state: GameStateV12, rng: Rng): V12Result {
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (state.roundNo >= V12_TOTAL_ROUNDS) {
    state.phase = 'game_end';
    state.winnerIds = v12Winners(state);
    state.nextGameReadyIds = [];
    return { ok: true };
  }
  startRound(state, rng);
  return { ok: true };
}

export function markReadyForNextGameV12(state: GameStateV12, playerId: string): V12Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'game_end') return fail('INVALID_PHASE', 'まだゲームは終わっていません');
  if (!state.nextGameReadyIds.includes(playerId)) state.nextGameReadyIds.push(playerId);
  return { ok: true };
}
