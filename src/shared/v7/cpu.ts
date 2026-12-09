/**
 * ver7 の CPU の思考(純粋TS)。材料は本人視点のビュー(toV7View(state, 本人))だけ。
 * 自分の手札の並びと自分のアウトの種類は見えないので、めくる位置はどれも同じ(ランダムに選ぶ)。
 * 手番順のときは自分の手番だけ動く。
 *
 * 出目カード(OKの目)は買うフェーズの自分の番に、山札から引くかパスするだけ(数字は選べない)。決めるのは引く枚数だけ。
 * - easy: 止めるタイミングはランダム寄り。出目カードはランダムに0〜2枚(最初の買うフェーズで)。
 * - normal: 期待値で判断。次の1枚でアウトになる確率 ≒ (残りアウト/残り枚数) × (すでにめくった種類の残り枚数 / 見えていないアウトの枚数)。
 *   見えている札(他の人の手札・自分のめくった札)から種類ごとの残りを数える(捨て札は裏向きなので使わない)。
 *   それ×今の仮の減刑 と 次が減刑の確率×減刑の平均年数 を比べる。出目カードは最初の買うフェーズで1枚。
 * - hard: normal の判断に看守の分(次の1枚が減刑かペアでないアウトなら+1年)も入れる。出目カードは1ラウンド目に2枚、最後のダイスの前にまだ手錠なら1枚引き足す。
 */

import type { Rng } from '../types.js';
import type { CpuLevel } from '../cpu/cpuPlayer.js';
import { V7_GUARD_BONUS, V7_OUT_TYPE_COUNT, V7_OUTS_PER_TYPE, V7_TOTAL_ROUNDS, type V7PlayMode } from './engine.js';
import type { V7PlayerView, V7View } from './view.js';

export type V7CpuAction =
  | { readonly type: 'flip'; readonly index: number }
  | { readonly type: 'stop' }
  | { readonly type: 'buyKey' }
  | { readonly type: 'passBuy' }
  | { readonly type: 'roll' }
  | { readonly type: 'readRoundResult' }
  | { readonly type: 'readyNextGame' };

export interface V7CpuMemory {
  /** easy: このゲームで引く出目カードの枚数(最初に見たときに決める)。 */
  easyKeys: number | null;
}

export function createV7CpuMemory(): V7CpuMemory {
  return { easyKeys: null };
}

export interface V7CpuContext {
  readonly playerId: string;
  readonly level: CpuLevel;
  readonly view: V7View;
  readonly memory: V7CpuMemory;
  readonly rng: Rng;
}

/** まだめくっていない札の内訳(内訳−めくった札)。 */
export function remainingComposition(me: V7PlayerView): { reliefYears: number[]; outs: number; guards: number; total: number } {
  const reliefYears = [...me.composition.reliefYears];
  let outs = me.composition.outs;
  let guards = me.composition.guards;
  for (const c of me.cards) {
    if (c.hidden || !c.flipped) continue;
    if (c.card.kind === 'relief') {
      const at = reliefYears.indexOf(c.card.years);
      if (at >= 0) reliefYears.splice(at, 1);
    } else if (c.card.kind === 'out') {
      outs -= 1;
    } else {
      guards -= 1;
    }
  }
  return { reliefYears, outs, guards, total: reliefYears.length + outs + guards };
}

