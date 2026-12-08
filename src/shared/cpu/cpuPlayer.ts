/**
 * CPUプレイヤーの思考(純粋TS)。サーバーのCPU駆動(src/server/game/cpuDriver.ts)とテストから使う。
 *
 * ズルをしないように、判断の材料は人間のプレイヤーに届くものと同じ「公開state」と
 * 「本人視点の手札ビュー」(自分の未めくり札は隠れている)だけにする。
 *
 * 強さは3段階(オーナー決定 2026-12-08):
 * - easy: 番号を見ずに勘でめくる(慎重すぎるか、無謀か)。看守の答えは嘘が多い。チャンスはランダム。
 * - normal: 見えている札から次がセーフの確率をだいたい出し、0.6〜0.7前後で止める。看守はときどき嘘。チャンスはときどき狙う。
 * - hard: 見えている札と自分がめくった札から、自分の残り+除外6枚の組み合わせを数えて正確な確率で判断(0.65)。
 *   看守の答えは相手に不利な嘘。チャンスは相手の状況で狙った位置に入れる。
 */

import type { PlayerCount, Rng } from '../types.js';
import { isPlayerCount } from '../types.js';
import { MAIN_POOL_BY_PLAYER_COUNT, SAFE_NUMBER_MAX, SAFE_NUMBER_MIN } from '../rules/deck.js';
import { INSERTION_SLOT_COUNT, luckyRecipientSeat } from '../rules/luckyPlacement.js';
import type { HandCardView, HandsView, PlayerHandView } from '../game/handsView.js';
import type { PublicGameState } from '../game/publicState.js';

export type CpuLevel = 'easy' | 'normal' | 'hard';

export const CPU_LEVELS: readonly CpuLevel[] = ['easy', 'normal', 'hard'];

