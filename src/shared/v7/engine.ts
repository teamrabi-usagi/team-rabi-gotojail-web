/**
 * ver7(インカの黄金風)のルール層。GameStateV7を直接書き換える関数群(純粋TS、DOM非依存)。
 * 典拠: Notion ver7-draft。ver6(src/shared/game/*)とは状態も関数も共有しない。
 *
 * 流れ: round_active(全員同時にめくる) → dice(手錠が付いている人がダイスを振る) → round_end(全員が読んだら次へ)
 *       → 次のラウンド / game_end。誰かが刑期0年で手錠も外れていれば、dice を飛ばして round_end の後に game_end。
 */

import type { Rng } from '../types.js';
import { isPlayerCount } from '../types.js';

export const V7_RULES_VERSION = 7;
export const V7_TOTAL_ROUNDS = 4;
export const V7_STARTING_SENTENCE = 40;
export const V7_ROUND_TIMER_SECONDS = 300;
export const V7_BASE_OUTS = 3;
/** アウトをこの枚数めくったら、そのラウンドの仮の減刑は0になって終わり。 */
export const V7_OUTS_TO_BUST = 3;
/** OKの目を1つ増やすのに払う刑期(年)。 */
export const V7_KEY_COST = 2;
export const V7_DIE_FACES = 12;
/** 看守カードの次にめくった減刑カードに足す年数。 */
export const V7_GUARD_BONUS = 1;
/** アウトの絵の種類(看守・警報・番犬・サーチライト・鉄格子)。ルール上はすべて同じアウト。 */
export const V7_OUT_ART_COUNT = 5;

export type V7Card =
  | { readonly kind: 'relief'; readonly years: number }
  | { readonly kind: 'out'; readonly art: number }
  | { readonly kind: 'guard' };

export type V7Phase = 'round_active' | 'dice' | 'round_end' | 'game_end';

/** playing: まだめくれる / stopped: やめた(手札を使い切った場合も) / out: アウト3枚 / timeout: 時間切れで確定。 */
export type V7Status = 'playing' | 'stopped' | 'out' | 'timeout';

/** 手札の中身の内訳(本人も知っている。並びだけが分からない)。 */
export interface V7Composition {
  readonly reliefYears: readonly number[];
  readonly outs: number;
  readonly guards: number;
}

export interface V7PlayerState {
  readonly playerId: string;
  readonly seat: number;
  /** 座席順に1〜n。ゲーム中は変えない。 */
  readonly prisonerNumber: number;
  sentence: number;
  cuffed: boolean;
  /** ダイスでこの目が出たら手錠が外れる(昇順)。最初は自分の囚人番号だけ。 */
  okFaces: number[];
  keysBought: number;
  /** これまでのラウンドで確定した減刑の合計(表示用。追加アウトの判定は今の刑期で行う)。 */
  totalRelief: number;
  reliefByRound: number[];
  hand: V7Card[];
  composition: V7Composition;
  flipped: boolean[];
  /** めくった順の手札index。 */
  flipOrder: number[];
  /** このラウンドの仮の減刑。 */
  pending: number;
  outs: number;
  /** 看守をめくった直後。次の1枚を必ずめくる(やめられない)。 */
  forcedFlip: boolean;
  status: V7Status;
  /** dice フェーズでもう振ったか。 */
  rolled: boolean;
  lastRoll: number | null;
}

export interface V7RoundPlayerSummary {
  readonly playerId: string;
  readonly relief: number;
  readonly outs: number;
  readonly status: V7Status;
  readonly sentenceBefore: number;
  readonly sentenceAfter: number;
  readonly hand: readonly V7Card[];
  readonly flipOrder: readonly number[];
  /** dice フェーズの結果(振っていなければnull)。 */
  roll: number | null;
  /** このラウンドの後のダイスで手錠が外れたか。 */
  unlocked: boolean;
}

export interface V7RoundSummary {
  readonly roundNo: number;
  readonly timedOut: boolean;
  readonly players: V7RoundPlayerSummary[];
  /** 刑期0年に届いて、手錠も外れていたので釈放された人(=優勝。ゲームはここで終わる)。 */
  releasedIds: string[];
}

export interface GameStateV7 {
  readonly rulesVersion: 7;
  readonly playerOrder: readonly string[];
  players: Record<string, V7PlayerState>;
  roundNo: number;
  phase: V7Phase;
  roundTimerSeconds: number;
  roundEndsAt: number | null;
  /** dice / round_end の間だけnullでない。 */
  lastRoundSummary: V7RoundSummary | null;
  roundResultReadyIds: string[];
  nextGameReadyIds: string[];
  winnerIds: readonly string[] | null;
}

