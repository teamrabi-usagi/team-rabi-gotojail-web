/**
 * ver12(3つの山札)のルール。純粋TS、DOM非依存。GameStateV12 を直接書き換える関数群。ルール全文は 2026-12-25 時点のオーナー案。
 *
 * - 山札は3つ: 軽い山(1〜6 各3枚、自分に置くと★2)・ふつうの山(7〜11 各4枚、★3)・重い山(12〜15 各6枚、★4)。計62枚。
 *   各山に「看守」札を1枚ずつ混ぜる(計3枚)。別に「看守イベント山」(①罪の上乗せ ②罪の交換 ③罪の取引 の3枚)を回戦ごとに切っておき、
 *   看守札がめくられたらイベント山の上から1枚引いてそのイベントが起きる(1回戦の中で同じイベントは重ならない)。
 * - 回戦の準備: 各山から1枚ずつ配って手札3枚(本人には見えない。並べ替えない)。
 * - 手番(時計回り): 「止める」か「好きな山から1枚引く」。引いた札は次の2つから選ぶ(捨てることはできない)。
 *   1. 自分の場に置く(縦): 山の★。自分の手札か、自分の場(縦の札も横向きに渡された札も)と同じ数字ならアウト(2026-12-25 オーナー決定)。
 *   2. 山分け: まだ続けている他の人の場に横向きに置く。渡された人も渡した人も★1(渡した人はトークン)。
 *      相手の手札か相手の場(縦の札も横向きの札も)と同じ数字は渡せない(特殊アウトはなし。渡せないだけ。2026-12-25 オーナー決定で戻した)。
 *      渡された枚数の差は1枚まで(まだ続けている人、本人を除く)。
 *      (紙版のみの仮決め: うっかり渡したら、その場で気づけば渡した人の場に縦に置き直す(かぶればアウト)。次の手番が始まったらそのまま。
 *       Web版はルール層で渡せないようにしている)
 *   渡せる相手がいなければ、自分の場に置くしかない。
 * - スタートプレイヤー: その回戦で最初にアウトした人が次の回戦のスタート。アウトした人がいなければ順番に交代(仮決め)。
 * - 看守札を引いても、引いた人の手番は終わらない。イベントを全員で処理したあと、引いた人がそのまま手番を続ける(もう一度引くか止める)。
 *   引いた人がイベントでアウトになったら手番もそこで終わり。みのがし札を使ったときは手番を続けてよい(その山は引けない)。止めた人は参加しない。
 *   ① 罪の上乗せ: 場の札を払わずに誰でも参加できる(アウトした人も)。参加者は好きな山から1枚引くが自分も見ず、せーので全員一斉にオープン。
 *      セーフなら自分の場に置いて札の★+1、自分の手札か自分の場(縦も横も)と同じ数字ならアウト。
 *      アウトした人は、手札と違えば★1だけ記録(札は捨てる)。(2026-12-25 オーナー決定。「表にするか捨てるか」の選択はなくした)
 *      ①は何も払わないので場の数字が減らずアウトしやすく、②は場の札を1枚捨てる分アウトしにくい。
 *   ② 罪の交換: 参加したい人(場に札がある人)は場の札を1枚選んで一斉に捨て、好きな山から1枚引いて自分だけ見る。
 *      せーので、置く人は一斉に自分の場に縦に置く(手札か場の札と同じ数字ならアウト、みのがし札が残っていれば使える)。置かない人は伏せたまま捨てる。
 *      (①は払わず見ずに置く。②は払う代わりに、見てから置くか選べる。2026-12-25 オーナー決定)
 *   ③ 罪の取引(旧名: 脱獄の企て): 手錠付きで場に札がある人は、1枚払って参加できる。手札の数字を2つ当てれば手錠が外れる。
 * - アウト: その回戦の★を全部失う。アウトした人(手錠付き)だけ、手札の数字を2つ当てれば手錠が外れる。外れても罰なし。
 * - 全員が止めるかアウトしたら回戦終了。山札が全部尽きても終了。3回戦。3回戦だけ、自分の場に縦に置いた札1枚ごとに★+1
 *   (横向きの札には付かない。人数に関係なし。2026-12-25 オーナー決定で3回戦×2から変更)。
 *   最終点＝1回戦＋2回戦＋3回戦(縦の札1枚ごとに★+1)。最後に、手錠が外れていれば＋★7、みのがし札が残っていれば＋★5。一番多い人が勝ち。
 *
 *   同点なら手錠が外れている人が勝ち。それも同じなら同時優勝。2〜6人。
 * - みのがし札(1人1枚、囚人番号 No.1〜No.6 入り。2026-12-25 オーナー決定): ゲーム中1回だけ、自分のアウトを無かったことにできる
 *   (手番で置いたとき・看守イベント①②で置いたとき。使うかどうかは本人が選ぶ)。使ったら、アウトの原因の札は捨て札、
 *   その手番(イベント中ならそのイベントの参加)は終わり。みのがし札をその札を引いた山の前に置き、その回戦の終わりまで
 *   その山からは引けない(看守イベントで引くときも)。引ける山が無くなったら止めるしかない。回戦の終わりに使用済みとして片付ける。
 *   最後まで使わず終われば、最後に＋★5。
 *   (それまでの「2〜3人は毎回戦の最初のアウトを見逃す」決まりはなくした)
 *
 * 2026-12-25 オーナー決定で、「自分だけ知っている札」と「特殊アウト」はなくした。
 * 看守イベント②③は「場の札を1枚捨てて参加」(どの札かは本人が選ぶ。縦の札も横向きの札も)。①は捨てずに参加(2026-12-25 オーナー決定)。
 * 仮決め(Web版): CPU は★が一番低い札を捨てる。看守のイベント中に引いた看守札はそのまま捨てて引き直す。
 * 看守のイベントの結果は全員が決め終わってからまとめて見せる。言い当ては2つの数字を選ぶ(同じ数字は個数で数える)。
 */

