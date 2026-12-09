/**
 * ver7(インカの黄金風)のルール層。GameStateV7を直接書き換える関数群(純粋TS、DOM非依存)。
 * 典拠: Notion ver7-draft。ver6(src/shared/game/*)とは状態も関数も共有しない。
 *
 * 流れ: round_active(手番順に1枚ずつ、または全員同時にめくる) → buy(手錠が付いている人が手番順に出目カードを引くかパス)
 *       → dice(手錠が付いている人がダイスを振る) → round_end(全員が読んだら次へ)
 *       → 次のラウンド / game_end。誰かが刑期0年で手錠も外れていれば、buy と dice を飛ばして round_end の後に game_end。
 * 毎ラウンドの手札は 減刑3枚+看守1枚+アウト3枚(+もらった分)。そのラウンドにめくったアウトの合計が3つになったらアウト(減刑0)。
 * 看守をめくったら全員共通の看守イベント山(6種類×2枚、尽きたら捨て札を戻す)から1枚引いて、そのとおりにする(V7GuardEventKind)。
 * 各ラウンドの終わりに累計の減刑が一番多い人(同点は全員、0年は対象外)はアウトを1つもらい、以後のラウンドにずっと足す。
 * 手札は最大8枚。足すと8枚を超える分は、カードを増やす代わりに手札のアウト1枚を「2アウト」(めくるとアウト2つ分)に変える。
 * アウトの絵柄(art)は見た目だけで、ルールには関係ない。
 * セーフ出目カード(OKの目)は1〜12が3セットの山札。ゲーム開始時に各自の囚人番号のカードを抜き、残りをシャッフルして裏向きの山札にする。
 * 買うフェーズで刑期1年を払って1枚引き、その数字がOKの目になる。代金は「未払い」に貯め、game_end に入るときにまとめて刑期へ足す。
 */

import type { Rng } from '../types.js';
import { isPlayerCount } from '../types.js';

export const V7_RULES_VERSION = 7;
export const V7_TOTAL_ROUNDS = 4;
export const V7_STARTING_SENTENCE = 40;
export const V7_ROUND_TIMER_SECONDS = 300;
/** 毎ラウンド各自の手札に入るアウトの基本枚数(累計の減刑トップでもらった分を足す)。 */
export const V7_BASE_OUTS = 3;
/** そのラウンドにめくったアウトの合計(2アウトは2つ)がこの数に達したらアウト。 */
export const V7_OUTS_TO_BUST = 3;
/** 手札の上限枚数。超える分はアウトを2アウトに変える。 */
export const V7_HAND_LIMIT = 8;
/** 減刑3枚+看守1枚。 */
const V7_NON_OUT_CARDS = 4;
/** アウトの絵柄の数(見た目だけ。cardArt で使い分ける)。 */
export const V7_OUT_ART_COUNT = 5;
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
/** 看守イベント「見回り」: 次にめくった1枚が減刑なら、仮の減刑に足す年数。 */
export const V7_GUARD_BONUS = 1;
/** 看守イベント「差し入れ」: その場で確定で減らす刑期(年)。 */
export const V7_GIFT_YEARS = 1;

/**
 * 看守イベント(看守カードをめくったら共通の山から1枚引いて、全員に見せてそのとおりにする)。
 * patrol 見回り: 次の1枚を必ずめくる(減刑なら仮の減刑に+1年、アウトなら普通にアウト)
 * gift 差し入れ: 刑期をその場で1年確定で減らす(後でアウトになっても消えない)
 * inspection 抜き打ち検査: ここまでのこのラウンドの仮の減刑を確定させる(後でアウトになっても消えない)
 * doze 居眠り: このラウンドで次にめくるアウトを1つ少なく数える
 * lockdown 厳戒態勢: このラウンドで次にめくるアウトを1つ多く数える
 * amnesty 恩赦のうわさ: セーフ出目カードの山札から無料で1枚引く(手錠が外れている/山札が尽きていたら何も起きない)
 */
export type V7GuardEventKind = 'patrol' | 'gift' | 'inspection' | 'doze' | 'lockdown' | 'amnesty';
export const V7_GUARD_EVENT_KINDS: readonly V7GuardEventKind[] = ['patrol', 'gift', 'inspection', 'doze', 'lockdown', 'amnesty'];
/** 看守イベント山の各種類の枚数(6種類×2枚=12枚)。 */
export const V7_GUARD_EVENT_COPIES = 2;

/** 引いた看守イベント(全員に見せる)。seq はゲームの中で1から増える通し番号(画面で新しく出たかの判定用)。 */
export interface V7GuardEventRecord {
  readonly seq: number;
  readonly roundNo: number;
  readonly playerId: string;
  readonly kind: V7GuardEventKind;
  /** gift: 実際に減った年数 / inspection: 確定させた年数。それ以外は0。 */
  readonly years: number;
  /** amnesty: 引いた出目カード(何も起きなければnull)。 */
  readonly faceDraw: V7FaceDraw | null;
}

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

