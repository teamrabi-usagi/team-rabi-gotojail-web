/**
 * ver7(インカの黄金風)のルール層。GameStateV7を直接書き換える関数群(純粋TS、DOM非依存)。
 * 典拠: Notion ver7-draft。ver6(src/shared/game/*)とは状態も関数も共有しない。
 *
 * 流れ: round_active(手番順に1枚ずつ、または全員同時にめくる) → buy(手錠が付いている人が手番順に出目カードを引くかパス)
 *       → dice(手錠が付いている人がダイスを振る) → round_end(全員が読んだら次へ)
 *       → 次のラウンド / game_end。誰かが刑期0年で手錠も外れていれば、buy と dice を飛ばして round_end の後に game_end。
 * アウトは5種類×6枚の共通の山。毎ラウンドの始めにシャッフルして各自に4枚(+もらった枚数)配り、余りは裏向きの捨て札(枚数だけ公開)。
 * そのラウンドにすでにめくった種類のアウトをもう1枚めくったらアウト(減刑0)。違う種類ならセーフ。
 * 各ラウンドの終わりに累計の減刑が一番多い人(同点は全員、0年は対象外)はアウトを1枚もらい、以後のラウンドの配る枚数にずっと足す。
 * セーフ出目カード(OKの目)は1〜12が3セットの山札。ゲーム開始時に各自の囚人番号のカードを抜き、残りをシャッフルして裏向きの山札にする。
 * 買うフェーズで刑期1年を払って1枚引き、その数字がOKの目になる。代金は「未払い」に貯め、game_end に入るときにまとめて刑期へ足す。
 */

import type { Rng } from '../types.js';
import { isPlayerCount } from '../types.js';

export const V7_RULES_VERSION = 7;
export const V7_TOTAL_ROUNDS = 4;
export const V7_STARTING_SENTENCE = 40;
export const V7_ROUND_TIMER_SECONDS = 300;
/** 毎ラウンド各自に配るアウトの基本枚数(累計の減刑トップでもらった枚数を足す)。 */
export const V7_BASE_OUTS = 4;
/** セーフ出目カードを1枚引くのに払う刑期(年)。未払いとして記録し、ゲーム終了時に刑期へ足す。 */
export const V7_KEY_COST = 1;
/** セーフ出目カードの山札のセット数(1〜12が各この枚数)。 */
export const V7_FACE_CARD_SETS = 3;
/**
 * 引いた数字をもう持っていたとき。true: そのカードは捨てて無料で引き直す(山札が尽きたらそこまで) / false: 引き直さずムダになる。
 * (オーナー仮置き。ここ1か所で切り替える)
 */
export const V7_REDRAW_DUPLICATE_FACE = true;
export const V7_DIE_FACES = 12;
/** 看守カードの次にめくった1枚が減刑か、ペアにならないアウトなら、仮の減刑に足す年数。 */
export const V7_GUARD_BONUS = 1;
/** アウトの種類(index = V7Card の art)。同じ種類を2枚めくったらアウト。 */
export const V7_OUT_TYPE_NAMES = ['看守', '警報', '番犬', 'サーチライト', '鉄格子'] as const;
export const V7_OUT_TYPE_COUNT = V7_OUT_TYPE_NAMES.length;
/** 共通のアウトの山の1種類あたりの枚数(人数に関係なく 5種類×6枚=30枚)。 */
export const V7_OUTS_PER_TYPE = 6;

/** 進め方。turn: 囚人番号の順に1人1枚ずつ(砂時計なし) / simultaneous: 全員同時(砂時計あり)。 */
export type V7PlayMode = 'turn' | 'simultaneous';
export const V7_DEFAULT_PLAY_MODE: V7PlayMode = 'turn';
export function isV7PlayMode(value: unknown): value is V7PlayMode {
  return value === 'turn' || value === 'simultaneous';
}

