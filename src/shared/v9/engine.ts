/**
 * ver9(数字かぶりと罠)のルール。純粋TS、DOM非依存。GameStateV9 を直接書き換える関数群。
 * ルール全文はオーナー決定版(2026-12-19)。
 *
 * - カード40枚: 1〜10 各1枚 ★2、11〜20 各1枚 ★3、21〜30 各2枚 ★4。
 * - 毎手番、全員が手札2枚から1枚を「表」か「罠(裏)」で出す。全員そろったら同時に解決し、山札から1枚引いて2枚に戻す。
 *   山札が足りず誰かが2枚に戻せなくなったら回戦終了(残りの手札は捨てる)。次の回戦は40枚を全部混ぜ直す。
 * - 表: まだ出ていない数字なら★年。表で出ている数字なら0年。同じ手番に同じ数字を2人以上が表で出したら全員0年。
 *   他人の罠と同じ数字なら罠の持ち主が★×2年、出した人は0年(罠は表になって消える)。同じ手番の表と罠は罠の勝ち。
 *   自分の罠と同じ数字を自分で表で出したら普通に★年(罠は消える)。
 * - 罠: その場は0年。伏せたまま場に残り「出た数字」に数える。1回戦に1人2枚まで(6人なら1枚)。掛からなければ0年。
 * - 3回戦の合計減刑が一番多い人が勝ち(同点は同時優勝)。
 */

import type { Rng } from '../types.js';

export const V9_RULES_VERSION = 9;
export const V9_TOTAL_ROUNDS = 3;
export const V9_HAND_SIZE = 2;
export const V9_MIN_PLAYERS = 3;
export const V9_MAX_PLAYERS = 6;
/** 1手番の待ち時間の上限。選ばなかった人は手札の★が高い方を表で出す。 */
export const V9_TURN_TIMEOUT_MS = 60_000;
/** 罠に掛かったときの倍率。 */
export const V9_TRAP_MULTIPLIER = 2;

/** 1回戦に1人が出せる罠の数(6人は1枚)。 */
export function v9TrapLimit(playerCount: number): number {
  return playerCount >= 6 ? 1 : 2;
}

export function v9StarsOf(number: number): number {
  return number <= 10 ? 2 : number <= 20 ? 3 : 4;
}

/** その数字のカードが山全体に何枚あるか。 */
export function v9CopiesOf(number: number): number {
  return number >= 21 ? 2 : 1;
}

export interface V9Card {
  readonly id: number;
  readonly number: number;
  readonly stars: number;
}

export type V9PlayMode = 'face' | 'trap';

export function isV9PlayMode(value: unknown): value is V9PlayMode {
  return value === 'face' || value === 'trap';
}

/** 40枚の山(並びはまだ混ぜていない)。 */
export function buildV9Deck(): V9Card[] {
  const cards: V9Card[] = [];
  for (let n = 1; n <= 30; n++) {
    for (let k = 0; k < v9CopiesOf(n); k++) {
      cards.push({ id: cards.length, number: n, stars: v9StarsOf(n) });
    }
  }
  return cards;
}

/**
 * 表で出したカードの結果。
 * - score: まだ出ていない数字(★年) / ownTrap: 自分の罠と同じ数字(★年、罠は消える)
 * - seen: すでに表で出ていた数字(0年) / clash: 同じ手番に同じ数字が表で2枚以上(0年) / trapped: 他人の罠に掛かった(0年)
 */
export type V9FaceOutcome = 'score' | 'ownTrap' | 'seen' | 'clash' | 'trapped';

/** 場の表の札(その回戦のあいだ残る)。掛かった罠も表になってここに入る(trapOwnerId 付き)。 */
export interface V9TableCard {
  readonly card: V9Card;
  readonly playerId: string;
  readonly turnNo: number;
  /** 表で出したカードなら結果。表になった罠なら 'sprungTrap'。 */
  readonly outcome: V9FaceOutcome | 'sprungTrap';
  readonly years: number;
}

/** 伏せたままの罠。 */
export interface V9Trap {
  readonly card: V9Card;
  readonly ownerId: string;
  readonly turnNo: number;
}

/** 罠が掛かった記録(誰の罠に誰が掛かったか・何年か)。 */
export interface V9Spring {
  readonly ownerId: string;
  readonly victimId: string;
  readonly number: number;
  readonly years: number;
}

