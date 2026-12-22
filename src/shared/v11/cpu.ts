/**
 * ver11 の CPU の思考(純粋TS)。材料は本人視点のビュー(toV11View(state, 本人))だけ。
 * 自分の手札は見えないので、見えている札(他人の手札・全員の手元・捨て札・引いた札)から「自分の手札3枚」の見込みを数える(ver10 の数え方を使う)。
 * - easy: ランダム寄り(適当に止め、置くか渡すかも半々、渡す相手もランダム)。
 * - normal: 引いた札が自分の手札にある見込み(=危険)を数え、置く(★×(1−危険) − 危険×今の★)・渡す(山分けの値)・捨てる(0)を比べる。
 *   ★が10以上たまったら止める(残り自分だけなら5以上)。
 * - hard: normal に加えて、止めるかどうかを「次の1枚の期待値(置く/渡すの良い方の平均)」で決め、渡す相手は点の低い人を選ぶ。
 * 言い当ては外れても罰がないので、easy はくじ引き、normal/hard は一番ありそうな3枚を言う。
 */

import type { Rng } from '../types.js';
import type { CpuLevel } from '../cpu/cpuPlayer.js';
import { buildV10Deck, V10_MAX_NUMBER, V10_MIN_NUMBER, v10CopiesOf } from '../v10/engine.js';
import { v10HandCandidates, v10HandHasProb, type V10HandCandidate } from '../v10/cpu.js';
import { v11ShareOf, type V11Card } from './engine.js';
import type { V11PlayerView, V11View } from './view.js';

export type V11CpuAction =
  | { readonly type: 'draw' }
  | { readonly type: 'stop' }
  | { readonly type: 'place'; readonly toId: string | null }
  | { readonly type: 'discard' }
  | { readonly type: 'challenge'; readonly guess: readonly number[] }
  | { readonly type: 'readRoundResult' }
  | { readonly type: 'readyNextGame' };

export interface V11CpuContext {
  readonly playerId: string;
  readonly level: CpuLevel;
  readonly view: V11View;
  readonly rng: Rng;
}

const FULL_DECK = buildV10Deck();

/** 本人に見えている札の id。 */
function visibleIds(view: V11View): Set<number> {
  const ids = new Set<number>();
  for (const p of view.players) {
    for (const c of p.hand ?? []) ids.add(c.id);
    for (const k of p.kept) ids.add(k.card.id);
  }
  for (const c of view.discard) ids.add(c.id);
  if (view.pendingCard !== null) ids.add(view.pendingCard.id);
  return ids;
}

/** 本人に見えていない、数字ごとの枚数(添字=数字)。 */
export function v11UnseenCounts(view: V11View): number[] {
  const unseen: number[] = [];
  for (let n = V10_MIN_NUMBER; n <= V10_MAX_NUMBER; n++) unseen[n] = v10CopiesOf(n);
  const seen = visibleIds(view);
  for (const c of FULL_DECK) if (seen.has(c.id)) unseen[c.number] = Math.max(0, unseen[c.number]! - 1);
  return unseen;
}

function candidates(view: V11View): V10HandCandidate[] {
  return v10HandCandidates(v11UnseenCounts(view), null);
}

/** 自分の手元に置いたときの危険(自分の手札か手元に同じ数字がある見込み)。 */
export function v11SelfRisk(me: V11PlayerView, cands: readonly V10HandCandidate[], number: number): number {
  if (me.kept.some((k) => k.card.number === number)) return 1;
  return v10HandHasProb(cands, number);
}

/** 自分の手元に置いたときの見込み(★)。 */
export function v11SelfValue(me: V11PlayerView, cands: readonly V10HandCandidate[], card: V11Card): number {
  const risk = v11SelfRisk(me, cands, card.number);
  return (1 - risk) * card.stars - risk * me.roundYears;
}

/** その札を渡せる相手(ビューから計算。他人の手札は見えている)。 */
function giveTargetsFor(view: V11View, me: string, card: V11Card): V11PlayerView[] {
  return view.players.filter(
    (p) => p.playerId !== me && p.status === 'active' && !(p.hand ?? []).some((c) => c.number === card.number) && !p.kept.some((k) => k.card.number === card.number),
  );
}

