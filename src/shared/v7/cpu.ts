/**
 * ver7 の CPU の思考(純粋TS)。材料は本人視点のビュー(toV7View(state, 本人))だけ。
 * 自分の手札の並びは見えないので、めくる位置はどれも同じ(ランダムに選ぶ)。
 * 手番順のときは自分の手番だけ動く。
 *
 * 出目カード(OKの目)は買うフェーズの自分の番に、山札から引くかパスするだけ(数字は選べない)。決めるのは引く枚数だけ。
 * - easy: 止めるタイミングはランダム寄り。出目カードはランダムに0〜2枚(最初の買うフェーズで)。
 * - normal: 期待値で判断。自分の内訳(2アウトは2つとして)と居眠り・厳戒態勢の補正から、次の1枚でアウトの合計が3つに届く確率を出し、
 *   それ×今の仮の減刑(抜き打ち検査で確定した分は失わないので入れない) と 次が減刑の確率×減刑の平均年数 を比べる。出目カードは最初の買うフェーズで1枚。
 * - hard: normal の判断に看守を引いたときの価値(看守イベント6種類の平均)も入れる。出目カードは1ラウンド目に2枚、最後のダイスの前にまだ手錠なら1枚引き足す。
 * 看守イベント「見回り」の強制めくりは、どのレベルでもそのままめくる。
 */

import type { Rng } from '../types.js';
import type { CpuLevel } from '../cpu/cpuPlayer.js';
import {
  countedOuts,
  V7_GIFT_YEARS,
  V7_GUARD_BONUS,
  V7_GUARD_EVENT_KINDS,
  V7_KEY_COST,
  V7_OUTS_TO_BUST,
  V7_TOTAL_ROUNDS,
  type V7GuardEventKind,
  type V7PlayMode,
} from './engine.js';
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

/** まだめくっていない札の内訳(内訳−めくった札)。outs はアウトのカードの枚数、そのうち doubleOuts 枚が2アウト。 */
export function remainingComposition(me: V7PlayerView): {
  reliefYears: number[];
  outs: number;
  doubleOuts: number;
  guards: number;
  total: number;
} {
  const reliefYears = [...me.composition.reliefYears];
  let outs = me.composition.outs;
  let doubleOuts = me.composition.doubleOuts;
  let guards = me.composition.guards;
  for (const c of me.cards) {
    if (c.hidden || !c.flipped) continue;
    if (c.card.kind === 'relief') {
      const at = reliefYears.indexOf(c.card.years);
      if (at >= 0) reliefYears.splice(at, 1);
    } else if (c.card.kind === 'out') {
      outs -= 1;
      if (c.card.value >= 2) doubleOuts -= 1;
    } else {
      guards -= 1;
    }
  }
  return { reliefYears, outs, doubleOuts, guards, total: reliefYears.length + outs + guards };
}

function average(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** 残りの札のうち、めくると(補正 modifier をかけて)アウトの合計が3つに届くカードの枚数。 */
function bustingCards(r: { outs: number; doubleOuts: number }, outsSoFar: number, modifier: number): number {
  const need = V7_OUTS_TO_BUST - outsSoFar;
  const singles = r.outs - r.doubleOuts;
  return (countedOuts(1, modifier) >= need ? singles : 0) + (countedOuts(2, modifier) >= need ? r.doubleOuts : 0);
}

type Remaining = ReturnType<typeof remainingComposition>;

/**
 * 看守をめくって、看守イベント kind を引いたときの見込みの得(年)。r は看守を除く前の残り。
 * 失うのは仮の減刑(me.pending)だけで、抜き打ち検査で確定した分は失わない。
 */
function guardEventValue(kind: V7GuardEventKind, me: V7PlayerView, r: Remaining, faceDeckCount: number): number {
  const rest = r.total - 1;
  const pBustWith = (modifier: number): number => (rest > 0 ? bustingCards(r, me.outs, modifier) / rest : 0);
  switch (kind) {
    case 'patrol':
      return rest > 0 ? (r.reliefYears.length / rest) * (average(r.reliefYears) + V7_GUARD_BONUS) - pBustWith(me.outModifier) * me.pending : 0;
    case 'gift':
      return me.cuffed ? Math.min(V7_GIFT_YEARS, Math.max(0, me.sentence)) : V7_GIFT_YEARS;
    case 'inspection':
      return pBustWith(me.outModifier) * me.pending;
    case 'doze':
      return (pBustWith(me.outModifier) - pBustWith(me.outModifier - 1)) * me.pending;
    case 'lockdown':
      return (pBustWith(me.outModifier) - pBustWith(me.outModifier + 1)) * me.pending;
    case 'amnesty':
      return me.cuffed && faceDeckCount > 0 ? V7_KEY_COST : 0;
  }
}

/** 看守を引いたときの見込みの得(看守イベント6種類の平均)。 */
export function expectedGuardValue(me: V7PlayerView, faceDeckCount: number): number {
  const r = remainingComposition(me);
  return average(V7_GUARD_EVENT_KINDS.map((k) => guardEventValue(k, me, r, faceDeckCount)));
}

/**
 * もう1枚めくる方が得か(期待値)。居眠り・厳戒態勢の補正(me.outModifier)で次のアウトの数え方を変え、
 * 失うのは仮の減刑だけ(確定した分は入れない)。withGuard=trueなら看守を引く価値(6種類の平均)も見込む。
 */
export function shouldFlipByExpectation(me: V7PlayerView, withGuard: boolean, faceDeckCount = 0): boolean {
  const r = remainingComposition(me);
  if (r.total === 0) return false;
  const pBust = bustingCards(r, me.outs, me.outModifier) / r.total;
  const pRelief = r.reliefYears.length / r.total;
  const loss = pBust * me.pending;
  let gain = pRelief * average(r.reliefYears);
  if (withGuard && r.guards > 0) gain += (r.guards / r.total) * expectedGuardValue(me, faceDeckCount);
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
      return shouldFlipByExpectation(me, level === 'hard', view.faceDeckCount) ? flip : { type: 'stop' };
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