export function isCpuLevel(value: unknown): value is CpuLevel {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export const CPU_LEVEL_LABELS: Readonly<Record<CpuLevel, string>> = {
  easy: 'よわい',
  normal: 'ふつう',
  hard: 'つよい',
};

/** 看守イベントの回答として選べる範囲(クライアントのボタンと同じ1〜8)。 */
export const GUARD_ANSWER_MIN = 1;
export const GUARD_ANSWER_MAX = 8;

export type CpuAction =
  | { readonly type: 'placeLucky'; readonly position: number }
  | { readonly type: 'flip' }
  | { readonly type: 'stop'; readonly chat: string | null }
  | { readonly type: 'answerGuard'; readonly count: number }
  | { readonly type: 'readRoundResult' }
  | { readonly type: 'readyNextGame' };

/** ラウンドごとに決め直す「気分」。CPU1人につき1つ持たせ、decideCpuAction()が書き換える。 */
export interface CpuMemory {
  roundNo: number;
  /** easy: このラウンドでめくるつもりの枚数。 */
  targetFlips: number;
  /** normal/hard: これ以上の確率ならめくる。 */
  threshold: number;
}

export function createCpuMemory(): CpuMemory {
  return { roundNo: -1, targetFlips: 0, threshold: 0 };
}

export interface CpuContext {
  readonly playerId: string;
  readonly level: CpuLevel;
  readonly publicState: PublicGameState;
  /** このCPU本人の視点の手札ビュー(toHandsView(state, playerId))。 */
  readonly handsView: HandsView;
  readonly memory: CpuMemory;
  readonly rng: Rng;
}

const STOP_CHAT_LINES: readonly string[] = ['まだいけたけどね', '今日はこのへんで', 'ボムの気配がする…', '勝ったな', 'ふっ…'];

function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

function clampAnswer(n: number): number {
  return Math.max(GUARD_ANSWER_MIN, Math.min(GUARD_ANSWER_MAX, n));
}

function handOf(view: HandsView, playerId: string): PlayerHandView | undefined {
  return view.hands.find((h) => h.playerId === playerId);
}

function isDone(hand: PlayerHandView): boolean {
  return hand.busted || hand.stopped || hand.flippedCount >= hand.cardCount;
}

function actsAsBombView(card: HandCardView): boolean {
  return card.revealed && (card.kind === 'bomb' || (card.kind === 'lucky' && card.chanceRole === 'bomb'));
}

/**
 * 今このCPUがすべき行動。何もしなくてよい(待つだけ)ならnull。
 * memoryはラウンドが変わったときに書き換える。
 */
export function decideCpuAction(ctx: CpuContext): CpuAction | null {
  const { publicState: pub, handsView, playerId } = ctx;

  switch (pub.phase) {
    case 'round_setup':
      return pub.pendingLuckyPlacementOwners.includes(playerId) ? { type: 'placeLucky', position: chooseLuckyPosition(ctx) } : null;

    case 'round_active': {
      if (pub.pendingGuardEvent !== null) {
        return pub.pendingGuardEvent.targetPlayerId === playerId ? { type: 'answerGuard', count: chooseGuardAnswer(ctx) } : null;
      }
      const own = handOf(handsView, playerId);
      if (own === undefined || !own.handReady || isDone(own)) {
        return null;
      }
      if (shouldFlip(ctx, own)) {
        return { type: 'flip' };
      }
      return { type: 'stop', chat: ctx.level !== 'easy' && ctx.rng() < 0.15 ? pick(ctx.rng, STOP_CHAT_LINES) : null };
    }

    case 'round_end':
      return pub.roundResultReadyIds.includes(playerId) ? null : { type: 'readRoundResult' };

    case 'game_end':
      return pub.nextGameReadyIds.includes(playerId) ? null : { type: 'readyNextGame' };
  }
}

// ---------------------------------------------------------------------------
// めくる/やめる
// ---------------------------------------------------------------------------

function refreshMemory(ctx: CpuContext): void {
  const { memory, rng, level } = ctx;
  if (memory.roundNo === ctx.publicState.roundNo) {
    return;
  }
  memory.roundNo = ctx.publicState.roundNo;
  // easy: 慎重すぎる(1〜2枚)か、無謀(5〜8枚)かを半々で。
  memory.targetFlips = rng() < 0.5 ? randInt(rng, 1, 2) : randInt(rng, 5, 8);
  memory.threshold = level === 'hard' ? 0.65 : 0.6 + rng() * 0.1;
}

function shouldFlip(ctx: CpuContext, own: PlayerHandView): boolean {
  refreshMemory(ctx);
  const { memory, level } = ctx;

  if (level === 'easy') {
    return own.flippedCount < memory.targetFlips;
  }

  const counts = unseenCounts(ctx);
  if (counts === null) {
    return false;
  }

  if (level === 'normal') {
    // だいたいの確率: 残りの自分の札を「見えていない札から独立に引く」とみなす。ぶれも少し入れる。
    const p = approxNextSafeProbability(counts) + (ctx.rng() - 0.5) * 0.1;
    return p >= memory.threshold;
  }

  // hard: チャンスの直後(次がセーフなら刑期が返る)は少し攻める。
  const threshold = own.luckyBonusPending ? memory.threshold - 0.1 : memory.threshold;
  return exactNextSafeProbability(counts) >= threshold;
}

/** 自分の未めくり札の推定に必要な数。 */
export interface UnseenCounts {
  /** 自分の残りのメイン札(チャンス以外)の枚数。 */
  readonly remainingMain: number;
  /** 自分の残りのメイン札になりうる、見えていないセーフ札の枚数(最後にめくった番号以下のもの)。 */
  readonly eligibleSafe: number;
  /** 見えていないボムの枚数。 */
  readonly bombs: number;
  /** 自分のチャンスカードがまだめくられていないか。 */
  readonly luckyUnflipped: boolean;
  /** 自分の未めくりの札の総数(チャンス込み)。 */
  readonly remainingSlots: number;
}

/**
 * 山の構成から「見えている札」(他人の手札全部+自分がめくった札)を引き、自分の残りになりうる札を数える。
 * 自分の7枚はセーフが番号の大きい順→ボムの順に並ぶので、残りのセーフは最後にめくった番号以下に限られる。
 */
export function unseenCounts(ctx: Pick<CpuContext, 'playerId' | 'handsView'>): UnseenCounts | null {
  const n = ctx.handsView.hands.length;
  if (!isPlayerCount(n)) {
    return null;
  }
  const own = handOf(ctx.handsView, ctx.playerId);
  if (own === undefined || !own.handReady) {
    return null;
  }

  const comp = MAIN_POOL_BY_PLAYER_COUNT[n as PlayerCount];
  const safeByNumber = comp.plainByNumber.map((q) => q + (comp.guardSafe > 0 ? 1 : 0));
  let bombs = comp.bomb;
  const removeCard = (card: HandCardView): void => {
    if (!card.revealed || card.kind === 'lucky') {
      return;
    }
    if (card.kind === 'bomb') {
      bombs -= 1;
    } else if (card.number !== null) {
      safeByNumber[card.number - SAFE_NUMBER_MIN] = (safeByNumber[card.number - SAFE_NUMBER_MIN] as number) - 1;
    }
  };

  for (const hand of ctx.handsView.hands) {
    if (hand.playerId !== ctx.playerId) {
      hand.cards.forEach(removeCard);
    }
  }

  let flippedMain = 0;
  let lastNumber = SAFE_NUMBER_MAX;
  let luckyUnflipped = true;
  for (const card of own.cards.slice(0, own.flippedCount)) {
    if (!card.revealed) {
      continue;
    }
    if (card.kind === 'lucky') {
      luckyUnflipped = false;
      continue;
    }
    flippedMain += 1;
    if (card.number !== null) {
      lastNumber = card.number;
    }
    removeCard(card);
  }

  const eligibleSafe = safeByNumber.slice(0, lastNumber - SAFE_NUMBER_MIN + 1).reduce((a, b) => a + Math.max(0, b), 0);
  return {
    remainingMain: Math.max(0, 7 - flippedMain),
    eligibleSafe,
    bombs: Math.max(0, bombs),
    luckyUnflipped,
    remainingSlots: own.cardCount - own.flippedCount,
  };
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) {
    return 0;
  }
  let result = 1;
  for (let i = 0; i < k; i++) {
    result = (result * (n - i)) / (i + 1);
  }
  return result;
}