/**
 * 手番順のとき、各ラウンドの最初の手番を誰にするか(ここ1か所で変える)。
 * rotateByRound: ラウンドごとに順々に交代(1Rは囚人1番、2Rは2番…人数を超えたら1番に戻る) / prisonerOne: 毎ラウンド囚人1番。
 * その人が飛ばす対象(やめた・アウト等)なら、次の囚人番号へ。
 */
export const V7_FIRST_TURN_RULE: 'rotateByRound' | 'prisonerOne' = 'rotateByRound';

/** out の art はアウトの種類(0〜4、V7_OUT_TYPE_NAMES の index)。 */
export type V7Card =
  | { readonly kind: 'relief'; readonly years: number }
  | { readonly kind: 'out'; readonly art: number }
  | { readonly kind: 'guard' };

export type V7Phase = 'round_active' | 'buy' | 'dice' | 'round_end' | 'game_end';

/** playing: まだめくれる / stopped: やめた(めくる減刑が残っていない場合も) / out: 同じ種類のアウト2枚 / timeout: 時間切れで確定。 */
export type V7Status = 'playing' | 'stopped' | 'out' | 'timeout';

/** 手札の中身の内訳(本人も知っている。並びと、アウトの種類は分からない)。 */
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
  /**
   * 今の刑期(未払いは含まない)。手錠が付いている間は0年で止まる。手錠が外れていれば
   * 未払いを打ち消すところ(刑期+未払い=0)まで減る(=マイナスもありうる)。
   */
  sentence: number;
  /** 出目カードの代金の未払い(年)。ゲーム終了時に刑期へ足して0にする。 */
  unpaid: number;
  /** ゲーム終了時に刑期へ足した未払い(表示用。それまでは0)。 */
  paidAtEnd: number;
  cuffed: boolean;
  /** ダイスでこの目が出たら手錠が外れる(昇順)。最初は自分の囚人番号だけ。手錠が外れても返さない。 */
  okFaces: number[];
  /** 代金を払って出目カードを引いた回数(引き直しは数えない)。 */
  keysBought: number;
  /** これまでのラウンドで確定した減刑の合計(表示用)。 */
  totalRelief: number;
  /** ラウンドの終わりに累計の減刑トップでもらったアウトの枚数。以後のラウンドの配る枚数に毎回足す(基本の4枚に足す)。 */
  extraOuts: number;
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
  /** ジャッジ時点の未払い(その後の買うフェーズで引いた分は unpaid を見る)。 */
  readonly unpaid: number;
  readonly hand: readonly V7Card[];
  readonly flipOrder: readonly number[];
  /** dice フェーズの結果(振っていなければnull)。 */
  roll: number | null;
  /** このラウンドの後のダイスで手錠が外れたか。 */
  unlocked: boolean;
  /** このラウンドの終わりに累計の減刑がトップで、アウトを1枚もらったか。 */
  readonly gotOut: boolean;
}

export interface V7RoundSummary {
  readonly roundNo: number;
  readonly timedOut: boolean;
  readonly players: V7RoundPlayerSummary[];
  /** 刑期0年に届いて、手錠も外れていたので釈放された人(=優勝。ゲームはここで終わる)。 */
  releasedIds: string[];
}

