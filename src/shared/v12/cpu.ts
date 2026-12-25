/**
 * ver12 の CPU の思考(純粋TS)。材料は本人視点のビュー(toV12View(state, 本人))だけ。
 * 自分の手札は各山から1枚ずつなので、数字 n が手札にある見込み＝(その数字の見えていない枚数)÷(その山の見えていない枚数)で見積もる。
 * - easy: ランダム寄り。
 * - normal: 置く(★×(1−危険) − 危険×今の★)と山分け(★1)の良い方(捨てることはできない。渡せる相手がいなければ置くしかない)。今の★(3回戦は×2で見積もり)が10以上で止める。
 *   引く山は見込みが一番よい山。
 * - hard: normal に加えて、止めるかどうかを「次の1枚の見込み」(と今の★の大きさ)で決め、山分けの相手は点の低い人を選ぶ。
 * 看守のイベント・言い当てもそれぞれ簡単な見込みで選ぶ。
 */

import type { Rng } from '../types.js';
import type { CpuLevel } from '../cpu/cpuPlayer.js';
import { V12_ADD_BONUS, V12_PARDON_BONUS, V12_DECKS, V12_DECK_IDS, V12_SHARE, v12DeckOfNumber, v12DeckSpec, type V12Card, type V12DeckId } from './engine.js';
import type { V12PlayerView, V12View } from './view.js';

export type V12CpuAction =
  | { readonly type: 'draw'; readonly deck: V12DeckId }
  | { readonly type: 'stop' }
  | { readonly type: 'pardon'; readonly use: boolean }
  | { readonly type: 'place'; readonly toId: string | null }
  | { readonly type: 'challenge'; readonly guess: readonly number[] }
  | { readonly type: 'guardAddJoin'; readonly deck: V12DeckId | null }
  | { readonly type: 'guardSwap'; readonly deck: V12DeckId | null }
  | { readonly type: 'guardSwapKeep'; readonly keep: boolean }
  | { readonly type: 'guardEscape'; readonly guess: readonly number[] | null }
  | { readonly type: 'readRoundResult' }
  | { readonly type: 'readyNextGame' };

export interface V12CpuContext {
  readonly playerId: string;
  readonly level: CpuLevel;
  readonly view: V12View;
  readonly rng: Rng;
}

/** 本人に見えていない、数字ごとの枚数(添字=数字)。 */
export function v12UnseenCounts(view: V12View): number[] {
  const unseen: number[] = [];
  for (const d of V12_DECKS) for (let n = d.from; n <= d.to; n++) unseen[n] = d.copies;
  const see = (c: V12Card | null | undefined): void => {
    if (c === null || c === undefined || c.guard) return;
    unseen[c.number] = Math.max(0, unseen[c.number]! - 1);
  };
  for (const p of view.players) {
    for (const c of p.hand ?? []) see(c);
    for (const f of p.field) see(f.card);
  }
  for (const c of view.discard) see(c);
  see(view.pendingCard);
  see(view.guard?.mine?.drawn);
  return unseen;
}

/** 数字 n が自分の手札にある見込み。 */
export function v12HandRisk(view: V12View, me: V12PlayerView, n: number, unseen: readonly number[] = v12UnseenCounts(view)): number {
  if (me.hand !== null) return me.hand.some((c) => c.number === n) ? 1 : 0;
  // アウトの原因が手札の数字なら、その数字は手札にある。
  if (knownHandNumbers(view, me.playerId).includes(n)) return 1;
  const d = v12DeckOfNumber(n);
  let total = 0;
  for (let k = d.from; k <= d.to; k++) total += unseen[k] ?? 0;
  return total === 0 ? 0 : (unseen[n] ?? 0) / total;
}

/** 自分の場に置いたときの危険(手札か、自分の場の札と同じ数字。縦の札も横向きの札も数える)。 */
function selfRisk(view: V12View, me: V12PlayerView, n: number, unseen: readonly number[]): number {
  if (me.field.some((f) => f.card.number === n)) return 1;
  return v12HandRisk(view, me, n, unseen);
}

function selfValue(view: V12View, me: V12PlayerView, card: { number: number; stars: number }, unseen: readonly number[], bonus = 0): number {
  const risk = selfRisk(view, me, card.number, unseen);
  // みのがし札が残っていれば、かぶっても失うのは「使わなかった分の★5」くらいまで(その回の★が大きいときに使う)。
  const m = view.roundMultiplier;
  const loss = !me.pardonUsed && me.status === 'active' ? Math.min(me.roundYears, V12_PARDON_BONUS / m) : me.roundYears;
  return (1 - risk) * (card.stars + bonus) - risk * loss;
}

