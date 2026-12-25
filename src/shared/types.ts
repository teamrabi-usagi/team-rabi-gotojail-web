/**
 * 型定義の唯一の出所。src/server と src/client はここから import する。
 * Socket.IOイベント型はPhase 1以降で ClientToServerEvents / ServerToClientEvents を追加する。
 */

export type PlayerCount = 2 | 3 | 4 | 5 | 6;

export function isPlayerCount(n: number): n is PlayerCount {
  return Number.isInteger(n) && n >= 2 && n <= 6;
}

/** 正式な人数は3〜6人。2人はおまけルール(看守付き安全札なし=看守イベントなし)。 */
export const OFFICIAL_MIN_PLAYERS = 3;

/** 乱数源。テストでは決定的な関数を渡す。本番コードでは Math.random() を直接使わない。 */
export type Rng = () => number;

/** カード種類。「終了カード」は物理版専用の向き目印でデジタル版には存在しない。 */
export type CardKind = 'plain' | 'guard' | 'lucky' | 'bomb';

/**
 * チャンスカード(lucky)が、差し込まれた位置によってどう扱われるか(docs/RULE_SPEC.md §5)。
 * - chance: 今までどおりのチャンス(次にめくった札がセーフなら刑期を1枚返す)。
 * - safe: ボムの直前に入れられた。ただのセーフ札として扱う。
 * - bomb: ボムの中に入れられた。ボムとして扱う(めくったら爆発)。
 * 位置からの判定は src/shared/rules/luckyPlacement.ts の chancePlacementRole() だけで行う。
 */
export type ChanceRole = 'chance' | 'safe' | 'bomb';

/** 1枚のカード。安全側(plain/guard)は1〜5の番号付き。lucky/bombは番号なし(null)。 */
export interface Card {
  readonly kind: CardKind;
  readonly number: number | null;
  /** luckyのみ。差し込まれた時点で決まる扱い。 */
  readonly chanceRole?: ChanceRole;
}

/** めくったら爆発する札か(ボム、またはボム扱いのチャンス)。 */
export function actsAsBomb(card: Card): boolean {
  return card.kind === 'bomb' || (card.kind === 'lucky' && card.chanceRole === 'bomb');
}

/** 隣人の方向。看守イベントで「右隣/左隣のプレイヤーについて答える」の指定に使う。 */
export type NeighborDirection = 'left' | 'right';

// ---------------------------------------------------------------------------
// ルーム / プレイヤー（Phase 1の範囲）
// ---------------------------------------------------------------------------

export type RoomStatus = 'lobby' | 'playing' | 'finished';

/** 遊ぶルールの版。ロビーでホストが選ぶ。 */
/** 遊べるルールの版の一覧。増やすときはここに足すだけで、新しい部屋の既定(一番大きい番号)とロビーのボタンが追従する。 */
export const RULES_VERSIONS = [6, 7, 9, 10, 11, 12] as const;

export type RulesVersion = (typeof RULES_VERSIONS)[number];

/** 新しい部屋の既定: いつも一番大きい版。 */
export const LATEST_RULES_VERSION: RulesVersion = RULES_VERSIONS.reduce<RulesVersion>((a, b) => (b > a ? b : a), RULES_VERSIONS[0]);

export function isRulesVersion(value: unknown): value is RulesVersion {
  return (RULES_VERSIONS as readonly unknown[]).includes(value);
}

/** 全員へ配ってよいプレイヤー情報。reconnectToken は絶対に含めない。 */
export interface PublicPlayer {
  readonly id: string;
  readonly name: string;
  readonly isHost: boolean;
  readonly connected: boolean;
  /** CPUプレイヤーならその強さ。人間ならnull。 */
  readonly cpuLevel: CpuLevel | null;
}