interface Failure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}
export type V7Result = { readonly ok: true } | Failure;

function fail(code: string, message: string): Failure {
  return { ok: false, code, message };
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

/** ラウンドrの減刑カードの年数(1Rは1・2・3、2Rは2・3・4…)。 */
export function reliefYearsForRound(roundNo: number): number[] {
  return [roundNo, roundNo + 1, roundNo + 2];
}

/**
 * ラウンド開始時点で今の刑期が一番短い人(同点なら全員)。鍵を買って増えた分も含めた今の刑期で比べる。
 * 全員の刑期が同じなら誰もいない(例: 誰も減っていない40年のまま)。
 */
export function sentenceLeaders(players: readonly { playerId: string; sentence: number }[]): string[] {
  const min = Math.min(...players.map((p) => p.sentence));
  if (players.every((p) => p.sentence === min)) return [];
  return players.filter((p) => p.sentence === min).map((p) => p.playerId);
}

/** 手札の内訳。首位(今の刑期が一番短い人)には (ラウンド−1) 枚のアウトを追加する。 */
export function compositionFor(roundNo: number, isLeader: boolean): V7Composition {
  return {
    reliefYears: reliefYearsForRound(roundNo),
    outs: V7_BASE_OUTS + (isLeader ? roundNo - 1 : 0),
    guards: 1,
  };
}

export function buildHand(composition: V7Composition, rng: Rng): V7Card[] {
  const cards: V7Card[] = [
    ...composition.reliefYears.map((years): V7Card => ({ kind: 'relief', years })),
    ...Array.from({ length: composition.outs }, (): V7Card => ({ kind: 'out', art: Math.floor(rng() * V7_OUT_ART_COUNT) })),
    ...Array.from({ length: composition.guards }, (): V7Card => ({ kind: 'guard' })),
  ];
  return shuffle(cards, rng);
}

export function createGameStateV7(playerIds: readonly string[], rng: Rng, now: number): GameStateV7 {
  if (!isPlayerCount(playerIds.length)) {
    throw new Error(`createGameStateV7(): ${playerIds.length} is not a valid player count (2-6)`);
  }
  const players: Record<string, V7PlayerState> = {};
  playerIds.forEach((id, seat) => {
    players[id] = {
      playerId: id,
      seat,
      prisonerNumber: seat + 1,
      sentence: V7_STARTING_SENTENCE,
      cuffed: true,
      okFaces: [seat + 1],
      keysBought: 0,
      totalRelief: 0,
      reliefByRound: [],
      hand: [],
      composition: { reliefYears: [], outs: 0, guards: 0 },
      flipped: [],
      flipOrder: [],
      pending: 0,
      outs: 0,
      forcedFlip: false,
      status: 'playing',
      rolled: false,
      lastRoll: null,
    };
  });
  const state: GameStateV7 = {
    rulesVersion: V7_RULES_VERSION,
    playerOrder: [...playerIds],
    players,
    roundNo: 0,
    phase: 'round_active',
    roundTimerSeconds: V7_ROUND_TIMER_SECONDS,
    roundEndsAt: null,
    lastRoundSummary: null,
    roundResultReadyIds: [],
    nextGameReadyIds: [],
    winnerIds: null,
  };
  startRoundV7(state, rng, now);
  return state;
}

function playersInOrder(state: GameStateV7): V7PlayerState[] {
  return state.playerOrder.map((id) => state.players[id] as V7PlayerState);
}

/** 次のラウンドの手札を配ってround_activeに入り、砂時計を動かし始める。 */
export function startRoundV7(state: GameStateV7, rng: Rng, now: number): void {
  state.roundNo += 1;
  state.phase = 'round_active';
  state.lastRoundSummary = null;
  state.roundResultReadyIds = [];
  const leaders = sentenceLeaders(playersInOrder(state));
  for (const p of playersInOrder(state)) {
    p.composition = compositionFor(state.roundNo, leaders.includes(p.playerId));
    p.hand = buildHand(p.composition, rng);
    p.flipped = p.hand.map(() => false);
    p.flipOrder = [];
    p.pending = 0;
    p.outs = 0;
    p.forcedFlip = false;
    p.status = 'playing';
    p.rolled = false;
    p.lastRoll = null;
  }
  state.roundEndsAt = now + state.roundTimerSeconds * 1000;
}

function getPlayer(state: GameStateV7, playerId: string): V7PlayerState | undefined {
  return state.players[playerId];
}

export type V7FlipResult =
  | { readonly ok: true; readonly card: V7Card; readonly roundEnded: boolean }
  | Failure;

/** 自分の手札のindex番目をめくる。手番はない。看守の直後はやめられず、続けて1枚めくる。 */
export function flipCardV7(state: GameStateV7, playerId: string, index: number, now: number): V7FlipResult {
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'めくれるフェーズではありません');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (p.status !== 'playing') return fail('CANNOT_FLIP', 'このラウンドはもうめくれません');
  if (!Number.isInteger(index) || index < 0 || index >= p.hand.length || p.flipped[index] === true) {
    return fail('INVALID_INDEX', 'そのカードはめくれません');
  }
  const card = p.hand[index] as V7Card;
  const wasForced = p.forcedFlip;
  p.flipped[index] = true;
  p.flipOrder.push(index);
  p.forcedFlip = false;

  if (card.kind === 'relief') {
    p.pending += card.years + (wasForced ? V7_GUARD_BONUS : 0);
  } else if (card.kind === 'out') {
    p.outs += 1;
    if (p.outs >= V7_OUTS_TO_BUST) {
      p.status = 'out';
      p.pending = 0;
    }
  } else {
    p.forcedFlip = true;
  }

  if (p.status === 'playing' && p.flipped.every((f) => f)) {
    p.forcedFlip = false;
    p.status = 'stopped';
  }

  const roundEnded = finishRoundIfReadyV7(state, now, false);
  return { ok: true, card, roundEnded };
}