export interface V9Play {
  readonly playerId: string;
  readonly card: V9Card;
  readonly mode: V9PlayMode;
  /** 表なら結果。罠ならnull。 */
  readonly outcome: V9FaceOutcome | null;
  /** このカードを出した人がこの手番で得た年数(罠の持ち主の2倍は springs 側)。 */
  readonly years: number;
  /** 時間切れで自動で出したか。 */
  readonly auto: boolean;
}

export interface V9TurnResult {
  readonly seq: number;
  readonly roundNo: number;
  readonly turnNo: number;
  readonly plays: readonly V9Play[];
  readonly springs: readonly V9Spring[];
}

export interface V9PlayerState {
  readonly playerId: string;
  hand: V9Card[];
  /** この手番に選んだもの(全員そろうまで変えられる)。 */
  choice: { readonly index: number; readonly mode: V9PlayMode } | null;
  /** この回戦で出した罠の数(掛かっても戻らない)。 */
  trapsUsed: number;
  /** この回戦の減刑。 */
  roundYears: number;
  /** 終わった回戦ごとの減刑。 */
  roundScores: number[];
  total: number;
}

export type V9Phase = 'round_active' | 'round_end' | 'game_end';

export interface V9RoundSummaryRow {
  readonly playerId: string;
  readonly years: number;
  readonly total: number;
  /** 最後まで掛からなかった罠(回戦が終わったので公開する)。 */
  readonly unsprungTraps: readonly number[];
}

export interface V9RoundSummary {
  readonly roundNo: number;
  readonly turns: number;
  readonly players: readonly V9RoundSummaryRow[];
}

export interface GameStateV9 {
  readonly rulesVersion: typeof V9_RULES_VERSION;
  readonly playerOrder: readonly string[];
  readonly players: Record<string, V9PlayerState>;
  phase: V9Phase;
  roundNo: number;
  turnNo: number;
  /** 山札(末尾から引く)。 */
  deck: V9Card[];
  table: V9TableCard[];
  traps: V9Trap[];
  lastTurn: V9TurnResult | null;
  turnSeq: number;
  /** この手番の締め切り(epoch ms)。round_active 以外はnull。 */
  turnEndsAt: number | null;
  lastRoundSummary: V9RoundSummary | null;
  roundResultReadyIds: string[];
  nextGameReadyIds: string[];
  winnerIds: string[] | null;
}

export type V9Result = { ok: true } | { ok: false; code: string; message: string };

function fail(code: string, message: string): V9Result {
  return { ok: false, code, message };
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

export function createGameStateV9(playerIds: readonly string[], rng: Rng, now: number): GameStateV9 {
  if (playerIds.length < V9_MIN_PLAYERS || playerIds.length > V9_MAX_PLAYERS) {
    throw new Error(`ver9 は ${V9_MIN_PLAYERS}〜${V9_MAX_PLAYERS} 人で遊びます`);
  }
  const players: Record<string, V9PlayerState> = {};
  for (const id of playerIds) {
    players[id] = { playerId: id, hand: [], choice: null, trapsUsed: 0, roundYears: 0, roundScores: [], total: 0 };
  }
  const state: GameStateV9 = {
    rulesVersion: V9_RULES_VERSION,
    playerOrder: [...playerIds],
    players,
    phase: 'round_active',
    roundNo: 0,
    turnNo: 0,
    deck: [],
    table: [],
    traps: [],
    lastTurn: null,
    turnSeq: 0,
    turnEndsAt: null,
    lastRoundSummary: null,
    roundResultReadyIds: [],
    nextGameReadyIds: [],
    winnerIds: null,
  };
  startRound(state, rng, now);
  return state;
}

/** 40枚を全部混ぜ直して各自2枚配る。 */
function startRound(state: GameStateV9, rng: Rng, now: number): void {
  state.roundNo += 1;
  state.turnNo = 1;
  state.phase = 'round_active';
  state.deck = shuffle(buildV9Deck(), rng);
  state.table = [];
  state.traps = [];
  state.roundResultReadyIds = [];
  for (const id of state.playerOrder) {
    const p = state.players[id]!;
    p.hand = [];
    p.choice = null;
    p.trapsUsed = 0;
    p.roundYears = 0;
  }
  for (let k = 0; k < V9_HAND_SIZE; k++) {
    for (const id of state.playerOrder) {
      state.players[id]!.hand.push(state.deck.pop()!);
    }
  }
  state.turnEndsAt = now + V9_TURN_TIMEOUT_MS;
}

/** 本人がまだ罠を出せるか。 */
export function canTrapV9(state: GameStateV9, playerId: string): boolean {
  const p = state.players[playerId];
  return p !== undefined && p.trapsUsed < v9TrapLimit(state.playerOrder.length);
}

/** 手札の index 番目を mode で出す(全員そろうまで選び直せる)。全員そろったらその場で解決する。 */
export function submitPlayV9(state: GameStateV9, playerId: string, index: number, mode: V9PlayMode, now: number, rng: Rng): V9Result {
  const p = state.players[playerId];
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'いまはカードを出せません');
  if (!Number.isInteger(index) || index < 0 || index >= p.hand.length) return fail('INVALID_CARD', 'そのカードは出せません');
  if (!isV9PlayMode(mode)) return fail('INVALID_MODE', '表か罠を選んでください');
  if (mode === 'trap' && !canTrapV9(state, playerId)) return fail('TRAP_LIMIT', 'この回戦の罠はもう使い切りました');
  p.choice = { index, mode };
  if (state.playerOrder.every((id) => state.players[id]!.choice !== null)) {
    resolveTurn(state, now, new Set());
  }
  return { ok: true };
}

