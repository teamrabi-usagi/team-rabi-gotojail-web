/**
 * ver7 の CPU の思考(純粋TS)。材料は本人視点のビュー(toV7View(state, 本人))だけ。
 * 自分の手札の並びは見えないので、めくる位置はどれも同じ(ランダムに選ぶ)。他の人の手札は使わない。
 *
 * - easy: 止めるタイミングはランダム寄り。鍵はランダムに0〜2個(1ラウンド目のダイスの前に)。
 * - normal: アウトを2枚めくったら期待値で判断(次がアウトの確率×今の仮の減刑 と 次が減刑の確率×減刑の平均年数)。鍵は1ラウンド目のダイスの前に1個。
 * - hard: normal の判断に看守の分(次の1枚に+1年)も入れる。鍵は3人戦なら2個、それ以外は1個。最後のダイスの前にまだ手錠なら1個買い足す。
 */

import type { Rng } from '../types.js';
import type { CpuLevel } from '../cpu/cpuPlayer.js';
import { firstFreeFace, V7_TOTAL_ROUNDS } from './engine.js';
import type { V7PlayerView, V7View } from './view.js';

export type V7CpuAction =
  | { readonly type: 'flip'; readonly index: number }
  | { readonly type: 'stop' }
  | { readonly type: 'buyKey'; readonly face: number }
  | { readonly type: 'roll' }
  | { readonly type: 'readRoundResult' }
  | { readonly type: 'readyNextGame' };

export interface V7CpuMemory {
  /** easy: このゲームで買う鍵の数(最初に見たときに決める)。 */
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

/** もう1枚めくる方が得か(期待値)。withGuard=trueなら看守(次の1枚に+1年)も見込む。 */
export function shouldFlipByExpectation(me: V7PlayerView, withGuard: boolean): boolean {
  const r = remainingComposition(me);
  if (r.total === 0) return false;
  const pOut = r.outs / r.total;
  const pRelief = r.reliefYears.length / r.total;
  const avg = average(r.reliefYears);
  const loss = me.outs + 1 >= 3 ? pOut * me.pending : 0;
  let gain = pRelief * avg;
  if (withGuard && r.guards > 0 && r.total > 1) {
    const rest = r.total - 1;
    const guardValue = (r.reliefYears.length / rest) * (avg + 1) - (me.outs + 1 >= 3 ? (r.outs / rest) * me.pending : 0);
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
  const base = view.players.length === 3 ? 2 : 1;
  return view.roundNo >= V7_TOTAL_ROUNDS && me.cuffed ? base + 1 : base;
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
    case 'dice': {
      if (!me.cuffed || me.rolled) return null;
      const wanted = keysWanted(ctx, me);
      if (me.keysBought < wanted) {
        const face = firstFreeFace(me.okFaces);
        if (face !== null) return { type: 'buyKey', face };
      }
      return { type: 'roll' };
    }
    case 'round_active': {
      if (me.status !== 'playing') return null;
      const hidden = hiddenIndexes(me);
      if (hidden.length === 0) return null;
      const flip = { type: 'flip', index: hidden[Math.floor(rng() * hidden.length)] as number } as const;
      if (me.forcedFlip || me.pending === 0) return flip;
      if (level === 'easy') {
        return rng() < 0.15 + 0.2 * me.outs ? { type: 'stop' } : flip;
      }
      if (me.outs < 2) return flip;
      return shouldFlipByExpectation(me, level === 'hard') ? flip : { type: 'stop' };
    }
  }
}

/** 行動までの待ち時間(ms)。 */
export function v7CpuActionDelayMs(action: V7CpuAction, rng: Rng): number {
  const between = (min: number, max: number): number => Math.round(min + rng() * (max - min));
  switch (action.type) {
    case 'flip':
    case 'stop':
      return between(800, 2500);
    case 'buyKey':
    case 'roll':
      return between(1000, 2500);
    case 'readRoundResult':
      return between(2500, 5000);
    case 'readyNextGame':
      return between(2000, 4000);
  }
}