export interface V7FaceDraw {
  readonly playerId: string;
  readonly drawn: readonly number[];
  readonly got: number | null;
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
  readonly playMode: V7PlayMode;
  /** 手番順のときの、いまめくる人(round_active 以外や同時モードではnull)。 */
  currentTurnId: string | null;
  /** このラウンドで配り残ったアウトの種類ごとの枚数(裏向き。サーバーだけが持ち、ビューには合計枚数だけ出す)。 */
  discardOuts: number[];
  /** セーフ出目カードの山札(末尾から引く。裏向きでサーバーだけが持ち、ビューには枚数だけ出す)。 */
  faceDeck: number[];
  /** buy フェーズで、いま引くかパスかを選ぶ人(それ以外ではnull)。 */
  buyTurnId: string | null;
  /** このラウンドの buy フェーズでパスした人(もう引けない)。 */
  buyPassedIds: string[];
  /** 直前に引いた出目カード(表示用)。drawn は引いた順(持っていて捨てた分も含む)、got はOKの目になった数字(ムダならnull)。 */
  lastFaceDraw: V7FaceDraw | null;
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
 * 累計の減刑が一番多い人(同点なら全員)。誰も減刑していない(最大0年)なら誰もいない。
 * 累計の減刑は確定した減刑の合計だけで、出目カードの代金(未払い)は関係ない。
 */
export function topTotalReliefIds(players: readonly { playerId: string; totalRelief: number }[]): string[] {
  const max = Math.max(...players.map((p) => p.totalRelief));
  if (max <= 0) return [];
  return players.filter((p) => p.totalRelief === max).map((p) => p.playerId);
}

/** 共通のアウトの山(5種類×6枚)を並べたもの(シャッフル前)。 */
export function buildOutDeck(): number[] {
  return Array.from({ length: V7_OUT_TYPE_COUNT * V7_OUTS_PER_TYPE }, (_, i) => Math.floor(i / V7_OUTS_PER_TYPE));
}

/**
 * シャッフルした山(末尾から配る)から、各自に wanted 枚ずつ配る。基本の4枚を全員に配ってから、もらった分を1枚ずつ順に。
 * 山が足りなければ配れるだけ。戻り値は各自のアウトの種類と、余り(種類ごとの枚数)。
 */
export function dealOuts(wanted: readonly number[], deck: number[]): { hands: number[][]; discard: number[] } {
  const hands = wanted.map((): number[] => []);
  const give = (i: number): void => {
    const t = deck.pop();
    if (t !== undefined) (hands[i] as number[]).push(t);
  };
  wanted.forEach((w, i) => {
    for (let k = 0; k < Math.min(w, V7_BASE_OUTS); k++) give(i);
  });
  const extra = wanted.map((w) => Math.max(0, w - V7_BASE_OUTS));
  while (deck.length > 0 && extra.some((e) => e > 0)) {
    extra.forEach((e, i) => {
      if (e <= 0) return;
      extra[i] = e - 1;
      give(i);
    });
  }
  const discard = Array.from({ length: V7_OUT_TYPE_COUNT }, () => 0);
  for (const t of deck) discard[t] = (discard[t] as number) + 1;
  deck.length = 0;
  return { hands, discard };
}

/** 手札の内訳。減刑3枚(ラウンドごとの年数)+配られたアウトの枚数+看守1枚。 */
export function compositionFor(roundNo: number, outs: number): V7Composition {
  return {
    reliefYears: reliefYearsForRound(roundNo),
    outs,
    guards: 1,
  };
}

/** 減刑・看守と、配られたアウト(種類)をまとめてシャッフルした手札。 */
export function buildHand(composition: V7Composition, outTypes: readonly number[], rng: Rng): V7Card[] {
  const cards: V7Card[] = [
    ...composition.reliefYears.map((years): V7Card => ({ kind: 'relief', years })),
    ...outTypes.map((art): V7Card => ({ kind: 'out', art })),
    ...Array.from({ length: composition.guards }, (): V7Card => ({ kind: 'guard' })),
  ];
  return shuffle(cards, rng);
}

export function createGameStateV7(
  playerIds: readonly string[],
  rng: Rng,
  now: number,
  playMode: V7PlayMode = V7_DEFAULT_PLAY_MODE,
): GameStateV7 {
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
      unpaid: 0,
      paidAtEnd: 0,
      cuffed: true,
      okFaces: [seat + 1],
      keysBought: 0,
      totalRelief: 0,
      extraOuts: 0,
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
    playMode,
    currentTurnId: null,
    discardOuts: Array.from({ length: V7_OUT_TYPE_COUNT }, () => 0),
    faceDeck: [],
    buyTurnId: null,
    buyPassedIds: [],
    lastFaceDraw: null,
    roundResultReadyIds: [],
    nextGameReadyIds: [],
    winnerIds: null,
  };
  startRoundV7(state, rng, now);
  state.faceDeck = shuffle(buildFaceDeck(playersInOrder(state).map((p) => p.prisonerNumber)), rng);
  return state;
}