/** やめる。やめた時点の仮の減刑が確定する。看守の直後はやめられない。 */
export function stopV7(state: GameStateV7, playerId: string, now: number): { readonly ok: true; readonly roundEnded: boolean } | Failure {
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'やめられるフェーズではありません');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (p.status !== 'playing') return fail('CANNOT_STOP', 'このラウンドはもう終わっています');
  if (p.forcedFlip) return fail('FORCED_FLIP', '看守カードの次の1枚は必ずめくります');
  p.status = 'stopped';
  const roundEnded = finishRoundIfReadyV7(state, now, false);
  return { ok: true, roundEnded };
}

/**
 * 全員がやめた/アウトになった、または時間切れなら精算してtrue。
 * 確定した減刑だけ刑期を減らし(0年で止める)、手錠が外れていて刑期0年の人は釈放(優勝)。
 * 釈放が出たら round_end(読んだらゲーム終了)、出なければ dice へ。
 */
export function finishRoundIfReadyV7(state: GameStateV7, now: number, timedOut: boolean): boolean {
  if (state.phase !== 'round_active') return false;
  const players = playersInOrder(state);
  if (!timedOut && players.some((p) => p.status === 'playing')) return false;

  const summaries: V7RoundPlayerSummary[] = players.map((p) => {
    if (p.status === 'playing') {
      p.status = 'timeout';
      p.forcedFlip = false;
    }
    const relief = p.status === 'out' ? 0 : p.pending;
    const sentenceBefore = p.sentence;
    p.sentence = Math.max(0, p.sentence - relief);
    p.totalRelief += relief;
    p.reliefByRound.push(relief);
    return {
      playerId: p.playerId,
      relief,
      outs: p.outs,
      status: p.status,
      sentenceBefore,
      sentenceAfter: p.sentence,
      hand: [...p.hand],
      flipOrder: [...p.flipOrder],
      roll: null,
      unlocked: false,
    };
  });

  // 砂時計の持ち越し(ver6と同じ): 時間切れなら次は満タン、そうでなければ残り時間をそのまま。
  const remainingMs = state.roundEndsAt !== null ? Math.max(0, state.roundEndsAt - now) : state.roundTimerSeconds * 1000;
  state.roundTimerSeconds = timedOut ? V7_ROUND_TIMER_SECONDS : Math.ceil(remainingMs / 1000);
  state.roundEndsAt = null;

  const releasedIds = players.filter((p) => !p.cuffed && p.sentence === 0).map((p) => p.playerId);
  state.lastRoundSummary = { roundNo: state.roundNo, timedOut, players: summaries, releasedIds };
  state.roundResultReadyIds = [];
  for (const p of players) {
    p.rolled = false;
    p.lastRoll = null;
  }
  if (releasedIds.length > 0) {
    state.winnerIds = releasedIds;
    state.phase = 'round_end';
  } else {
    state.phase = 'dice';
    finishDiceIfReady(state);
  }
  return true;
}

