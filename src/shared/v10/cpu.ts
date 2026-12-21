/**
 * ver10 の CPU の思考(純粋TS)。材料は本人視点のビュー(toV10View(state, 本人))だけ。
 * 自分の手札は見えないので、見えている札(他人の手札・全員の手元・捨て札)から「自分の手札3枚」の見込みを数える。
 * - easy: ランダム寄り(適当に止め、適当な札を抜く。言い当ても見込みに比例したくじ引き)。
 * - normal: 見えている枚数から、その数字が自分の手札にある見込み(=アウトの危険)を数え、
 *   (1−危険)×★ と 危険×手元の★ を比べて、得なら一番得な札を抜く。損なら止める。
 * - hard: normal に加えて、並び位置の手がかり(抜かれた札と補充の位置 = view.myHandBounds)で自分の手札の候補を絞る。
 * 言い当ては外れても罰がないので、どのレベルも必ず一番ありそうな3枚を言う(easy はくじ引き)。
 */

import type { Rng } from '../types.js';
import type { CpuLevel } from '../cpu/cpuPlayer.js';
import { V10_MAX_NUMBER, V10_MIN_NUMBER, v10CopiesOf } from './engine.js';
import type { V10SlotBounds, V10View } from './view.js';

export type V10CpuAction =
  | { readonly type: 'draw'; readonly targetId: string; readonly index: number }
  | { readonly type: 'stop' }
  | { readonly type: 'challenge'; readonly guess: readonly number[] }
  | { readonly type: 'readRoundResult' }
  | { readonly type: 'readyNextGame' };

export interface V10CpuContext {
  readonly playerId: string;
  readonly level: CpuLevel;
  readonly view: V10View;
  readonly rng: Rng;
}

/** 本人に見えていない、数字ごとの枚数(山札・除いた札・自分の手札のどこか)。添字=数字。 */
export function v10UnseenCounts(view: V10View): number[] {
  const unseen: number[] = [];
  for (let n = V10_MIN_NUMBER; n <= V10_MAX_NUMBER; n++) unseen[n] = v10CopiesOf(n);
  const see = (n: number): void => {
    unseen[n] = Math.max(0, unseen[n]! - 1);
  };
  for (const p of view.players) {
    for (const c of p.hand ?? []) see(c.number);
    for (const c of p.kept) see(c.number);
  }
  for (const c of view.discard) see(c.number);
  return unseen;
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

export interface V10HandCandidate {
  readonly numbers: readonly [number, number, number];
  readonly weight: number;
}

/** 自分の手札(昇順の3枚)の候補と、その起こりやすさ。bounds を渡すと並び位置の手がかりで絞る。 */
export function v10HandCandidates(unseen: readonly number[], bounds: readonly V10SlotBounds[] | null): V10HandCandidate[] {
  const inRange = (i: number, n: number): boolean => bounds === null || bounds[i] === undefined || (n >= bounds[i]!.lo && n <= bounds[i]!.hi);
  const out: V10HandCandidate[] = [];
  for (let a = V10_MIN_NUMBER; a <= V10_MAX_NUMBER; a++) {
    if (!inRange(0, a)) continue;
    for (let b = a; b <= V10_MAX_NUMBER; b++) {
      if (!inRange(1, b)) continue;
      for (let c = b; c <= V10_MAX_NUMBER; c++) {
        if (!inRange(2, c)) continue;
        const counts = new Map<number, number>();
        for (const n of [a, b, c]) counts.set(n, (counts.get(n) ?? 0) + 1);
        let w = 1;
        for (const [n, k] of counts) w *= choose(unseen[n] ?? 0, k);
        if (w > 0) out.push({ numbers: [a, b, c], weight: w });
      }
    }
  }
  return out;
}

/** その数字が自分の手札にある見込み。 */
export function v10HandHasProb(candidates: readonly V10HandCandidate[], number: number): number {
  const total = candidates.reduce((s, c) => s + c.weight, 0);
  if (total === 0) return 0;
  return candidates.filter((c) => c.numbers.includes(number)).reduce((s, c) => s + c.weight, 0) / total;
}

function candidatesFor(view: V10View, level: CpuLevel): V10HandCandidate[] {
  const unseen = v10UnseenCounts(view);
  if (level === 'hard') {
    const narrowed = v10HandCandidates(unseen, view.myHandBounds);
    if (narrowed.length > 0) return narrowed;
  }
  return v10HandCandidates(unseen, null);
}

function bestGuess(candidates: readonly V10HandCandidate[]): number[] {
  let best = candidates[0];
  for (const c of candidates) if (best === undefined || c.weight > best.weight) best = c;
  return best === undefined ? [1, 2, 3] : [...best.numbers];
}

function lotteryGuess(candidates: readonly V10HandCandidate[], rng: Rng): number[] {
  const total = candidates.reduce((s, c) => s + c.weight, 0);
  let r = rng() * total;
  for (const c of candidates) {
    r -= c.weight;
    if (r <= 0) return [...c.numbers];
  }
  return bestGuess(candidates);
}

export function decideV10CpuAction(ctx: V10CpuContext): V10CpuAction | null {
  const { view, playerId, rng, level } = ctx;
  if (view.phase === 'round_end') {
    return view.roundResultReadyIds.includes(playerId) ? null : { type: 'readRoundResult' };
  }
  if (view.phase === 'game_end') {
    return view.nextGameReadyIds.includes(playerId) ? null : { type: 'readyNextGame' };
  }
  if (view.challengerId === playerId) {
    const candidates = candidatesFor(view, level);
    return { type: 'challenge', guess: level === 'easy' ? lotteryGuess(candidates, rng) : bestGuess(candidates) };
  }
  if (view.turnPlayerId !== playerId) return null;
  const me = view.players.find((p) => p.playerId === playerId);
  if (me === undefined) return null;
  const options = view.players
    .filter((p) => p.playerId !== playerId && p.status === 'active')
    .flatMap((p) => (p.hand ?? []).map((card, index) => ({ targetId: p.playerId, index, card })));
  if (options.length === 0) return { type: 'stop' };

  if (level === 'easy') {
    if (rng() < 0.1 + 0.12 * me.kept.length) return { type: 'stop' };
    const pick = options[Math.floor(rng() * options.length)]!;
    return { type: 'draw', targetId: pick.targetId, index: pick.index };
  }

  const candidates = candidatesFor(view, level);
  const keptNumbers = new Set(me.kept.map((c) => c.number));
  const keptStars = me.roundYears;
  let best: { targetId: string; index: number; value: number } | null = null;
  for (const o of options) {
    const risk = keptNumbers.has(o.card.number) ? 1 : v10HandHasProb(candidates, o.card.number);
    const value = (1 - risk) * o.card.stars - risk * keptStars;
    if (best === null || value > best.value) best = { targetId: o.targetId, index: o.index, value };
  }
  if (best === null || best.value <= 0) return { type: 'stop' };
  return { type: 'draw', targetId: best.targetId, index: best.index };
}

export function v10CpuActionDelayMs(action: V10CpuAction, rng: Rng): number {
  const between = (min: number, max: number): number => Math.round(min + rng() * (max - min));
  switch (action.type) {
    case 'draw':
    case 'stop':
      return between(900, 2000);
    case 'challenge':
      return between(1500, 3000);
    case 'readRoundResult':
      return between(2500, 5000);
    case 'readyNextGame':
      return between(1500, 3000);
  }
}