/** この回戦のログから分かる、自分の手札の数字(アウトの原因が手札だったもの)。 */
function knownHandNumbers(view: V12View, me: string): number[] {
  return view.events.flatMap((e) => (e.kind === 'place' && e.playerId === me && e.result === 'out' && e.cause === 'hand' ? [e.card.number] : []));
}

/** 山 d から1枚引いたときの見込み(置く/山分けの良い方の平均。渡せる相手がいなければ置くしかない)。 */
export function v12DeckValue(view: V12View, me: V12PlayerView, d: V12DeckId, unseen: readonly number[] = v12UnseenCounts(view)): number {
  const spec = v12DeckSpec(d);
  let sum = 0;
  let w = 0;
  // 山分けできるのは、まだ続けている他の人で、手札にも場にも同じ数字が無い人(枚数の差の条件は近似で無視)。
  const others = view.players.filter((p) => p.playerId !== me.playerId && p.status === 'active');
  for (let n = spec.from; n <= spec.to; n++) {
    const k = unseen[n] ?? 0;
    if (k === 0) continue;
    const canGive = others.some((p) => !(p.hand ?? []).some((c) => c.number === n) && !p.field.some((f) => f.card.number === n));
    sum += k * Math.max(selfValue(view, me, { number: n, stars: spec.stars }, unseen), canGive ? V12_SHARE : -Infinity);
    w += k;
  }
  return w === 0 ? 0 : sum / w;
}

/** 本人がいま引ける山(残っていて、みのがし札で止められていない山)。 */
function nonEmptyDecks(view: V12View): V12DeckId[] {
  const me = view.players.find((p) => p.playerId === view.viewerPlayerId);
  return V12_DECK_IDS.filter((d) => view.deckCounts[d] > 0 && me?.blockedDeck !== d);
}

function bestDeck(view: V12View, me: V12PlayerView, unseen: readonly number[]): V12DeckId | null {
  let best: { d: V12DeckId; v: number } | null = null;
  for (const d of nonEmptyDecks(view)) {
    const v = v12DeckValue(view, me, d, unseen);
    if (best === null || v > best.v) best = { d, v };
  }
  return best?.d ?? null;
}

/** 言い当て: 山ごとに一番ありそうな数字を出し、見込みが高い2つ(分かっている数字は優先)。 */
export function v12BestGuess(view: V12View, me: V12PlayerView): number[] {
  const unseen = v12UnseenCounts(view);
  const known = knownHandNumbers(view, me.playerId);
  const picks = V12_DECKS.map((d) => {
    const k = known.find((n) => n >= d.from && n <= d.to);
    if (k !== undefined) return { n: k, p: 2 };
    let best = { n: d.from, p: -1 };
    for (let n = d.from; n <= d.to; n++) {
      const p = v12HandRisk(view, me, n, unseen);
      if (p > best.p) best = { n, p };
    }
    return best;
  });
  return picks
    .sort((a, b) => b.p - a.p)
    .slice(0, 2)
    .map((x) => x.n);
}

function randomGuess(rng: Rng): number[] {
  const decks = [...V12_DECKS].sort(() => rng() - 0.5).slice(0, 2);
  return decks.map((d) => d.from + Math.floor(rng() * (d.to - d.from + 1)));
}

function lowestFieldValue(me: V12PlayerView): number {
  if (me.field.length === 0) return Infinity;
  return Math.min(...me.field.map((f) => (f.fromId === null ? f.card.stars : V12_SHARE) + f.bonus));
}