/** out の value はめくったときのアウトの数(1 か 2アウトの 2)。art は絵柄(0〜4、見た目だけ)。 */
export type V7Card =
  | { readonly kind: 'relief'; readonly years: number }
  | { readonly kind: 'out'; readonly value: number; readonly art: number }
  | { readonly kind: 'guard' };

export type V7Phase = 'round_active' | 'buy' | 'dice' | 'round_end' | 'game_end';

/** playing: まだめくれる / stopped: やめた(めくる減刑が残っていない場合も) / out: アウトの合計が3つ / timeout: 時間切れで確定。 */
export type V7Status = 'playing' | 'stopped' | 'out' | 'timeout';

/** 手札の中身の内訳(本人も知っている。並びは分からない)。outs はアウトのカードの枚数、そのうち doubleOuts 枚が2アウト。 */
export interface V7Composition {
  readonly reliefYears: readonly number[];
  readonly outs: number;
  readonly doubleOuts: number;
  readonly guards: number;
}

/** 内訳のアウトの合計(2アウトは2つ)。 */
export function outTotal(c: { readonly outs: number; readonly doubleOuts: number }): number {
  return c.outs + c.doubleOuts;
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
  /** ラウンドの終わりに累計の減刑トップでもらったアウトの数。以後のラウンドの手札に毎回足す(基本の3枚に足す。8枚を超える分は2アウトにする)。 */
  extraOuts: number;
  reliefByRound: number[];
  hand: V7Card[];
  composition: V7Composition;
  flipped: boolean[];
  /** めくった順の手札index。 */
  flipOrder: number[];
  /** このラウンドの仮の減刑(アウトになると0)。 */
  pending: number;
  /** このラウンドに抜き打ち検査で確定した減刑(アウトになっても消えない。ラウンドの終わりに刑期から引く)。 */
  locked: number;
  /** このラウンドに差し入れでもう減らした刑期(刑期には反映済み。ジャッジの表示と累計の減刑用)。 */
  gift: number;
  /** 次にめくるアウトの数え方の補正(居眠り-1・厳戒態勢+1の合計)。アウトをめくったら0に戻り、ラウンドの終わりで消える。 */
  outModifier: number;
  /** このラウンドに引いた看守イベント(席の表示用)。 */
  guardEvent: V7GuardEventKind | null;
  /** このラウンドにめくったアウトの合計(2アウトは2つ)。 */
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
  /** relief のうち、抜き打ち検査で確定した分と差し入れの分。 */
  readonly locked: number;
  readonly gift: number;
  /** このラウンドに引いた看守イベント。 */
  readonly guardEvent: V7GuardEventKind | null;
  /** ジャッジ時点の未払い(その後の買うフェーズで引いた分は unpaid を見る)。 */
  readonly unpaid: number;
  readonly hand: readonly V7Card[];
  readonly flipOrder: readonly number[];
  /** dice フェーズの結果(振っていなければnull)。 */
  roll: number | null;
  /** このラウンドの後のダイスで手錠が外れたか。 */
  unlocked: boolean;
  /** このラウンドの終わりに累計の減刑がトップで、アウトを1つもらったか。 */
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
  /** セーフ出目カードの山札(末尾から引く。裏向きでサーバーだけが持ち、ビューには枚数だけ出す)。 */
  faceDeck: number[];
  /** buy フェーズで、いま引くかパスかを選ぶ人(それ以外ではnull)。 */
  buyTurnId: string | null;
  /** このラウンドの buy フェーズでパスした人(もう引けない)。 */
  buyPassedIds: string[];
  /** 直前に引いた出目カード(表示用)。drawn は引いた順(持っていて捨てた分も含む)、got はOKの目になった数字(ムダならnull)。 */
  lastFaceDraw: V7FaceDraw | null;
  /** 看守イベント山(末尾から引く。尽きたら捨て札をシャッフルして戻す)と捨て札。 */
  guardDeck: V7GuardEventKind[];
  guardDiscard: V7GuardEventKind[];
  /** 直前に引いた看守イベント(全員に見せる。どのラウンドのものかは roundNo)。 */
  lastGuardEvent: V7GuardEventRecord | null;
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

/**
 * アウトのカードの枚数と、そのうちの2アウトの枚数。基本3枚にもらった分を足し、手札が8枚を超える分は
 * カードを増やさずにアウト1枚を2アウトに変える(全部2アウトになったらそれ以上は増やさない)。
 * 例: もらった0→3枚 / 1→4枚 / 2→4枚(うち2アウト1) / … / 5以上→4枚すべて2アウト(合計8)。
 */
export function outCardsFor(extraOuts: number): { outs: number; doubleOuts: number } {
  const wanted = V7_BASE_OUTS + Math.max(0, extraOuts);
  const outs = Math.min(wanted, V7_HAND_LIMIT - V7_NON_OUT_CARDS);
  return { outs, doubleOuts: Math.min(outs, wanted - outs) };
}

/** 手札の内訳。減刑3枚(ラウンドごとの年数)+アウト(もらった分を足す)+看守1枚。 */
export function compositionFor(roundNo: number, extraOuts: number): V7Composition {
  return {
    reliefYears: reliefYearsForRound(roundNo),
    ...outCardsFor(extraOuts),
    guards: 1,
  };
}

/** 内訳どおりの札をシャッフルした手札。アウトの絵柄はランダム(見た目だけ)。 */
export function buildHand(composition: V7Composition, rng: Rng): V7Card[] {
  const cards: V7Card[] = [
    ...composition.reliefYears.map((years): V7Card => ({ kind: 'relief', years })),
    ...Array.from({ length: composition.outs }, (_, i): V7Card => ({
      kind: 'out',
      value: i < composition.doubleOuts ? 2 : 1,
      art: Math.floor(rng() * V7_OUT_ART_COUNT),
    })),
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
      composition: { reliefYears: [], outs: 0, doubleOuts: 0, guards: 0 },
      flipped: [],
      flipOrder: [],
      pending: 0,
      locked: 0,
      gift: 0,
      outModifier: 0,
      guardEvent: null,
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
    faceDeck: [],
    buyTurnId: null,
    buyPassedIds: [],
    lastFaceDraw: null,
    guardDeck: [],
    guardDiscard: [],
    lastGuardEvent: null,
    roundResultReadyIds: [],
    nextGameReadyIds: [],
    winnerIds: null,
  };
  startRoundV7(state, rng, now);
  state.faceDeck = shuffle(buildFaceDeck(playersInOrder(state).map((p) => p.prisonerNumber)), rng);
  state.guardDeck = shuffle(buildGuardEventDeck(), rng);
  return state;
}

/** 看守イベント山(シャッフル前)。6種類×V7_GUARD_EVENT_COPIES枚。 */
export function buildGuardEventDeck(): V7GuardEventKind[] {
  return V7_GUARD_EVENT_KINDS.flatMap((k) => Array.from({ length: V7_GUARD_EVENT_COPIES }, () => k));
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
  for (const p of playersInOrder(state)) {
    p.composition = compositionFor(state.roundNo, p.extraOuts);
    p.hand = buildHand(p.composition, rng);
    p.flipped = p.hand.map(() => false);
    p.flipOrder = [];
    p.pending = 0;
    p.locked = 0;
    p.gift = 0;
    p.outModifier = 0;
    p.guardEvent = null;
    p.outs = 0;
    p.forcedFlip = false;
    p.status = 'playing';
    p.rolled = false;
    p.lastRoll = null;
  }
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
 * 看守をめくったら看守イベント山から1枚引いてそのとおりにする(resolveGuardEvent)。
 * 「見回り」の直後はやめられず、続けて1枚めくる(手番順でも同じ手番の中で)。その1枚の追加効果は applyGuardFollowUp。
 * アウトは居眠り・厳戒態勢の補正をかけて数え、合計が3つに達したらアウト(仮の減刑は0。確定した分は残る)。
 * rng は看守イベント山が尽きて捨て札をシャッフルするときだけ使う。
 */
export function flipCardV7(state: GameStateV7, playerId: string, index: number, now: number, rng: Rng = Math.random): V7FlipResult {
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
    p.pending += card.years;
  } else if (card.kind === 'out') {
    p.outs += countedOuts(card.value, p.outModifier);
    p.outModifier = 0;
  } else {
    resolveGuardEvent(state, p, drawGuardEvent(state, rng));
  }
  if (wasForced) applyGuardFollowUp(p, card);
  if (p.outs >= V7_OUTS_TO_BUST) {
    p.status = 'out';
    p.pending = 0;
  }

  if (p.status === 'playing' && noReliefLeft(p)) {
    p.forcedFlip = false;
    p.status = 'stopped';
  }
  if (state.playMode === 'turn' && !(p.status === 'playing' && p.forcedFlip)) advanceTurn(state, playerId);

  const roundEnded = finishRoundIfReadyV7(state, now, false);
  return { ok: true, card, roundEnded };
}

/** アウトのカード(value=1か2)を、補正(居眠り-1/厳戒態勢+1の合計)をかけていくつに数えるか。0未満にはしない。 */
export function countedOuts(value: number, modifier: number): number {
  return Math.max(0, value + modifier);
}

/** 看守イベント山から1枚引く(尽きていたら捨て札をシャッフルして山に戻す)。引いた札はそのまま捨て札へ。 */
export function drawGuardEvent(state: GameStateV7, rng: Rng): V7GuardEventKind {
  if (state.guardDeck.length === 0) {
    state.guardDeck = shuffle(state.guardDiscard.length > 0 ? state.guardDiscard : buildGuardEventDeck(), rng);
    state.guardDiscard = [];
  }
  const kind = state.guardDeck.pop() as V7GuardEventKind;
  state.guardDiscard.push(kind);
  return kind;
}

/** 看守イベントの効果をかけて、全員に見せる記録(lastGuardEvent)を残す。 */
export function resolveGuardEvent(state: GameStateV7, p: V7PlayerState, kind: V7GuardEventKind): V7GuardEventRecord {
  let years = 0;
  let faceDraw: V7FaceDraw | null = null;
  switch (kind) {
    case 'patrol':
      p.forcedFlip = true;
      break;
    case 'gift': {
      const before = p.sentence;
      p.sentence = Math.max(sentenceFloor(p), p.sentence - V7_GIFT_YEARS);
      years = before - p.sentence;
      p.gift += years;
      break;
    }
    case 'inspection':
      years = p.pending;
      p.locked += p.pending;
      p.pending = 0;
      break;
    case 'doze':
      p.outModifier -= 1;
      break;
    case 'lockdown':
      p.outModifier += 1;
      break;
    case 'amnesty':
      if (p.cuffed && state.faceDeck.length > 0) faceDraw = drawFaceCard(state, p);
      break;
  }
  p.guardEvent = kind;
  const record: V7GuardEventRecord = { seq: (state.lastGuardEvent?.seq ?? 0) + 1, roundNo: state.roundNo, playerId: p.playerId, kind, years, faceDraw };
  state.lastGuardEvent = record;
  return record;
}

/** 看守イベント「見回り」の次に(強制で)めくった1枚の追加効果。減刑なら仮の減刑に+1年、アウトなら何もしない(普通にアウトとして数える)。 */
export function applyGuardFollowUp(p: V7PlayerState, card: V7Card): void {
  if (card.kind === 'relief') p.pending += V7_GUARD_BONUS;
}

/** 刑期をそれより下げない所(手錠付きは0年、手錠なしは未払いを打ち消す所)。 */
function sentenceFloor(p: V7PlayerState): number {
  return p.cuffed ? 0 : 0 - p.unpaid;
}

/** やめる。やめた時点の仮の減刑が確定する。看守の直後はやめられない。 */
export function stopV7(state: GameStateV7, playerId: string, now: number): { readonly ok: true; readonly roundEnded: boolean } | Failure {
  if (state.phase !== 'round_active') return fail('INVALID_PHASE', 'やめられるフェーズではありません');
  const p = getPlayer(state, playerId);
  if (p === undefined) return fail('NOT_IN_GAME', 'このゲームの参加者ではありません');
  if (p.status !== 'playing') return fail('CANNOT_STOP', 'このラウンドはもう終わっています');
  if (notYourTurn(state, playerId)) return fail('NOT_YOUR_TURN', 'あなたの手番ではありません');
  if (p.forcedFlip) return fail('FORCED_FLIP', '看守の見回り中は次の1枚を必ずめくります');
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
    // 差し入れの分はもう刑期から引いてある。抜き打ち検査で確定した分はアウトでも残る。
    const settled = p.locked + (p.status === 'out' ? 0 : p.pending);
    const relief = settled + p.gift;
    const sentenceBefore = p.sentence + p.gift;
    p.sentence = Math.max(sentenceFloor(p), p.sentence - settled);
    p.totalRelief += relief;
    p.reliefByRound.push(relief);
    return {
      playerId: p.playerId,
      relief,
      outs: p.outs,
      status: p.status,
      sentenceBefore,
      sentenceAfter: p.sentence,
      locked: p.locked,
      gift: p.gift,
      guardEvent: p.guardEvent,
      unpaid: p.unpaid,
      hand: [...p.hand],
      flipOrder: [...p.flipOrder],
      roll: null,
      unlocked: false,
      gotOut: false,
    };
  });
  // このラウンドの分を足した累計の減刑トップ(同点は全員)がアウトを1つもらう。以後のラウンドにずっと持ち越す。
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
  state.lastFaceDraw = drawFaceCard(state, p);
  advanceBuyTurn(state, playerId);
  return { ok: true };
}

/** 出目カードを山札から1枚引いてOKの目に足す(代金は呼ぶ側で)。持っている数字なら V7_REDRAW_DUPLICATE_FACE に従う。 */
function drawFaceCard(state: GameStateV7, p: V7PlayerState): V7FaceDraw {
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
  return { playerId: p.playerId, drawn, got };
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