/** セーフ出目カード(1〜12 × V7_FACE_CARD_SETS)から、各自が最初に取る囚人番号のカードを1枚ずつ抜いたもの(シャッフル前)。 */
export function buildFaceDeck(takenFaces: readonly number[]): number[] {
  const deck: number[] = [];
  for (let f = 1; f <= V7_DIE_FACES; f++) for (let k = 0; k < V7_FACE_CARD_SETS; k++) deck.push(f);
  for (const f of takenFaces) {
    const at = deck.indexOf(f);
    if (at >= 0) deck.splice(at, 1);
  }
  return deck;
}

function playersInOrder(state: GameStateV7): V7PlayerState[] {
  return state.playerOrder.map((id) => state.players[id] as V7PlayerState);
}

/** 囚人番号の順(=時計回り)。 */
function playersByPrisonerNumber(state: GameStateV7): V7PlayerState[] {
  return playersInOrder(state).sort((a, b) => a.prisonerNumber - b.prisonerNumber);
}

/** 手番順のとき、ラウンドの最初の手番の人(V7_FIRST_TURN_RULE)。飛ばす対象なら次の囚人番号へ。誰もいなければnull。 */
export function firstTurnPlayerId(state: GameStateV7): string | null {
  const order = playersByPrisonerNumber(state);
  if (order.length === 0) return null;
  const rule: string = V7_FIRST_TURN_RULE;
  const start = rule === 'rotateByRound' ? (Math.max(1, state.roundNo) - 1) % order.length : 0;
  for (let k = 0; k < order.length; k++) {
    const p = order[(start + k) % order.length] as V7PlayerState;
    if (p.status === 'playing') return p.playerId;
  }
  return null;
}

/** めくる減刑がもう残っていない(めくっても得がない)。 */
function noReliefLeft(p: V7PlayerState): boolean {
  return p.hand.every((c, i) => c.kind !== 'relief' || p.flipped[i] === true);
}

/** 手番を次の人へ(囚人番号の順。やめた人・アウトの人は飛ばす)。誰も残っていなければnull。 */
function advanceTurn(state: GameStateV7, fromId: string): void {
  const order = playersByPrisonerNumber(state);
  const at = order.findIndex((p) => p.playerId === fromId);
  for (let k = 1; k <= order.length; k++) {
    const p = order[(at + k) % order.length] as V7PlayerState;
    if (p.status === 'playing') {
      state.currentTurnId = p.playerId;
      return;
    }
  }
  state.currentTurnId = null;
}

/** 次のラウンドの手札を配ってround_activeに入る。同時モードは砂時計を動かし始め、手番順は最初の手番を決める。 */
export function startRoundV7(state: GameStateV7, rng: Rng, now: number): void {
  state.roundNo += 1;
  state.phase = 'round_active';
  state.lastRoundSummary = null;
  state.roundResultReadyIds = [];
  const players = playersInOrder(state);
  const { hands, discard } = dealOuts(
    players.map((p) => V7_BASE_OUTS + p.extraOuts),
    shuffle(buildOutDeck(), rng),
  );
  state.discardOuts = discard;
  players.forEach((p, i) => {
    const outTypes = hands[i] as number[];
    p.composition = compositionFor(state.roundNo, outTypes.length);
    p.hand = buildHand(p.composition, outTypes, rng);
    p.flipped = p.hand.map(() => false);
    p.flipOrder = [];
    p.pending = 0;
    p.outs = 0;
    p.forcedFlip = false;
    p.status = 'playing';
    p.rolled = false;
    p.lastRoll = null;
  });
  if (state.playMode === 'turn') {
    state.roundEndsAt = null;
    state.currentTurnId = firstTurnPlayerId(state);
  } else {
    state.roundEndsAt = now + state.roundTimerSeconds * 1000;
    state.currentTurnId = null;
  }
}