import type { Rng } from '../types.js';

export const V12_RULES_VERSION = 12;
export const V12_TOTAL_ROUNDS = 3;
export const V12_MIN_PLAYERS = 2;
/** みのがし札を使わず終わった人が最後にもらう★。 */
export const V12_PARDON_BONUS = 5;
export const V12_MAX_PLAYERS = 6;
export const V12_UNCUFFED_BONUS = 7;
/** 3回戦だけ、自分の場に縦に置いた札1枚ごとに足す★。 */
export const V12_FINAL_ROUND_UPRIGHT_BONUS = 1;
/** 山分けで、渡された人・渡した人がそれぞれもらう★。 */
export const V12_SHARE = 1;
/** ①罪の上乗せで、表にしてアウトにならなかったときに足す★。 */
/** ①罪の上乗せのボーナス(2026-12-25 オーナー決定で★2→★1)。 */
export const V12_ADD_BONUS = 1;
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
  escape: '③ 罪の取引',
};

export interface V12Card {
  readonly id: number;
  readonly deck: V12DeckId;
  /** 看守札は 0。 */
  readonly number: number;
  /** 自分の場に置いたときの★(看守札は 0)。 */
  readonly stars: number;
  /** 看守札(山札に1枚ずつ。めくったらイベント山から1枚引く)。 */
  readonly guard: boolean;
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
  field: V12FieldCard[];
  /** 山分けでもらった★トークン。 */
  tokens: number;
  /** アウト中に①罪の上乗せで得た★(アウトしていても消えない)。 */
  outBonus: number;
  /** この回戦で渡された枚数(払って減っても戻らない)。 */
  received: number;
  status: V12Status;
  handcuffed: boolean;
  challengeUsed: boolean;
  /** みのがし札をもう使ったか(ゲーム中1回だけ)。 */
  pardonUsed: boolean;
  /** みのがし札を置いた山(この回戦はもう引けない)。 */
  blockedDeck: V12DeckId | null;
  roundScores: number[];
  /** 3回戦の縦の札のボーナスの合計(内訳の表示用)。 */
  uprightBonusTotal: number;
  total: number;
}

export type V12OutCause = 'hand' | 'field';