function lowestScorer(targets: readonly V11PlayerView[]): V11PlayerView {
  return targets.reduce((a, b) => (b.total + b.roundYears < a.total + a.roundYears ? b : a));
}

function bestGuess(cands: readonly V10HandCandidate[]): number[] {
  let best = cands[0];
  for (const c of cands) if (best === undefined || c.weight > best.weight) best = c;
  return best === undefined ? [1, 2, 3] : [...best.numbers];
}

function lotteryGuess(cands: readonly V10HandCandidate[], rng: Rng): number[] {
  const total = cands.reduce((s, c) => s + c.weight, 0);
  let r = rng() * total;
  for (const c of cands) {
    r -= c.weight;
    if (r <= 0) return [...c.numbers];
  }
  return bestGuess(cands);
}

/** 次の1枚を引いたときの見込み(置く/渡すの良い方の平均)。 */
export function v11NextDrawValue(view: V11View, me: V11PlayerView): number {
  const seen = visibleIds(view);
  const pool = FULL_DECK.filter((c) => !seen.has(c.id));
  if (pool.length === 0) return 0;
  const cands = candidates(view);
  let sum = 0;
  for (const c of pool) {
    const self = v11SelfValue(me, cands, c);
    const give = giveTargetsFor(view, me.playerId, c).length > 0 ? v11ShareOf(c.stars) : -Infinity;
    sum += Math.max(self, give);
  }
  return sum / pool.length;
}

export function decideV11CpuAction(ctx: V11CpuContext): V11CpuAction | null {
  const { view, playerId, rng, level } = ctx;
  if (view.phase === 'round_end') {
    return view.roundResultReadyIds.includes(playerId) ? null : { type: 'readRoundResult' };
  }
  if (view.phase === 'game_end') {
    return view.nextGameReadyIds.includes(playerId) ? null : { type: 'readyNextGame' };
  }
  if (view.challengerId === playerId) {
    const cands = candidates(view);
    return { type: 'challenge', guess: level === 'easy' ? lotteryGuess(cands, rng) : bestGuess(cands) };
  }
  if (view.turnPlayerId !== playerId) return null;
  const me = view.players.find((p) => p.playerId === playerId);
  if (me === undefined) return null;

  // 引いた札を置く。
  if (view.pendingCard !== null) {
    const card = view.pendingCard;
    const targets = view.players.filter((p) => view.giveTargets.includes(p.playerId));
    if (level === 'easy') {
      if (targets.length > 0 && rng() < 0.5) return { type: 'place', toId: targets[Math.floor(rng() * targets.length)]!.playerId };
      if (rng() < 0.1) return { type: 'discard' };
      return { type: 'place', toId: null };
    }
    const self = v11SelfValue(me, candidates(view), card);
    const give = targets.length > 0 ? v11ShareOf(card.stars) : -Infinity;
    if (give > self) {
      const to = level === 'hard' ? lowestScorer(targets) : targets[0]!;
      return { type: 'place', toId: to.playerId };
    }
    // 置く・渡す・捨てる(0)のうち一番よいもの。
    if (self < 0) return { type: 'discard' };
    return { type: 'place', toId: null };
  }

  // 止めるか引くか。
  const othersActive = view.players.some((p) => p.playerId !== playerId && p.status === 'active');
  switch (level) {
    case 'easy':
      return rng() < 0.08 + 0.03 * me.roundYears ? { type: 'stop' } : { type: 'draw' };
    case 'normal':
      // 3回戦は★が2倍なので、今の★も2倍として見積もる(失うものが大きいので早めに止める)。
      return me.roundYears * view.roundMultiplier >= (othersActive ? 10 : 5) ? { type: 'stop' } : { type: 'draw' };
    case 'hard':
      return v11NextDrawValue(view, me) > 0 ? { type: 'draw' } : { type: 'stop' };
  }
}

export function v11CpuActionDelayMs(action: V11CpuAction, rng: Rng): number {
  const between = (min: number, max: number): number => Math.round(min + rng() * (max - min));
  switch (action.type) {
    case 'draw':
    case 'stop':
      return between(800, 1600);
    case 'place':
    case 'discard':
      return between(1000, 2200);
    case 'challenge':
      return between(1500, 3000);
    case 'readRoundResult':
      return between(2500, 5000);
    case 'readyNextGame':
      return between(1500, 3000);
  }
}