function getPlayer(state: GameStateV7, playerId: string): V7PlayerState | undefined {
  return state.players[playerId];
}

export type V7FlipResult =
  | { readonly ok: true; readonly card: V7Card; readonly roundEnded: boolean }
  | Failure;

function notYourTurn(state: GameStateV7, playerId: string): boolean {
  return state.playMode === 'turn' && state.currentTurnId !== playerId;
}

/**
 * 自分の手札のindex番目をめくる。手番順なら自分の手番だけ(1枚めくったら次の人へ)。
 * 看守の直後はやめられず、続けて1枚めくる(手番順でも同じ手番の中で)。
 * その1枚が減刑か、ペアにならないアウトなら仮の減刑に+1年(後でアウトになれば消える)。
 */
export function flipCardV7(state: GameStateV7, playerId: string, index: number, now: number): V7FlipResult {
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'めくれるフェーズではありません');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (p.status !== 'playing') return fail('CANNOT_FLIP', 'このラウンドはもうめくれません');
  if (notYourTurn(state, playerId)) return fail('NOT_YOUR_TURN', 'あなたの手番ではありません');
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
    // そのラウンドにすでに同じ種類をめくっていたらアウト。
    const pair = p.flipOrder.slice(0, -1).some((i) => {
      const c = p.hand[i] as V7Card;
      return c.kind === 'out' && c.art === card.art;
    });
    p.outs += 1;
    if (pair) {
      p.status = 'out';
      p.pending = 0;
    } else if (wasForced) {
      p.pending += V7_GUARD_BONUS;
    }
  } else {
    p.forcedFlip = true;
  }

  if (p.status === 'playing' && noReliefLeft(p)) {
    p.forcedFlip = false;
    p.status = 'stopped';
  }
  if (state.playMode === 'turn' && !(p.status === 'playing' && p.forcedFlip)) advanceTurn(state, playerId);

  const roundEnded = finishRoundIfReadyV7(state, now, false);
  return { ok: true, card, roundEnded };
}

/** やめる。やめた時点の仮の減刑が確定する。看守の直後はやめられない。 */
export function stopV7(state: GameStateV7, playerId: string, now: number): { readonly ok: true; readonly roundEnded: boolean } | Failure {
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'やめられるフェーズではありません');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (p.status !== 'playing') return fail('CANNOT_STOP', 'このラウンドはもう終わっています');
  if (notYourTurn(state, playerId)) return fail('NOT_YOUR_TURN', 'あなたの手番ではありません');
  if (p.forcedFlip) return fail('FORCED_FLIP', '看守カードの次の1枚は必ずめくります');
  p.status = 'stopped';
  if (state.playMode === 'turn') advanceTurn(state, playerId);
  const roundEnded = finishRoundIfReadyV7(state, now, false);
  return { ok: true, roundEnded };
}

/** 未払いも含めた刑期(釈放の判定やCPUの判断に使う)。 */
export function sentenceWithUnpaid(p: { readonly sentence: number; readonly unpaid: number }): number {
  return p.sentence + p.unpaid;
}

/** 刑期0年(未払い込み)で手錠も外れている = 釈放。 */
function isReleased(p: V7PlayerState): boolean {
  return !p.cuffed && sentenceWithUnpaid(p) <= 0;
}

/**
 * 全員がやめた/アウトになった、または時間切れなら精算してtrue。
 * 確定した減刑だけ刑期を減らし(手錠付きは0年、手錠なしは未払いを打ち消す所で止める)、
 * 手錠が外れていて刑期+未払いが0年の人は釈放(優勝)。
 * 釈放が出たら round_end(読んだらゲーム終了)、出なければ dice へ。
 */