/** OKの目を1つ買う(刑期+2年)。手錠が付いていて、まだこのダイスを振っていない間ならいつでも。 */
export function buyKeyV7(state: GameStateV7, playerId: string, face: number): V7Result {
  if (state.phase === 'game_end') return fail('INVALID_PHASE', 'ゲームは終わっています');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (!p.cuffed) return fail('NOT_CUFFED', '手錠はもう外れています');
  if (p.rolled) return fail('ALREADY_ROLLED', 'もうダイスを振りました');
  if (!Number.isInteger(face) || face < 1 || face > V7_DIE_FACES || p.okFaces.includes(face)) {
    return fail('INVALID_FACE', 'その目は選べません');
  }
  p.okFaces.push(face);
  p.okFaces.sort((a, b) => a - b);
  p.sentence += V7_KEY_COST;
  p.keysBought += 1;
  return { ok: true };
}

/** 買う目を決めていないとき(CPUなど)用: まだOKでない一番小さい目。 */
export function firstFreeFace(okFaces: readonly number[]): number | null {
  for (let f = 1; f <= V7_DIE_FACES; f++) if (!okFaces.includes(f)) return f;
  return null;
}

/** 12面ダイスを振る。OKの目が出たら手錠が外れる。 */
export function rollDieV7(state: GameStateV7, playerId: string, rng: Rng): { readonly ok: true; readonly roll: number; readonly unlocked: boolean } | Failure {
  if (state.phase !== 'dice') return fail('INVALID_PHASE', 'ダイスを振るフェーズではありません');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (!p.cuffed) return fail('NOT_CUFFED', '手錠はもう外れています');
  if (p.rolled) return fail('ALREADY_ROLLED', 'もうダイスを振りました');
  const roll = 1 + Math.floor(rng() * V7_DIE_FACES);
  const unlocked = p.okFaces.includes(roll);
  p.rolled = true;
  p.lastRoll = roll;
  if (unlocked) p.cuffed = false;
  const row = state.lastRoundSummary?.players.find((s) => s.playerId === playerId);
  if (row !== undefined) {
    row.roll = roll;
    row.unlocked = unlocked;
  }
  finishDiceIfReady(state);
  return { ok: true, roll, unlocked };
}

/** 手錠が付いている全員が振り終えたら round_end(読んだら次へ)。ここで手錠が外れて刑期0年の人も釈放。 */
function finishDiceIfReady(state: GameStateV7): void {
  if (state.phase !== 'dice') return;
  const players = playersInOrder(state);
  if (players.some((p) => p.cuffed && !p.rolled)) return;
  const released = players.filter((p) => !p.cuffed && p.sentence === 0).map((p) => p.playerId);
  if (released.length > 0) {
    state.winnerIds = released;
    if (state.lastRoundSummary !== null) state.lastRoundSummary.releasedIds = released;
  }
  state.phase = 'round_end';
  state.roundResultReadyIds = [];
}

export function markRoundResultReadV7(state: GameStateV7, playerId: string): V7Result {
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'ラウンドの結果を表示中ではありません');
  if (getPlayer(state, playerId) === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (!state.roundResultReadyIds.includes(playerId)) state.roundResultReadyIds.push(playerId);
  return { ok: true };
}

/** round_endから先へ: 釈放が出ていた、または最終ラウンドの後なら結果発表、それ以外は次のラウンド。 */
export function advanceFromRoundEndV7(state: GameStateV7, rng: Rng, now: number): V7Result {
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'ラウンドの結果を表示中ではありません');
  if (state.winnerIds !== null || state.roundNo >= V7_TOTAL_ROUNDS) {
    state.lastRoundSummary = null;
    state.roundResultReadyIds = [];
    if (state.winnerIds === null) state.winnerIds = decideWinnersV7(playersInOrder(state));
    state.phase = 'game_end';
  } else {
    startRoundV7(state, rng, now);
  }
  return { ok: true };
}

/** 手錠が外れている人の中で刑期が一番少ない人(同点は同時優勝)。誰も外せなかったら全員の中で。 */
export function decideWinnersV7(players: readonly { playerId: string; sentence: number; cuffed: boolean }[]): string[] {
  const free = players.filter((p) => !p.cuffed);
  const pool = free.length > 0 ? free : players;
  const min = Math.min(...pool.map((p) => p.sentence));
  return pool.filter((p) => p.sentence === min).map((p) => p.playerId);
}

export function markReadyForNextGameV7(state: GameStateV7, playerId: string): V7Result {
  if (state.phase !== 'game_end') return fail('INVALID_PHASE', 'まだゲームが終わっていません');
  if (getPlayer(state, playerId) === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (!state.nextGameReadyIds.includes(playerId)) state.nextGameReadyIds.push(playerId);
  return { ok: true };
}