/** 時間切れ用: 手札の★が高い方(同じなら数字が大きい方)。 */
export function v9AutoPickIndex(hand: readonly V9Card[]): number {
  let best = 0;
  hand.forEach((c, i) => {
    const b = hand[best]!;
    if (c.stars > b.stars || (c.stars === b.stars && c.number > b.number)) best = i;
  });
  return best;
}

/** 締め切りを過ぎていたら、選んでいない人は★が高い方を表で出して解決する。解決したらtrue。 */
export function autoPlayIfTimedOutV9(state: GameStateV9, now: number, rng: Rng): boolean {
  if (state.phase !== 'round_active' || state.turnEndsAt === null || now < state.turnEndsAt) return false;
  const auto = new Set<string>();
  for (const id of state.playerOrder) {
    const p = state.players[id]!;
    if (p.choice === null) {
      p.choice = { index: v9AutoPickIndex(p.hand), mode: 'face' };
      auto.add(id);
    }
  }
  resolveTurn(state, now, auto);
  return true;
}

function resolveTurn(state: GameStateV9, now: number, auto: ReadonlySet<string>): void {
  const turnNo = state.turnNo;
  const chosen = state.playerOrder.map((id) => {
    const p = state.players[id]!;
    const choice = p.choice!;
    const card = p.hand[choice.index]!;
    p.hand.splice(choice.index, 1);
    p.choice = null;
    return { playerId: id, card, mode: choice.mode };
  });

  // 罠を先に置く(同じ手番の表と罠は罠の勝ち)。
  const newTraps: V9Trap[] = [];
  for (const c of chosen) {
    if (c.mode === 'trap') {
      state.players[c.playerId]!.trapsUsed += 1;
      newTraps.push({ card: c.card, ownerId: c.playerId, turnNo });
    }
  }
  const liveTraps = [...state.traps, ...newTraps];
  const faceCounts = new Map<number, number>();
  for (const c of chosen) {
    if (c.mode === 'face') faceCounts.set(c.card.number, (faceCounts.get(c.card.number) ?? 0) + 1);
  }
  const seenFace = new Set(state.table.map((t) => t.card.number));

  const plays: V9Play[] = [];
  const springs: V9Spring[] = [];
  const consumed = new Set<V9Trap>();
  const tableAdds: V9TableCard[] = [];
  for (const c of chosen) {
    if (c.mode === 'trap') {
      plays.push({ playerId: c.playerId, card: c.card, mode: 'trap', outcome: null, years: 0, auto: auto.has(c.playerId) });
      continue;
    }
    const n = c.card.number;
    const othersTrap = liveTraps.find((t) => !consumed.has(t) && t.card.number === n && t.ownerId !== c.playerId);
    const ownTrap = liveTraps.find((t) => !consumed.has(t) && t.card.number === n && t.ownerId === c.playerId);
    let outcome: V9FaceOutcome;
    let years = 0;
    if (othersTrap !== undefined) {
      outcome = 'trapped';
      consumed.add(othersTrap);
      const gain = othersTrap.card.stars * V9_TRAP_MULTIPLIER;
      state.players[othersTrap.ownerId]!.roundYears += gain;
      springs.push({ ownerId: othersTrap.ownerId, victimId: c.playerId, number: n, years: gain });
      tableAdds.push({ card: othersTrap.card, playerId: othersTrap.ownerId, turnNo, outcome: 'sprungTrap', years: gain });
    } else if (ownTrap !== undefined) {
      outcome = 'ownTrap';
      consumed.add(ownTrap);
      years = c.card.stars;
      tableAdds.push({ card: ownTrap.card, playerId: ownTrap.ownerId, turnNo, outcome: 'sprungTrap', years: 0 });
    } else if ((faceCounts.get(n) ?? 0) >= 2) {
      outcome = 'clash';
    } else if (seenFace.has(n)) {
      outcome = 'seen';
    } else {
      outcome = 'score';
      years = c.card.stars;
    }
    state.players[c.playerId]!.roundYears += years;
    plays.push({ playerId: c.playerId, card: c.card, mode: 'face', outcome, years, auto: auto.has(c.playerId) });
    tableAdds.push({ card: c.card, playerId: c.playerId, turnNo, outcome, years });
  }
  state.traps = liveTraps.filter((t) => !consumed.has(t));
  state.table.push(...tableAdds);
  state.turnSeq += 1;
  state.lastTurn = { seq: state.turnSeq, roundNo: state.roundNo, turnNo, plays, springs };

  // 全員が2枚に戻せるときだけ引く。戻せない人が出たら回戦終了。
  if (state.deck.length >= state.playerOrder.length) {
    for (const id of state.playerOrder) {
      state.players[id]!.hand.push(state.deck.pop()!);
    }
    state.turnNo += 1;
    state.turnEndsAt = now + V9_TURN_TIMEOUT_MS;
    return;
  }
  endRound(state);
}

