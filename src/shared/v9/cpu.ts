/**
 * ver9 の CPU の思考(純粋TS)。材料は本人視点のビュー(toV9View(state, 本人))だけ。
 * 他人の手札・他人の罠の中身は見えないので使わない(見えるのは他人の伏せた罠の枚数だけ)。
 * - easy: ランダム寄り(どちらの札か・表か罠かをほぼランダムに)。
 * - normal: まだ出ていない数字を表で出す。★4 は罠の危険が低い早い手番ほど表にしやすい。
 * - hard: 期待値で「どちらの札を・表か罠か」を選ぶ。
 *   表の期待値 = ★ × (他人の伏せた罠に掛からない見込み)。
 *   罠の期待値 = その数字の残り1枚が、これから誰かに表で出される見込み × ★ × 2。
 */

import type { Rng } from '../types.js';
import type { CpuLevel } from '../cpu/cpuPlayer.js';
import { buildV9Deck, V9_TRAP_MULTIPLIER, v9CopiesOf, type V9Card, type V9PlayMode } from './engine.js';
import type { V9View } from './view.js';

export type V9CpuAction =
  | { readonly type: 'play'; readonly index: number; readonly mode: V9PlayMode }
  | { readonly type: 'readRoundResult' }
  | { readonly type: 'readyNextGame' };

export interface V9CpuContext {
  readonly playerId: string;
  readonly level: CpuLevel;
  readonly view: V9View;
  readonly rng: Rng;
}

const TOTAL_CARDS = buildV9Deck().length;

/** 本人に見えていない、その数字のカードの枚数(山札・他人の手札・他人の伏せた罠のどこか)。 */
function unseenCopies(view: V9View, number: number): number {
  const seen =
    view.table.filter((t) => t.card.number === number).length +
    view.myHand.filter((c) => c.number === number).length +
    view.myTraps.filter((n) => n === number).length;
  return Math.max(0, v9CopiesOf(number) - seen);
}

/** 本人に見えていないカードの総数。 */
function unseenTotal(view: V9View): number {
  return Math.max(1, TOTAL_CARDS - view.table.length - view.myHand.length - view.myTraps.length);
}

function numberIsOut(view: V9View, number: number): boolean {
  return view.table.some((t) => t.card.number === number) || view.myTraps.includes(number);
}

/** 表で出したとき、他人の伏せた罠に掛かる見込み。 */
export function v9TrapRisk(view: V9View, card: V9Card): number {
  const otherTraps = view.players.filter((p) => p.playerId !== view.viewerPlayerId).reduce((s, p) => s + p.hiddenTraps, 0);
  const copies = unseenCopies(view, card.number);
  if (otherTraps === 0 || copies === 0) return 0;
  const share = Math.min(1, copies / unseenTotal(view));
  return 1 - (1 - share) ** otherTraps;
}

/** 表で出したときの期待値(年)。 */
export function v9FaceValue(view: V9View, card: V9Card): number {
  if (view.myTraps.includes(card.number)) return card.stars; // 自分の罠と同じ数字は普通に★。
  if (numberIsOut(view, card.number)) return 0;
  return card.stars * (1 - v9TrapRisk(view, card));
}

/** 罠にしたときの期待値(年): 残り1枚がこれから他人に表で出される見込み × ★ × 2。 */
export function v9TrapValue(view: V9View, card: V9Card, otherHandIndex: number): number {
  if (!view.canTrap) return 0;
  const copies = unseenCopies(view, card.number);
  if (copies === 0 || numberIsOut(view, card.number)) return 0;
  const n = view.playerOrder.length;
  // この回戦で他人がこれから出す枚数(この手番を含む)。
  const turnsLeft = Math.floor(view.deckCount / n) + 1;
  const othersPlays = (n - 1) * turnsLeft;
  const pPlayed = Math.min(1, (copies * othersPlays) / unseenTotal(view)) * 0.8;
  // もう1枚の手札が同じ数字なら、自分で表にしても2倍にならない。
  const other = view.myHand[otherHandIndex];
  if (other !== undefined && other.number === card.number) return 0;
  return pPlayed * card.stars * V9_TRAP_MULTIPLIER;
}

export function decideV9CpuAction(ctx: V9CpuContext): V9CpuAction | null {
  const { view, playerId, rng } = ctx;
  if (view.phase === 'round_end') {
    return view.roundResultReadyIds.includes(playerId) ? null : { type: 'readRoundResult' };
  }
  if (view.phase === 'game_end') {
    return view.nextGameReadyIds.includes(playerId) ? null : { type: 'readyNextGame' };
  }
  if (view.myChoice !== null || view.myHand.length === 0) return null;
  const hand = view.myHand;
  switch (ctx.level) {
    case 'easy': {
      const index = Math.floor(rng() * hand.length);
      const mode: V9PlayMode = view.canTrap && rng() < 0.2 ? 'trap' : 'face';
      return { type: 'play', index, mode };
    }
    case 'normal': {
      const fresh = hand.map((c, i) => ({ c, i })).filter(({ c }) => !numberIsOut(view, c.number) || view.myTraps.includes(c.number));
      if (fresh.length === 0) {
        // どちらも出た数字: ★の低い方を捨てる。
        const index = hand[0]!.stars <= (hand[1]?.stars ?? 99) ? 0 : 1;
        return { type: 'play', index, mode: 'face' };
      }
      // ★4 は早い手番(罠が少ない)ほど表にしやすい。遅くなるほど危険を重く見る。
      const score = ({ c }: { c: V9Card }): number => {
        const risk = v9TrapRisk(view, c);
        const lateness = Math.min(1, view.turnNo / 6);
        return c.stars - (c.stars >= 4 ? (risk * 6 + lateness * 1.5) : risk * 2);
      };
      const best = fresh.reduce((a, b) => (score(b) > score(a) ? b : a));
      return { type: 'play', index: best.i, mode: 'face' };
    }
    case 'hard': {
      let best: { index: number; mode: V9PlayMode; value: number } = { index: 0, mode: 'face', value: -1 };
      hand.forEach((c, i) => {
        const keep = hand[1 - i];
        // 残す札の値打ちも少し見る(良い札を残す方を選ぶ)。
        const keepBonus = keep === undefined ? 0 : v9FaceValue(view, keep) * 0.3;
        const face = v9FaceValue(view, c) + keepBonus;
        const trap = v9TrapValue(view, c, 1 - i) + keepBonus;
        if (face > best.value) best = { index: i, mode: 'face', value: face };
        if (trap > best.value + 0.3) best = { index: i, mode: 'trap', value: trap };
      });
      return { type: 'play', index: best.index, mode: best.mode };
    }
  }
}

export function v9CpuActionDelayMs(action: V9CpuAction, rng: Rng): number {
  const between = (min: number, max: number): number => Math.round(min + rng() * (max - min));
  switch (action.type) {
    case 'play':
      return between(800, 2500);
    case 'readRoundResult':
      return between(2500, 5000);
    case 'readyNextGame':
      return between(1500, 3000);
  }
}