export function decideV12CpuAction(ctx: V12CpuContext): V12CpuAction | null {
  const { view, playerId, rng, level } = ctx;
  const me = view.players.find((p) => p.playerId === playerId);
  if (me === undefined) return null;
  if (view.phase === 'round_end') return view.roundResultReadyIds.includes(playerId) ? null : { type: 'readRoundResult' };
  if (view.phase === 'game_end') return view.nextGameReadyIds.includes(playerId) ? null : { type: 'readyNextGame' };
  const unseen = v12UnseenCounts(view);

  // みのがし札: その回の場の★(3回戦×2を含む)が★5より多ければ使う。
  if (view.pardonAsk !== null) {
    if (view.pardonAsk.playerId !== playerId) return null;
    return { type: 'pardon', use: me.roundYears * view.roundMultiplier > V12_PARDON_BONUS };
  }

  if (view.phase === 'guard' && view.guard !== null) {
    const g = view.guard;
    if (!g.eligibleIds.includes(playerId) || g.doneIds.includes(playerId)) return null;
    const decks = nonEmptyDecks(view);
    switch (g.kind) {
      case 'add': {
        if (decks.length === 0) return { type: 'guardAddJoin', deck: null };
        if (level === 'easy') return { type: 'guardAddJoin', deck: rng() < 0.5 ? decks[Math.floor(rng() * decks.length)]! : null };
        // 引いた札は見ずに必ず場に置くので、山ごとに「(1−危険)×(★+1) − 危険×今の★」を見積もる。
        // アウト中の人は失うものがないので、手札とかぶらない見込み×★1。場が少ない人ほど危険が小さく参加しやすい。
        let best: { d: V12DeckId; v: number } | null = null;
        for (const d of decks) {
          const spec = v12DeckSpec(d);
          let sum = 0;
          let w = 0;
          for (let n = spec.from; n <= spec.to; n++) {
            const k = unseen[n] ?? 0;
            const v =
              me.status === 'out'
                ? (1 - v12HandRisk(view, me, n, unseen)) * V12_ADD_BONUS
                : selfValue(view, me, { number: n, stars: spec.stars }, unseen, V12_ADD_BONUS);
            sum += k * v;
            w += k;
          }
          const v = w === 0 ? -Infinity : sum / w;
          if (best === null || v > best.v) best = { d, v };
        }
        return { type: 'guardAddJoin', deck: best !== null && best.v > 0 ? best.d : null };
      }
      case 'swap': {
        const drawn = g.mine?.drawn ?? null;
        if (drawn !== null) {
          if (level === 'easy') return { type: 'guardSwapKeep', keep: rng() < 0.5 };
          // 見てから選べるので、(1−危険)×★ − 危険×今の★ がプラスなら置く。
          return { type: 'guardSwapKeep', keep: selfValue(view, me, drawn, unseen) > 0 };
        }
        if (decks.length === 0) return { type: 'guardSwap', deck: null };
        if (level === 'easy') return { type: 'guardSwap', deck: rng() < 0.5 ? decks[Math.floor(rng() * decks.length)]! : null };
        // 場に★1か★2の札があれば、それを捨てて参加する。
        return { type: 'guardSwap', deck: lowestFieldValue(me) <= 2 ? (bestDeck(view, me, unseen) ?? decks[0]!) : null };
      }
      case 'escape':
        if (level === 'easy') return { type: 'guardEscape', guess: rng() < 0.5 ? randomGuess(rng) : null };
        return { type: 'guardEscape', guess: lowestFieldValue(me) <= 2 ? v12BestGuess(view, me) : null };
    }
  }

  if (view.challengerId === playerId) {
    return { type: 'challenge', guess: level === 'easy' ? randomGuess(rng) : v12BestGuess(view, me) };
  }
  if (view.turnPlayerId !== playerId) return null;

  if (view.pendingCard !== null) {
    const card = view.pendingCard;
    const safe = view.players.filter((p) => view.giveTargets.includes(p.playerId));
    if (level === 'easy') {
      const r = rng();
      if (safe.length > 0 && r < 0.4) return { type: 'place', toId: safe[Math.floor(rng() * safe.length)]!.playerId };
      return { type: 'place', toId: null };
    }
    const self = selfValue(view, me, card, unseen);
    const give = safe.length > 0 ? V12_SHARE : -Infinity;
    if (give >= self && give > 0) {
      const to = level === 'hard' ? safe.reduce((a, b) => (b.total + b.roundYears < a.total + a.roundYears ? b : a)) : safe[0]!;
      return { type: 'place', toId: to.playerId };
    }
    return { type: 'place', toId: null };
  }

  const decks = nonEmptyDecks(view);
  if (decks.length === 0) return { type: 'stop' };
  const othersActive = view.players.some((p) => p.playerId !== playerId && p.status === 'active');
  switch (level) {
    case 'easy':
      return rng() < 0.08 + 0.03 * me.roundYears ? { type: 'stop' } : { type: 'draw', deck: decks[Math.floor(rng() * decks.length)]! };
    case 'normal': {
      if (me.roundYears * view.roundMultiplier >= (othersActive ? 10 : 5)) return { type: 'stop' };
      return { type: 'draw', deck: bestDeck(view, me, unseen) ?? decks[0]! };
    }
    case 'hard': {
      const d = bestDeck(view, me, unseen);
      // 引いたら必ず出すので、次の1枚の見込みがマイナス(か小さい)、または今の★が大きければ止める。
      if (d === null || v12DeckValue(view, me, d, unseen) <= 0.3 || me.roundYears * view.roundMultiplier >= 14) return { type: 'stop' };
      return { type: 'draw', deck: d };
    }
  }
}

export function v12CpuActionDelayMs(action: V12CpuAction, rng: Rng): number {
  const between = (min: number, max: number): number => Math.round(min + rng() * (max - min));
  switch (action.type) {
    case 'readRoundResult':
      return between(2500, 5000);
    case 'readyNextGame':
      return between(1500, 3000);
    case 'challenge':
    case 'guardEscape':
      return between(1500, 3000);
    default:
      return between(800, 1800);
  }
}