function endRound(state: GameStateV9): void {
  const rows: V9RoundSummaryRow[] = state.playerOrder.map((id) => {
    const p = state.players[id]!;
    p.roundScores.push(p.roundYears);
    p.total += p.roundYears;
    p.hand = [];
    p.choice = null;
    return {
      playerId: id,
      years: p.roundYears,
      total: p.total,
      unsprungTraps: state.traps.filter((t) => t.ownerId === id).map((t) => t.card.number),
    };
  });
  state.lastRoundSummary = { roundNo: state.roundNo, turns: state.turnNo, players: rows };
  state.phase = 'round_end';
  state.turnEndsAt = null;
  state.roundResultReadyIds = [];
}

export function markRoundResultReadV9(state: GameStateV9, playerId: string): V9Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (!state.roundResultReadyIds.includes(playerId)) state.roundResultReadyIds.push(playerId);
  return { ok: true };
}

/** 回戦の結果から次へ(3回戦の後は結果発表)。 */
export function advanceFromRoundEndV9(state: GameStateV9, rng: Rng, now: number): V9Result {
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'いまは回戦の結果を表示していません');
  if (state.roundNo >= V9_TOTAL_ROUNDS) {
    state.phase = 'game_end';
    state.winnerIds = v9Winners(state);
    state.nextGameReadyIds = [];
    return { ok: true };
  }
  startRound(state, rng, now);
  return { ok: true };
}

/** 合計減刑が一番多い人(同点は全員)。 */
export function v9Winners(state: GameStateV9): string[] {
  const best = Math.max(...state.playerOrder.map((id) => state.players[id]!.total));
  return state.playerOrder.filter((id) => state.players[id]!.total === best);
}

export function markReadyForNextGameV9(state: GameStateV9, playerId: string): V9Result {
  if (state.players[playerId] === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.phase !== 'game_end') return fail('INVALID_PHASE', 'まだゲームは終わっていません');
  if (!state.nextGameReadyIds.includes(playerId)) state.nextGameReadyIds.push(playerId);
  return { ok: true };
}