function average(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

/**
 * 自分のまだめくっていないアウトが、すでにめくった種類である割合の見込み。
 * 見えている札(他の人の手札・自分のめくった札)を種類ごとに数え、見えていない分(自分の未めくり+裏向きの捨て札)で割る。
 */
export function pairChanceGivenOut(view: V7View, me: V7PlayerView): number {
  const seen = Array.from({ length: V7_OUT_TYPE_COUNT }, () => 0);
  const mine = new Set<number>();
  for (const p of view.players) {
    for (const c of p.cards) {
      if (c.hidden || c.card.kind !== 'out') continue;
      if (p.playerId !== me.playerId || c.flipped) seen[c.card.art] = (seen[c.card.art] ?? 0) + 1;
      if (p.playerId === me.playerId && c.flipped) mine.add(c.card.art);
    }
  }
  const unknown = seen.map((n) => Math.max(0, V7_OUTS_PER_TYPE - n));
  const pool = unknown.reduce((a, b) => a + b, 0);
  if (pool === 0) return 0;
  return [...mine].reduce((a, t) => a + (unknown[t] ?? 0), 0) / pool;
}

/** もう1枚めくる方が得か(期待値)。withGuard=trueなら看守(次の1枚が減刑かペアでないアウトなら+1年)も見込む。 */
export function shouldFlipByExpectation(view: V7View, me: V7PlayerView, withGuard: boolean): boolean {
  const r = remainingComposition(me);
  if (r.total === 0) return false;
  const pair = pairChanceGivenOut(view, me);
  const pBust = (r.outs / r.total) * pair;
  const pRelief = r.reliefYears.length / r.total;
  const avg = average(r.reliefYears);
  const loss = pBust * me.pending;
  let gain = pRelief * avg;
  if (withGuard && r.guards > 0 && r.total > 1) {
    const rest = r.total - 1;
    const guardValue =
      (r.reliefYears.length / rest) * (avg + 1) + (r.outs / rest) * ((1 - pair) * V7_GUARD_BONUS - pair * me.pending);
    gain += (r.guards / r.total) * guardValue;
  }
  return gain > loss;
}

function hiddenIndexes(me: V7PlayerView): number[] {
  return me.cards.flatMap((c, i) => (c.hidden || !c.flipped ? [i] : []));
}

function keysWanted(ctx: V7CpuContext, me: V7PlayerView): number {
  const { level, view, memory, rng } = ctx;
  if (level === 'easy') {
    if (memory.easyKeys === null) memory.easyKeys = Math.floor(rng() * 3);
    return memory.easyKeys;
  }
  if (level === 'normal') return 1;
  return view.roundNo >= V7_TOTAL_ROUNDS && me.cuffed ? 3 : 2;
}

export function decideV7CpuAction(ctx: V7CpuContext): V7CpuAction | null {
  const { view, playerId, level, rng } = ctx;
  const me = view.players.find((p) => p.playerId === playerId);
  if (me === undefined) return null;

  switch (view.phase) {
    case 'game_end':
      return view.nextGameReadyIds.includes(playerId) ? null : { type: 'readyNextGame' };
    case 'round_end':
      return view.roundResultReadyIds.includes(playerId) ? null : { type: 'readRoundResult' };
    case 'buy':
      if (view.buyTurnId !== playerId) return null;
      return me.keysBought < keysWanted(ctx, me) && view.faceDeckCount > 0 ? { type: 'buyKey' } : { type: 'passBuy' };
    case 'dice':
      return !me.cuffed || me.rolled ? null : { type: 'roll' };
    case 'round_active': {
      if (me.status !== 'playing') return null;
      if (view.playMode === 'turn' && view.currentTurnId !== playerId) return null;
      const hidden = hiddenIndexes(me);
      if (hidden.length === 0) return null;
      const flip = { type: 'flip', index: hidden[Math.floor(rng() * hidden.length)] as number } as const;
      if (me.forcedFlip || me.pending === 0) return flip;
      if (level === 'easy') {
        return rng() < 0.15 + 0.2 * me.outs ? { type: 'stop' } : flip;
      }
      return shouldFlipByExpectation(view, me, level === 'hard') ? flip : { type: 'stop' };
    }
  }
}

/** 行動までの待ち時間(ms)。手番順のめくる/やめるは自分の手番が来てから少し間を置く。 */
export function v7CpuActionDelayMs(action: V7CpuAction, rng: Rng, playMode: V7PlayMode = 'simultaneous'): number {
  const between = (min: number, max: number): number => Math.round(min + rng() * (max - min));
  switch (action.type) {
    case 'flip':
    case 'stop':
      return playMode === 'turn' ? between(800, 1500) : between(800, 2500);
    case 'buyKey':
    case 'passBuy':
      return between(800, 1500);
    case 'roll':
      return between(1000, 2500);
    case 'readRoundResult':
      return between(2500, 5000);
    case 'readyNextGame':
      return between(2000, 4000);
  }
}