/**
 * 次の1枚がセーフである正確な確率(hard用)。
 * 自分の残りのメイン札は、見えていない札のうち「最後にめくった番号以下のセーフ+ボム」から一様に選ばれた r 枚とみなせる
 * (それより大きい番号のセーフは並び順の制約で除外6枚の側にある)。次のメイン札がボムなのは r 枚が全部ボムのときだけ。
 * チャンスはまだめくっていなければ残りの位置のどこかに等確率でいるとみなし、次がチャンスなら必ずセーフ
 * (最初のボムより前にしか来られないため。直前ならセーフ扱い、それより前ならチャンス扱い)。
 */
export function exactNextSafeProbability(c: UnseenCounts): number {
  if (c.remainingSlots <= 0) {
    return 0;
  }
  const r = c.remainingMain;
  const pMainSafe = r === 0 ? 1 : 1 - choose(c.bombs, r) / Math.max(1, choose(c.eligibleSafe + c.bombs, r));
  const pLuckyNext = c.luckyUnflipped ? 1 / c.remainingSlots : 0;
  return pLuckyNext + (1 - pLuckyNext) * pMainSafe;
}

/** だいたいの確率(normal用): 残りの各札を独立に引いたとみなす。チャンスは考えない。 */
export function approxNextSafeProbability(c: UnseenCounts): number {
  const total = c.eligibleSafe + c.bombs;
  if (c.remainingMain === 0 || total === 0) {
    return 1;
  }
  return 1 - Math.pow(c.bombs / total, c.remainingMain);
}

// ---------------------------------------------------------------------------
// チャンスの差し込み
// ---------------------------------------------------------------------------