export function finishRoundIfReadyV7(state: GameStateV7, now: number, timedOut: boolean): boolean {
  if (state.phase !== 'round_active') return false;
  const players = playersInOrder(state);
  if (!timedOut && players.some((p) => p.status === 'playing')) return false;

  const summaries = players.map((p) => {
    if (p.status === 'playing') {
      p.status = 'timeout';
      p.forcedFlip = false;
    }
    const relief = p.status === 'out' ? 0 : p.pending;
    const sentenceBefore = p.sentence;
    p.sentence = Math.max(p.cuffed ? 0 : 0 - p.unpaid, p.sentence - relief);
    p.totalRelief += relief;
    p.reliefByRound.push(relief);
    return {
      playerId: p.playerId,
      relief,
      outs: p.outs,
      status: p.status,
      sentenceBefore,
      sentenceAfter: p.sentence,
      unpaid: p.unpaid,
      hand: [...p.hand],
      flipOrder: [...p.flipOrder],
      roll: null,
      unlocked: false,
      gotOut: false,
    };
  });
  // このラウンドの分を足した累計の減刑トップ(同点は全員)がアウトを1枚もらう。以後のラウンドにずっと持ち越す。
  const topIds = topTotalReliefIds(players);
  const rows: V7RoundPlayerSummary[] = summaries.map((row) => {
    const gotOut = topIds.includes(row.playerId);
    if (gotOut) (state.players[row.playerId] as V7PlayerState).extraOuts += 1;
    return { ...row, gotOut };
  });

  state.currentTurnId = null;
  // 砂時計の持ち越し(ver6と同じ): 時間切れなら次は満タン、そうでなければ残り時間をそのまま。手番順では使わない(残りは変わらない)。
  const remainingMs = state.roundEndsAt !== null ? Math.max(0, state.roundEndsAt - now) : state.roundTimerSeconds * 1000;
  state.roundTimerSeconds = timedOut ? V7_ROUND_TIMER_SECONDS : Math.ceil(remainingMs / 1000);
  state.roundEndsAt = null;

  const releasedIds = players.filter(isReleased).map((p) => p.playerId);
  state.lastRoundSummary = { roundNo: state.roundNo, timedOut, players: rows, releasedIds };
  state.roundResultReadyIds = [];
  for (const p of players) {
    p.rolled = false;
    p.lastRoll = null;
  }
  if (releasedIds.length > 0) {
    state.winnerIds = releasedIds;
    state.phase = 'round_end';
  } else {
    startBuyPhase(state);
  }
  return true;
}

/** 買うフェーズで引ける人(手錠が付いていて、このラウンドまだパスしていない)。 */
function canStillBuy(state: GameStateV7, p: V7PlayerState): boolean {
  return p.cuffed && !state.buyPassedIds.includes(p.playerId);
}

/**
 * 囚人番号の順で start 番目(その人を含む)から、まだ引ける人を探して buyTurnId にする。
 * 誰もいない、または山札が尽きていたら dice へ。
 */
function setBuyTurnFrom(state: GameStateV7, start: number): void {
  const order = playersByPrisonerNumber(state);
  if (state.faceDeck.length > 0) {
    for (let k = 0; k < order.length; k++) {
      const p = order[(start + k) % order.length] as V7PlayerState;
      if (canStillBuy(state, p)) {
        state.buyTurnId = p.playerId;
        return;
      }
    }
  }
  state.buyTurnId = null;
  state.phase = 'dice';
  finishDiceIfReady(state);
}

/** 買うフェーズに入る。そのラウンドの最初の手番の人(V7_FIRST_TURN_RULE)から囚人番号の順。同時モードでも手番順。 */
function startBuyPhase(state: GameStateV7): void {
  state.phase = 'buy';
  state.buyPassedIds = [];
  state.lastFaceDraw = null;
  const n = state.playerOrder.length;
  const rule: string = V7_FIRST_TURN_RULE;
  setBuyTurnFrom(state, rule === 'rotateByRound' ? (Math.max(1, state.roundNo) - 1) % n : 0);
}