/** 全員へ配ってよいルーム情報。 */
export interface PublicRoomState {
  readonly code: string;
  readonly status: RoomStatus;
  readonly players: readonly PublicPlayer[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly rulesVersion: RulesVersion;
  /** ver7の進め方(手番順 / 同時)。ロビーでホストが選ぶ。 */
  readonly v7Mode: V7PlayMode;
}

/** 参加/再接続に成功した本人だけに送る情報（他プレイヤーへbroadcastしない）。 */
export interface SelfIdentity {
  readonly playerId: string;
  /** sessionStorageへ保存し、再接続時に提示する。本人のsocketにのみ送る。 */
  readonly reconnectToken: string;
}

// game:* イベントのpayload型は src/shared/game/{publicState,handsView,state}.ts が出所。
// type-only importなので実行時の循環importにはならない（verbatimModuleSyntax）。
import type { PublicGameState } from './game/publicState.js';
import type { HandsView } from './game/handsView.js';
import type { RoundResolvedSummary } from './game/state.js';
import type { CpuLevel } from './cpu/cpuPlayer.js';
import type { V7View } from './v7/view.js';
import type { V7PlayMode } from './v7/engine.js';
import type { V9View } from './v9/view.js';
import type { V9PlayMode } from './v9/engine.js';
import type { V10View } from './v10/view.js';
import type { V11View } from './v11/view.js';
import type { V12View } from './v12/view.js';
import type { V12DeckId } from './v12/engine.js';

export interface ChatMessage {
  readonly id: string;
  readonly playerId: string;
  readonly text: string;
  readonly at: number;
}

// ---------------------------------------------------------------------------
// Socket.IO イベント（docs/WEB_ARCHITECTURE.md §3）
// ---------------------------------------------------------------------------

export interface ClientToServerEvents {
  'room:create': (payload: { name: string }) => void;
  'room:join': (payload: { code: string; name: string }) => void;
  'room:reconnect': (payload: { code: string; reconnectToken: string }) => void;
  'room:leave': () => void;
  /** hostのみ・lobby中のみ。指定した強さのCPUを1人加える(人間とCPUを合わせて最大6人)。 */
  'room:addCpu': (payload: { level: CpuLevel }) => void;
  /** hostのみ・lobby中のみ。CPUを外す。 */
  'room:removeCpu': (payload: { playerId: string }) => void;
  /** hostのみ。lobby中の2〜6人roomでゲームを開始する。 */
  'game:start': () => void;
  /** 座席iの持ち主が、自分のラッキーカードを座席(i+1)%nの手札に挿入する位置を選ぶ。 */
  'game:luckyPlacement:submit': (payload: { position: number }) => void;
  /** 自分の手札の次の1枚をめくる。手番の順序はない。 */
  'game:flip': () => void;
  /** このラウンドはこれ以上めくらないと宣言する。 */
  'game:stop': () => void;
  /** 看守イベントの対象者のみ。指定された隣人があと何枚捨てられるかを(嘘でもよい)回答する。 */
  'game:guardEvent:respond': (payload: { count: number }) => void;
  'chat:send': (payload: { text: string }) => void;
  /** ラウンド結果の表示中(round_end)のみ。接続中の全員が押すと、次のラウンド(最終ラウンドの後は結果発表)へ進む。 */
  'game:roundResult:read': () => void;
  /** 結果発表中のみ。接続中の全員が押すと、同じメンバーで次のゲームが始まる。 */
  'game:nextGame:ready': () => void;
  /** hostのみ・lobby中のみ。遊ぶルールの版(ver6 / ver7 / ver9 / ver10)を選ぶ。 */
  'room:setRules': (payload: { version: RulesVersion }) => void;
  /** hostのみ・lobby中のみ。ver7の進め方(手番順 / 同時)を選ぶ。 */
  'room:setV7Mode': (payload: { mode: V7PlayMode }) => void;
  /** ver7: 自分の手札のindex番目をめくる。 */
  'v7:flip': (payload: { index: number }) => void;
  /** ver7: やめる。 */
  'v7:stop': () => void;
  /** ver7: 買うフェーズの自分の番に、出目カードを山札から1枚引く(未払い+1年。ゲーム終了時に刑期へ足す)。 */
  'v7:buyKey': () => void;
  /** ver7: 買うフェーズの自分の番にパスする(そのラウンドはもう引けない)。 */
  'v7:passBuy': () => void;
  /** ver7: 12面ダイスを振る。 */
  'v7:roll': () => void;
  /** ver9: 手札のindex番目を表か罠で出す(全員そろうまで選び直せる)。 */
  'v9:play': (payload: { index: number; mode: V9PlayMode }) => void;
  /** ver10: 自分の手番に、残っている他人(targetId)の手札のindex番目(左=小さい方から0)を抜く。 */
  'v10:draw': (payload: { targetId: string; index: number }) => void;
  /** ver10: 自分の手番に止める。 */
  'v10:stop': () => void;
  /** ver10: アウトした直後の言い当て(手札3枚の数字。2つ以上合えば手錠が外れる)。guess=null はパス。 */
  'v10:challenge': (payload: { guess: number[] | null }) => void;
  /** ver11: 自分の手番に山札から1枚引く。 */
  'v11:draw': () => void;
  /** ver11: 引いた札を置く。toId=null は自分の手元、それ以外はその人に渡して山分け。 */
  'v11:place': (payload: { toId: string | null }) => void;
  /** ver11: 引いた札を捨てる(渡せる相手が1人もいない時だけ。★なし)。 */
  'v11:discard': () => void;
  /** ver11: 自分の手番に止める。 */
  'v11:stop': () => void;
  /** ver11: アウトした直後の言い当て。guess=null はパス。 */
  'v11:challenge': (payload: { guess: number[] | null }) => void;
  /** ver12: 自分の手番に好きな山から1枚引く。 */
  'v12:draw': (payload: { deck: V12DeckId }) => void;
  /** ver12: 引いた札を置く。toId=null は自分の場、それ以外はその人の場に山分け。 */
  'v12:place': (payload: { toId: string | null }) => void;
  /** ver12: 止める。 */
  'v12:stop': () => void;
  /** ver12: アウトになる瞬間に、みのがし札を使うか(false は使わずアウト)。 */
  'v12:pardon': (payload: { use: boolean }) => void;
  /** ver12: アウトした直後の言い当て(数字2つ)。guess=null はパス。 */
  'v12:challenge': (payload: { guess: number[] | null }) => void;
  /** ver12 看守①罪の上乗せ: 参加する山(null は参加しない)。 */
  'v12:guardAdd': (payload: { deck: V12DeckId | null }) => void;
  /** ver12 看守②罪の交換: 引く山。 */
  'v12:guardSwap': (payload: { deck: V12DeckId | null; payCardId?: number | null }) => void;
  /** ver12 看守②罪の交換: 引いた札を自分の場に置くか(false は伏せたまま捨てる)。 */
  'v12:guardSwapKeep': (payload: { keep: boolean }) => void;
  /** ver12 看守③罪の取引: 数字2つ(null は参加しない)。 */
  'v12:guardEscape': (payload: { guess: number[] | null; payCardId?: number | null }) => void;
}

export interface GuardEventTriggeredPayload {
  readonly drawerPlayerId: string;
  readonly targetPlayerId: string;
  readonly targetPrisonerNumber: number;
  readonly neighborPlayerId: string;
  readonly direction: NeighborDirection;
}

export interface GuardEventResolvedPayload {
  readonly targetPlayerId: string;
  readonly neighborPlayerId: string;
  readonly direction: NeighborDirection;
  readonly count: number;
  readonly message: string;
}

export interface ServerToClientEvents {
  /** 本人のみ。SelfIdentity を含むため broadcast 禁止。 */
  'room:joined': (payload: { self: SelfIdentity; room: PublicRoomState }) => void;
  /** ルーム全員へ。公開情報のみ。 */
  'room:state': (payload: PublicRoomState) => void;
  'room:error': (payload: { code: string; message: string }) => void;
  /** reconnect tokenで別socketが同じplayerとして接続し直したとき、引き継がれた側（旧socket）へ送る。 */
  'session:replaced': (payload: { message: string }) => void;
  /** ルーム全員へ。公開情報のみ(カード種別データは含まない)。 */
  'game:state': (payload: PublicGameState) => void;
  /** 本人のsocketへの個別emit限定。`io.to(room).emit`には絶対に載せない(docs/WEB_ARCHITECTURE.md §6)。 */
  'game:handsView': (payload: HandsView) => void;
  'game:error': (payload: { code: string; message: string }) => void;
  /** ルーム全員へ。ラウンド終了時の順位と受け取った刑期の一時的な表示用サマリ(GameStateには保存されない)。 */
  'game:round:resolved': (payload: RoundResolvedSummary) => void;
  /** ルーム全員へ。4ラウンド終了時。同率優勝あり。 */
  'game:ended': (payload: { winnerIds: readonly string[] }) => void;
  /** ルーム全員へ。看守マーク付きカードがめくられ、ラウンドが一時停止したことの公開イベント。 */
  'game:guardEvent:triggered': (payload: GuardEventTriggeredPayload) => void;
  /** ルーム全員へ。対象者が回答し、ラウンドが再開したことの公開イベント。 */
  'game:guardEvent:resolved': (payload: GuardEventResolvedPayload) => void;
  'chat:message': (payload: ChatMessage) => void;
  /** ver7: 本人のsocketへの個別emit限定(本人の未めくり札だけ隠したビュー)。 */
  'v7:view': (payload: V7View) => void;
  /** ver9: 本人のsocketへの個別emit限定(本人の手札と本人の罠の中身を含む)。 */
  'v9:view': (payload: V9View) => void;
  /** ver10: 本人のsocketへの個別emit限定(本人の手札と、本人の手札へ入った補充札を隠したビュー)。 */
  'v10:view': (payload: V10View) => void;
  /** ver11: 本人のsocketへの個別emit限定(本人の手札を隠したビュー)。 */
  'v11:view': (payload: V11View) => void;
  /** ver12: 本人のsocketへの個別emit限定。 */
  'v12:view': (payload: V12View) => void;
}