function chooseLuckyPosition(ctx: CpuContext): number {
  const { publicState: pub, handsView, playerId, rng, level } = ctx;
  const n = handsView.hands.length;
  const own = handOf(handsView, playerId);
  const recipient = own === undefined || !isPlayerCount(n) ? undefined : handsView.hands[luckyRecipientSeat(own.seat, n as PlayerCount)];
  if (recipient === undefined) {
    return 0;
  }

  const cards = recipient.cards;
  const safeCount = cards.filter((c) => c.revealed && c.kind !== 'bomb').length;
  // 全部ボムなら先頭しか選べない。
  if (safeCount === 0) {
    return 0;
  }
  const beforeBomb = safeCount; // ボムの直前(=ただのセーフ。相手は1枚多くめくらないと順位で負ける)
  const insideBombs = INSERTION_SLOT_COUNT - 1; // ボムの中(=ボム扱い。生き残れば1枚返る)
  const random = randInt(rng, 0, INSERTION_SLOT_COUNT - 1);

  if (level === 'easy') {
    return random;
  }
  if (level === 'normal') {
    return rng() < 0.3 ? beforeBomb : random;
  }

  // hard: 相手の状況で選ぶ。
  const sentenceOf = (id: string): number => pub.players.find((p) => p.playerId === id)?.sentence ?? 0;
  const mySentence = sentenceOf(playerId);
  const theirSentence = sentenceOf(recipient.playerId);
  const others = pub.players.filter((p) => p.playerId !== playerId && p.playerId !== recipient.playerId);
  const leaderSentence = Math.min(...others.map((p) => p.sentence), Number.POSITIVE_INFINITY);
  const hasBomb = safeCount < cards.length;

  // 相手が自分のライバル(刑期が自分と同じくらいか少ない)なら、ボムの直前に入れて
  // 「セーフを1枚増やす」。止まれば残りが増えて順位が落ち、めくり切ろうとすればボムに近づく。
  if (theirSentence <= mySentence + 1 || !hasBomb) {
    return beforeBomb;
  }
  // 相手が大きく遅れていて、別の誰かが先頭にいるなら、ボムの中に入れて生還ボーナスを与え、先頭との差を縮めさせる
  // (相手のセーフは増やさないので、相手は早く止まりやすく、順位争いでは先頭の人が不利になる)。
  if (leaderSentence < mySentence) {
    return insideBombs;
  }
  return beforeBomb;
}

// ---------------------------------------------------------------------------
// 看守イベントの回答
// ---------------------------------------------------------------------------

/** 隣人が「あと何枚捨てられるか」の本当の値(次のボムまでのセーフの枚数)。 */
export function trueSafeRun(hand: PlayerHandView): number {
  if (hand.busted || hand.stopped) {
    return 0;
  }
  let count = 0;
  for (const card of hand.cards.slice(hand.flippedCount)) {
    if (!card.revealed || actsAsBombView(card)) {
      break;
    }
    count += 1;
  }
  return count;
}

function chooseGuardAnswer(ctx: CpuContext): number {
  const { publicState: pub, handsView, rng, level } = ctx;
  const neighborId = pub.pendingGuardEvent?.neighborPlayerId;
  const neighbor = neighborId === undefined ? undefined : handOf(handsView, neighborId);
  const truth = neighbor === undefined ? randInt(rng, GUARD_ANSWER_MIN, 4) : trueSafeRun(neighbor);

  const randomLie = (): number => {
    const candidates: number[] = [];
    for (let v = GUARD_ANSWER_MIN; v <= GUARD_ANSWER_MAX; v++) {
      if (v !== truth) candidates.push(v);
    }
    return pick(rng, candidates);
  };

  if (level === 'easy') {
    return rng() < 0.7 ? randomLie() : clampAnswer(truth);
  }
  if (level === 'normal') {
    if (rng() >= 0.3) {
      return clampAnswer(truth);
    }
    return clampAnswer(truth + (rng() < 0.5 ? -1 : 1) * randInt(rng, 1, 2));
  }

  // hard: もうめくらない相手には本当のことを言っておく(信用を稼ぐ)。
  if (neighbor === undefined || isDone(neighbor)) {
    return clampAnswer(truth);
  }
  // ボムが近いなら「まだいける」と言ってボムを引かせ、遠いなら少なく言って早めに止めさせる(残りが多いほど順位が落ちる)。
  if (truth <= 1) {
    return clampAnswer(truth + randInt(rng, 2, 3));
  }
  return clampAnswer(truth - randInt(rng, 2, 3));
}

// ---------------------------------------------------------------------------
// 人間らしい間
// ---------------------------------------------------------------------------

/** 行動するまでの待ち時間(ms)。めくりは0.8〜2.5秒。 */
export function cpuActionDelayMs(action: CpuAction, rng: Rng): number {
  const between = (min: number, max: number): number => Math.round(min + rng() * (max - min));
  switch (action.type) {
    case 'flip':
    case 'stop':
      return between(800, 2500);
    case 'placeLucky':
      return between(1200, 3500);
    case 'answerGuard':
      return between(1500, 3500);
    case 'readRoundResult':
      return between(2000, 4500);
    case 'readyNextGame':
      return between(2000, 4000);
  }
}