function advanceBuyTurn(state: GameStateV7, fromId: string): void {
  const at = playersByPrisonerNumber(state).findIndex((p) => p.playerId === fromId);
  setBuyTurnFrom(state, at + 1);
}

function checkBuyTurn(state: GameStateV7, playerId: string): V7PlayerState | Failure {
  if (state.phase !== 'buy') return fail('INVALID_PHASE', '出目カードを買うフェーズではありません');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (state.buyTurnId !== playerId) return fail('NOT_YOUR_TURN', 'あなたが選ぶ番ではありません');
  return p;
}

/**
 * 出目カードを1枚引く(代金1年は未払いに記録し、ゲーム終了時に刑期へ足す)。買うフェーズの自分の番だけ。
 * 引いた数字をもう持っていたら V7_REDRAW_DUPLICATE_FACE に従う(捨てて無料で引き直す/ムダになる)。引いたら次の人の番。
 */
export function drawKeyV7(state: GameStateV7, playerId: string): V7Result {
  const p = checkBuyTurn(state, playerId);
  if ('ok' in p) return p;
  if (state.faceDeck.length === 0) return fail('FACE_DECK_EMPTY', '出目カードの山札がもうありません');
  p.unpaid += V7_KEY_COST;
  p.keysBought += 1;
  const drawn: number[] = [];
  let got: number | null = null;
  while (state.faceDeck.length > 0) {
    const face = state.faceDeck.pop() as number;
    drawn.push(face);
    if (!p.okFaces.includes(face)) {
      got = face;
      p.okFaces.push(face);
      p.okFaces.sort((a, b) => a - b);
      break;
    }
    if (!V7_REDRAW_DUPLICATE_FACE) break;
  }
  state.lastFaceDraw = { playerId, drawn, got };
  advanceBuyTurn(state, playerId);
  return { ok: true };
}

/** パス。このラウンドの買うフェーズではもう引けない。全員がパスしたら(山札が尽きても) dice へ。 */
export function passBuyV7(state: GameStateV7, playerId: string): V7Result {
  const p = checkBuyTurn(state, playerId);
  if ('ok' in p) return p;
  state.buyPassedIds.push(playerId);
  advanceBuyTurn(state, playerId);
  return { ok: true };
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
  const released = players.filter(isReleased).map((p) => p.playerId);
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

/** ゲーム終了時: 未払いをまとめて刑期へ足す。 */
export function settleUnpaidV7(state: GameStateV7): void {
  for (const p of playersInOrder(state)) {
    p.sentence += p.unpaid;
    p.paidAtEnd += p.unpaid;
    p.unpaid = 0;
  }
}

/**
 * round_endから先へ: 釈放が出ていた、または最終ラウンドの後なら未払いを刑期へ足して結果発表
 * (勝者は足した後の刑期で決める)、それ以外は次のラウンド。
 */
export function advanceFromRoundEndV7(state: GameStateV7, rng: Rng, now: number): V7Result {
  if (state.phase !== 'round_end') return fail('INVALID_PHASE', 'ラウンドの結果を表示中ではありません');
  if (state.winnerIds !== null || state.roundNo >= V7_TOTAL_ROUNDS) {
    state.lastRoundSummary = null;
    state.roundResultReadyIds = [];
    settleUnpaidV7(state);
    if (state.winnerIds === null) state.winnerIds = decideWinnersV7(playersInOrder(state));
    state.phase = 'game_end';
  } else {
    startRoundV7(state, rng, now);
  }
  return { ok: true };
}

/** 手錠が外れている人の中で刑期が一番少ない人(同点は同時優勝)。誰も外せなかったら全員の中で。未払いを足した後の刑期を渡すこと。 */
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