export type V12Event =
  | {
      readonly kind: 'place';
      readonly seq: number;
      readonly playerId: string;
      readonly card: V12Card;
      readonly toId: string | null;
      /** pardoned: みのがし札を使った(アウトにならず札は捨てる)。 */
      readonly result: 'safe' | 'out' | 'given' | 'pardoned';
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
  /** outBonus: アウト中の人が★1をもらった / outMiss: アウト中の人が手札と同じ数字で何も起きなかった。 */
  readonly outcome: 'pass' | 'safe' | 'out' | 'pardoned' | 'discarded' | 'escaped' | 'failed' | 'nothing' | 'outBonus' | 'outMiss';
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
  choices: Record<
    string,
    { deck: V12DeckId | null; paid: V12Card | null; drawn: V12Card | null; kept: boolean | null; guess: number[] | null; payCardId: number | null }
  >;
}

export type V12Phase = 'round_active' | 'guard' | 'round_end' | 'game_end';

export interface V12RoundSummaryRow {
  readonly playerId: string;
  readonly status: V12Status;
  readonly field: readonly V12FieldCard[];
  readonly tokens: number;
  /** その回戦の★(3回戦の縦の札のボーナスも含む)。 */
  readonly years: number;
  /** 3回戦の縦の札のボーナス(★)。 */
  readonly uprightBonus: number;
  readonly total: number;
  readonly hand: readonly V12Card[];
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
  /** 看守イベント山(末尾から引く。回戦ごとに3枚を切る)。 */
  eventDeck: V12GuardKind[];
  /** この回戦で最初にアウトした人(次の回戦のスタートプレイヤー)。 */
  firstOutId: string | null;
  /** みのがし札を使うかどうかの答え待ち(先頭から順に)。 */
  pardonQueue: V12PardonAsk[];
  /** 看守イベントの途中でみのがし札の答えを待っているときの、まとめ途中の結果。 */
  guardFinish: { kind: V12GuardKind; drawerId: string; deck: V12DeckId; results: V12GuardResult[] } | null;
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

/** みのがし札を使うかどうかの問い。from='turn' は手番で置いたとき、'guard' は看守イベントで置いたとき(resultIndex はその結果の位置)。 */
export interface V12PardonAsk {
  readonly playerId: string;
  readonly card: V12Card;
  readonly cause: V12OutCause;
  readonly from: 'turn' | 'guard';
  readonly resultIndex: number | null;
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

/** その回戦で、縦に置いた札1枚ごとに足す★(3回戦だけ1、ほかは0)。 */
export function v12UprightBonusPerCard(roundNo: number): number {
  return roundNo === V12_TOTAL_ROUNDS ? V12_FINAL_ROUND_UPRIGHT_BONUS : 0;
}

/** 3回戦の縦の札のボーナス(アウトなら0)。 */
export function v12UprightBonus(p: V12PlayerState, roundNo: number): number {
  if (p.status === 'out') return 0;
  return p.field.filter((f) => f.fromId === null).length * v12UprightBonusPerCard(roundNo);
}

/** 場の札1枚の★(自分で置いた札は山の★＋上乗せ、渡された札は★1)。 */
export function v12FieldValue(f: V12FieldCard): number {
  return (f.fromId === null ? f.card.stars : V12_SHARE) + f.bonus;
}

/** この回戦の★(アウトなら0)。 */
export function v12RoundYears(p: V12PlayerState): number {
  if (p.status === 'out') return p.outBonus;
  return p.outBonus + p.tokens + p.field.reduce((s, f) => s + v12FieldValue(f), 0);
}

/** 最終点＝合計＋(最後に、手錠が外れていれば★7)＋(みのがし札を使わず終われば★5)。 */
export function v12FinalScore(p: V12PlayerState): number {
  return p.total + (p.handcuffed ? 0 : V12_UNCUFFED_BONUS) + (p.pardonUsed ? 0 : V12_PARDON_BONUS);
}

/** 3つの山(看守札なし)。 */
export function buildV12NumberDecks(): Record<V12DeckId, V12Card[]> {
  let id = 0;
  const decks = { light: [], normal: [], heavy: [] } as Record<V12DeckId, V12Card[]>;
  for (const d of V12_DECKS) {
    for (let n = d.from; n <= d.to; n++) {
      for (let k = 0; k < d.copies; k++) decks[d.id].push({ id: id++, deck: d.id, number: n, stars: d.stars, guard: false });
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
      field: [],
      tokens: 0,
      outBonus: 0,
      received: 0,
      status: 'active',
      handcuffed: true,
      challengeUsed: false,
      pardonUsed: false,
      blockedDeck: null,
      roundScores: [],
      uprightBonusTotal: 0,
      total: 0,
    };
  }
  const state: GameStateV12 = {
    rulesVersion: V12_RULES_VERSION,
    playerOrder: [...playerIds],
    players,
    phase: 'round_active',
    roundNo: 0,
    decks: { light: [], normal: [], heavy: [] },
    discard: [],
    eventDeck: [],
    firstOutId: null,
    currentTurnId: null,
    pendingCard: null,
    guard: null,
    lastGuard: null,
    challengeQueue: [],
    pardonQueue: [],
    guardFinish: null,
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

/** 回戦の準備: 3つの山を切って各自に1枚ずつ配り、各山に看守札を1枚ずつ混ぜ、看守イベント山を切る。 */
function startRound(state: GameStateV12, rng: Rng): void {
  const firstOut = state.firstOutId;
  state.roundNo += 1;
  state.phase = 'round_active';
  state.firstOutId = null;
  const decks = buildV12NumberDecks();
  for (const id of V12_DECK_IDS) shuffle(decks[id], rng);
  state.decks = decks;
  state.discard = [];
  state.events = [];
  state.challengeQueue = [];
  state.pardonQueue = [];
  state.guardFinish = null;
  state.pendingCard = null;
  state.guard = null;
  state.lastGuard = null;
  state.roundResultReadyIds = [];
  for (const id of state.playerOrder) {
    const p = state.players[id]!;
    p.hand = V12_DECK_IDS.map((d) => state.decks[d].pop()!);
    p.field = [];
    p.tokens = 0;
    p.outBonus = 0;
    p.received = 0;
    p.status = 'active';
    p.challengeUsed = false;
    // みのがし札はゲーム中1回だけ(使ったかどうかは回戦をまたいで残る)。山の前の札は回戦の終わりに片付ける。
    p.blockedDeck = null;
  }
  V12_DECK_IDS.forEach((d, i) => {
    state.decks[d].push({ id: 1000 + state.roundNo * 10 + i, deck: d, number: 0, stars: 0, guard: true });
    shuffle(state.decks[d], rng);
  });
  state.eventDeck = shuffle<V12GuardKind>(['add', 'swap', 'escape'], rng);
  // 前の回戦で最初にアウトした人がスタート。いなければ順番に交代(仮決め)。
  state.currentTurnId = firstOut ?? state.playerOrder[(state.roundNo - 1) % state.playerOrder.length]!;
}

function activeIds(state: GameStateV12): string[] {
  return state.playerOrder.filter((id) => state.players[id]!.status === 'active');
}

export function v12ChallengerId(state: GameStateV12): string | null {
  return state.phase === 'round_active' && state.pardonQueue.length === 0 ? (state.challengeQueue[0] ?? null) : null;
}

export function v12TurnPlayerId(state: GameStateV12): string | null {
  return state.phase === 'round_active' && state.pardonQueue.length === 0 && state.challengeQueue.length === 0 ? state.currentTurnId : null;
}

/** 自分の場に置くとアウトになる数字か(自分の手札か、自分の場の札と同じ。縦の札も横向きに渡された札も数える)。 */
export function v12Clashes(p: V12PlayerState, number: number): boolean {
  return p.hand.some((c) => c.number === number) || p.field.some((f) => f.card.number === number);
}

/** 渡された枚数の差を1枚までにするため、いま渡せる相手(まだ続けている人のうち渡された枚数が一番少ない人。本人を除く)。数字は問わない。 */
/** その札を渡せる相手(枚数の差の条件を満たし、相手の手札にも場にも同じ数字が無い人)。 */
export function v12GiveTargets(state: GameStateV12, giverId: string, card: V12Card): string[] {
  return v12BalanceTargets(state, giverId).filter((id) => {
    const p = state.players[id]!;
    return !p.hand.some((c) => c.number === card.number) && !p.field.some((f) => f.card.number === card.number);
  });
}

export function v12BalanceTargets(state: GameStateV12, giverId: string): string[] {
  const others = activeIds(state).filter((id) => id !== giverId);
  if (others.length === 0) return [];
  const min = Math.min(...others.map((id) => state.players[id]!.received));
  return others.filter((id) => state.players[id]!.received === min);
}


function checkTurn(state: GameStateV12, playerId: string): V12Result | null {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'いまは手番ではありません');
  if (state.pardonQueue.length > 0) return fail('PARDON_PENDING', 'みのがし札を使うかどうかの答えを待っています');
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
  state.firstOutId ??= p.playerId;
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
  if (state.phase !== 'round_active' || state.pardonQueue.length > 0 || state.challengeQueue.length > 0 || activeIds(state).length > 0) return;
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
  if (state.players[playerId]!.blockedDeck === deck) return fail('BLOCKED_DECK', 'みのがし札を置いた山からは、この回戦はもう引けません');
  const card = state.decks[deck].pop();
  if (card === undefined) return fail('DECK_EMPTY', 'その山はもうありません');
  if (card.guard) {
    // 看守が来た: 看守イベント山の上から1枚引いて、そのイベントが起きる。
    state.discard.push(card);
    const kind = state.eventDeck.pop();
    if (kind === undefined) {
      continueAfterGuard(state, playerId);
      return { ok: true };
    }
    startGuard(state, playerId, kind, deck);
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
    if (!v12GiveTargets(state, playerId, card).includes(toId)) {
      return fail('SAME_NUMBER', 'その人の手札か場に同じ数字があるので渡せません');
    }
    // 相手の手札か場と同じ数字は渡せないので、渡されたこと自体でアウトになることはない。
    state.pendingCard = null;
    const target = state.players[toId]!;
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
  if ((inHand || inField) && !me.pardonUsed) {
    // みのがし札が残っている: 使うかどうかを本人に聞く(答えるまで手番は進まない)。
    state.pardonQueue.push({ playerId, card, cause: inHand ? 'hand' : 'field', from: 'turn', resultIndex: null });
    return { ok: true };
  } else if (inHand || inField) {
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
  return state.playerOrder.filter((id) => {
    const p = state.players[id]!;
    // ①罪の上乗せは、アウトした人も払わずに参加できる(待ち時間対策、仮決め)。
    // ①罪の上乗せは、止めていない人なら誰でも(アウトした人も)参加できる。
    if (kind === 'add') return p.status !== 'stopped';
    if (p.status !== 'active') return false;
    if (kind === 'swap') return p.field.length > 0;
    return p.field.length > 0 && p.handcuffed;
  });
}

function startGuard(state: GameStateV12, drawerId: string, kind: V12GuardKind, deck: V12DeckId): void {
  const eligibleIds = v12GuardEligible(state, kind);
  state.guard = { kind, drawerId, deck, eligibleIds, doneIds: [], choices: {} };
  for (const id of eligibleIds) state.guard.choices[id] = { deck: null, paid: null, drawn: null, kept: null, guess: null, payCardId: null };
  state.phase = 'guard';
  maybeResolveGuard(state);
}

/** 山から数字の札を1枚引く(看守札が出たら捨てて引き直す)。無ければ null。 */
function drawNumber(state: GameStateV12, deck: V12DeckId): V12Card | null {
  for (;;) {
    const c = state.decks[deck].pop();
    if (c === undefined) return null;
    if (!c.guard) return c;
    state.discard.push(c);
  }
}

function hasNumberCard(state: GameStateV12, deck: V12DeckId): boolean {
  return state.decks[deck].some((c) => !c.guard);
}


/** みのがし札を使うかどうかの答え待ちの先頭。 */
export function v12PardonAsk(state: GameStateV12): V12PardonAsk | null {
  return state.pardonQueue[0] ?? null;
}

/** その人がいま引ける山(山札が残っていて、みのがし札で止められていない山)。 */
export function v12DrawableDecks(state: GameStateV12, playerId: string): V12DeckId[] {
  const p = state.players[playerId];
  return V12_DECK_IDS.filter((d) => state.decks[d].length > 0 && p?.blockedDeck !== d);
}

/**
 * みのがし札を使う(use=true)か、使わずにアウトになるか。アウトの原因の札はどちらでも捨て札。
 * 使ったら、その札を引いた山の前にみのがし札を置き、この回戦はその山から引けない。
 */
export function decidePardonV12(state: GameStateV12, playerId: string, use: boolean): V12Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  const ask = state.pardonQueue[0];
  if (ask === undefined || ask.playerId !== playerId) return fail('NO_PARDON', 'いまはみのがし札を使うかどうかを選ぶときではありません');
  const p = state.players[playerId]!;
  state.pardonQueue.shift();
  state.discard.push(ask.card);
  let lost = 0;
  if (use === true) {
    p.pardonUsed = true;
    p.blockedDeck = ask.card.deck;
  } else {
    lost = bust(state, p);
  }
  if (ask.from === 'turn') {
    state.events.push({ kind: 'place', seq: ++state.eventSeq, playerId, card: ask.card, toId: null, result: use === true ? 'pardoned' : 'out', cause: ask.cause, lostYears: lost });
    afterAction(state, playerId);
    return { ok: true };
  }
  const f = state.guardFinish;
  if (f !== null && ask.resultIndex !== null) {
    f.results[ask.resultIndex] = { ...f.results[ask.resultIndex]!, outcome: use === true ? 'pardoned' : 'out', lostYears: lost };
  }
  if (!state.pardonQueue.some((a) => a.from === 'guard')) finishGuard(state);
  return { ok: true };
}

function anyNumberCard(state: GameStateV12): boolean {
  return V12_DECK_IDS.some((d) => hasNumberCard(state, d));
}

/** 場の札を1枚捨てる(看守イベント3つ共通)。payCardId で本人が選んだ札、null なら★が一番低い札。場が空なら null。 */
function payField(p: V12PlayerState, state: GameStateV12, payCardId: number | null): V12Card | null {
  const chosen = payCardId === null ? -1 : p.field.findIndex((f) => f.card.id === payCardId);
  const i = chosen >= 0 ? chosen : v12LowestFieldIndex(p);
  if (i < 0) return null;
  const [paid] = p.field.splice(i, 1);
  state.discard.push(paid!.card);
  return paid!.card;
}

/** 選んだ捨て札が本人の場にあるか(null は「★が一番低い札」)。 */
function checkPay(state: GameStateV12, playerId: string, payCardId: number | null | undefined): V12Result | null {
  if (payCardId === null || payCardId === undefined) return null;
  return state.players[playerId]!.field.some((f) => f.card.id === payCardId) ? null : fail('INVALID_PAY', 'その札は場にありません');
}

function checkGuard(state: GameStateV12, playerId: string, kind: V12GuardKind): V12Result | null {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'guard' || state.guard === null || state.guard.kind !== kind) return fail('INVALID_PHASE', 'いまはその看守のイベントではありません');
  if (!state.guard.eligibleIds.includes(playerId)) return fail('NOT_ELIGIBLE', 'このイベントには参加できません');
  if (state.guard.doneIds.includes(playerId)) return fail('ALREADY', 'もう選びました');
  return null;
}

/**
 * ①罪の上乗せ: deck=null は参加しない。deck を選ぶと(場の札は払わずに)その山から引くことを表明する。
 * 札は全員がそろってから引いて、せーので一斉にオープンする(本人にも先には見せない)。
 */
export function guardAddJoinV12(state: GameStateV12, playerId: string, deck: V12DeckId | null): V12Result {
  const bad = checkGuard(state, playerId, 'add');
  if (bad !== null) return bad;
  const g = state.guard!;
  const ch = g.choices[playerId]!;
  if (deck === null) {
    g.doneIds.push(playerId);
    maybeResolveGuard(state);
    return { ok: true };
  }
  if (!isV12DeckId(deck) || !hasNumberCard(state, deck) || state.players[playerId]!.blockedDeck === deck) return fail('INVALID_DECK', 'その山からは引けません');
  ch.deck = deck;
  g.doneIds.push(playerId);
  maybeResolveGuard(state);
  return { ok: true };
}

/**
 * ②罪の交換: deck=null は参加しない。deck を選ぶと、場の札を1枚捨てて(payCardId、省略すると★が一番低い札)その山から1枚引く(本人にだけ見える)。
 * そのあと guardSwapKeepV12 で「置く/伏せたまま捨てる」を選ぶ。全員そろったら、せーので一斉に結果。
 */
export function guardSwapV12(state: GameStateV12, playerId: string, deck: V12DeckId | null, payCardId: number | null = null): V12Result {
  const bad = checkGuard(state, playerId, 'swap');
  if (bad !== null) return bad;
  const ch = state.guard!.choices[playerId]!;
  if (ch.drawn !== null) return fail('ALREADY', 'もう引きました。置くか捨てるかを選んでください');
  if (deck === null) {
    state.guard!.doneIds.push(playerId);
    maybeResolveGuard(state);
    return { ok: true };
  }
  const badPay = checkPay(state, playerId, payCardId);
  if (badPay !== null) return badPay;
  if (!isV12DeckId(deck) || !hasNumberCard(state, deck) || state.players[playerId]!.blockedDeck === deck) {
    return fail('INVALID_DECK', 'その山からは引けません');
  }
  ch.deck = deck;
  ch.paid = payField(state.players[playerId]!, state, payCardId);
  ch.drawn = drawNumber(state, deck);
  return { ok: true };
}

/** ②罪の交換: 引いた札を自分の場に置く(keep=true)か、伏せたまま捨てる。 */
export function guardSwapKeepV12(state: GameStateV12, playerId: string, keep: boolean): V12Result {
  const bad = checkGuard(state, playerId, 'swap');
  if (bad !== null) return bad;
  const ch = state.guard!.choices[playerId]!;
  if (ch.drawn === null) return fail('NO_CARD', '先に捨てる札と山を選んで引いてください');
  ch.kept = keep === true;
  state.guard!.doneIds.push(playerId);
  maybeResolveGuard(state);
  return { ok: true };
}

/** ③罪の取引: guess=null は参加しない。数字を2つ言うと、場の札を1枚捨てて(payCardId、省略すると★が一番低い札)挑戦する。 */
export function guardEscapeV12(state: GameStateV12, playerId: string, guess: readonly number[] | null, payCardId: number | null = null): V12Result {
  const bad = checkGuard(state, playerId, 'escape');
  if (bad !== null) return bad;
  const badPay = checkPay(state, playerId, payCardId);
  if (badPay !== null) return badPay;
  if (guess !== null && !validGuess(guess)) return fail('INVALID_GUESS', `${V12_MIN_NUMBER}〜${V12_MAX_NUMBER}の数字を${V12_GUESS_SIZE}つ選んでください`);
  state.guard!.choices[playerId]!.guess = guess === null ? null : [...guess];
  state.guard!.choices[playerId]!.payCardId = payCardId;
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
      if (ch.deck === null) {
        results.push({ ...base, outcome: 'pass' });
        continue;
      }
      // せーので一斉にオープン(ここで初めて引く)。
      const drawn = drawNumber(state, ch.deck);
      const common = { ...base, joined: true, deck: ch.deck, drawn, kept: true };
      if (drawn === null) {
        results.push({ ...common, outcome: 'nothing' });
      } else if (p.status === 'out') {
        // アウト中の人: 札は捨てる。手札と同じ数字でなければ★1(この回戦の点として残る)。
        state.discard.push(drawn);
        const miss = p.hand.some((c) => c.number === drawn.number);
        if (!miss) p.outBonus += V12_ADD_BONUS;
        results.push({ ...common, outcome: miss ? 'outMiss' : 'outBonus' });
      } else if (v12Clashes(p, drawn.number) && !p.pardonUsed) {
        state.pardonQueue.push({ playerId: id, card: drawn, cause: p.hand.some((c) => c.number === drawn.number) ? 'hand' : 'field', from: 'guard', resultIndex: results.length });
        results.push({ ...common, outcome: 'out' });
      } else if (v12Clashes(p, drawn.number)) {
        state.discard.push(drawn);
        results.push({ ...common, outcome: 'out', lostYears: bust(state, p) });
      } else {
        p.field.push({ card: drawn, fromId: null, bonus: V12_ADD_BONUS });
        results.push({ ...common, outcome: 'safe' });
      }
    } else if (g.kind === 'swap') {
      if (ch.deck === null) {
        results.push({ ...base, outcome: 'pass' });
        continue;
      }
      const drawn = ch.drawn;
      const common = { ...base, joined: true, paid: ch.paid, deck: ch.deck, drawn, kept: ch.kept };
      if (drawn === null) {
        results.push({ ...common, outcome: 'nothing' });
      } else if (ch.kept !== true) {
        state.discard.push(drawn);
        results.push({ ...common, outcome: 'discarded' });
      } else if (v12Clashes(p, drawn.number) && !p.pardonUsed) {
        state.pardonQueue.push({ playerId: id, card: drawn, cause: p.hand.some((c) => c.number === drawn.number) ? 'hand' : 'field', from: 'guard', resultIndex: results.length });
        results.push({ ...common, outcome: 'out' });
      } else if (v12Clashes(p, drawn.number)) {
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
      const paid = payField(p, state, ch.payCardId);
      const success = v12GuessHits(p.hand, ch.guess);
      if (success) p.handcuffed = false;
      results.push({ ...base, joined: true, paid, guess: ch.guess, outcome: success ? 'escaped' : 'failed' });
    }
  }
  state.guard = null;
  state.guardFinish = { kind: g.kind, drawerId: g.drawerId, deck: g.deck, results };
  // みのがし札の答え待ちがあれば、そろってからまとめる。
  if (state.pardonQueue.some((a) => a.from === 'guard')) return;
  finishGuard(state);
}

/** 看守イベントの結果をまとめて公開し、引いた人の手番を終える。 */
function finishGuard(state: GameStateV12): void {
  const f = state.guardFinish;
  if (f === null) return;
  state.guardFinish = null;
  const record: V12GuardRecord = { roundNo: state.roundNo, kind: f.kind, drawerId: f.drawerId, deck: f.deck, results: f.results };
  state.lastGuard = record;
  state.events.push({ kind: 'guard', seq: ++state.eventSeq, record });
  state.phase = 'round_active';
  continueAfterGuard(state, f.drawerId);
}

/** 看守のイベントのあと: 引いた人がまだ続けていれば、そのまま手番を続ける(山札が全部尽きたら全員確定)。アウトになっていたら次の人へ。 */
function continueAfterGuard(state: GameStateV12, drawerId: string): void {
  if (!decksEmpty(state) && state.players[drawerId]!.status === 'active') {
    state.currentTurnId = drawerId;
    maybeEndRound(state);
    return;
  }
  afterAction(state, drawerId);
}

// ---------------------------------------------------------------------------
// 回戦の終わり・ゲームの終わり
// ---------------------------------------------------------------------------

function endRound(state: GameStateV12): void {
  const rows: V12RoundSummaryRow[] = state.playerOrder.map((id) => {
    const p = state.players[id]!;
    const uprightBonus = v12UprightBonus(p, state.roundNo);
    const years = v12RoundYears(p) + uprightBonus;
    p.roundScores.push(years);
    p.uprightBonusTotal += uprightBonus;
    p.total += years;
    return {
      playerId: id,
      status: p.status,
      field: p.field,
      tokens: p.tokens,
      years,
      uprightBonus,
      total: p.total,
      hand: p.hand,
      handcuffed: p.handcuffed,
    };
  });
  state.lastRoundSummary = { roundNo: state.roundNo, players: rows };
  state.phase = 'round_end';
  state.currentTurnId = null;
  state.roundResultReadyIds = [];
}

/** 一番多い人が勝ち。同点なら手錠が外れている人が勝ち。それも同じなら同時優勝。 */
export function v12Winners(state: GameStateV12): string[] {
  const best = Math.max(...state.playerOrder.map((id) => v12FinalScore(state.players[id]!)));
  const top = state.playerOrder.filter((id) => v12FinalScore(state.players[id]!) === best);
  const uncuffed = top.filter((id) => !state.players[id]!.handcuffed);
  return uncuffed.length > 0 ? uncuffed : top;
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
