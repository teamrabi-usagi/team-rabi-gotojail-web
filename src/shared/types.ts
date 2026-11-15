/**
 * 型定義の唯一の出所。src/server と src/client はここから import する。
 * Socket.IOイベント型はPhase 1以降で ClientToServerEvents / ServerToClientEvents を追加する。
 */

export type PlayerCount = 2 | 3 | 4 | 5;

export function isPlayerCount(n: number): n is PlayerCount {
  return n === 2 || n === 3 || n === 4 || n === 5;
}

/** 乱数源。テストでは決定的な関数を渡す。本番コードでは Math.random() を直接使わない。 */
export type Rng = () => number;

/** カード種類。「終了カード」は物理版専用の向き目印でデジタル版には存在しない。 */
export type CardKind = 'plain' | 'guard' | 'lucky' | 'bomb';

export function isSafeKind(kind: CardKind): boolean {
  return kind !== 'bomb';
}

/** 1枚のカード。安全側(plain/guard)は1〜5の番号付き。lucky/bombは番号なし(null)。 */
export interface Card {
  readonly kind: CardKind;
  readonly number: number | null;
}

/** 隣人の方向。看守イベントで「右隣/左隣のプレイヤーについて答える」の指定に使う。 */
export type NeighborDirection = 'left' | 'right';

/**
 * ルールセット。
 * - classic: 刑期トークン+座(アンティ)の従来ルール(docs/RULE_SPEC.md §1〜§13)。
 * - cuffs: 手錠ルール(Notion ver5-draft、docs/RULE_SPEC.md §14)。
 */
export type Ruleset = 'classic' | 'cuffs';

export interface RuleOptions {
  readonly ruleset: Ruleset;
  /** cuffsのみ有効(オプションA)。classicでは常にチャンスカードあり。 */
  readonly chanceCards: boolean;
  /** cuffsのみ有効(オプションB)。trueなら首を加えた手錠5つ。 */
  readonly fiveCuffs: boolean;
}

export const CLASSIC_RULES: RuleOptions = { ruleset: 'classic', chanceCards: true, fiveCuffs: false };

/** クライアントから来た値を検証し、不正・欠落ならclassicに倒す。 */
export function normalizeRuleOptions(raw: unknown): RuleOptions {
  if (typeof raw !== 'object' || raw === null) {
    return CLASSIC_RULES;
  }
  const r = raw as Record<string, unknown>;
  if (r.ruleset !== 'cuffs') {
    return CLASSIC_RULES;
  }
  return { ruleset: 'cuffs', chanceCards: r.chanceCards === true, fiveCuffs: r.fiveCuffs === true };
}

/** このルールでチャンスカードを使うか(round_setupの挿入フェーズを挟むか)。 */
export function usesChanceCards(options: RuleOptions): boolean {
  return options.ruleset === 'classic' || options.chanceCards;
}

// ---------------------------------------------------------------------------
// ルーム / プレイヤー（Phase 1の範囲）
// ---------------------------------------------------------------------------

export type RoomStatus = 'lobby' | 'playing' | 'finished';

/** 全員へ配ってよいプレイヤー情報。reconnectToken は絶対に含めない。 */
export interface PublicPlayer {
  readonly id: string;
  readonly name: string;
  readonly isHost: boolean;
  readonly connected: boolean;
}

/** 全員へ配ってよいルーム情報。 */
export interface PublicRoomState {
  readonly code: string;
  readonly status: RoomStatus;
  readonly players: readonly PublicPlayer[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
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
import type { CuffLocation, ReleaseDrawOutcome } from './rules/cuffs.js';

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
  /** hostのみ。lobby中の2〜5人roomでゲームを開始する。 */
  'game:start': (payload?: { options?: RuleOptions }) => void;
  /** 座席iの持ち主が、自分のラッキーカードを座席(i+1)%nの手札に挿入する位置を選ぶ。 */
  'game:luckyPlacement:submit': (payload: { position: number }) => void;
  /** 自分の手札の次の1枚をめくる。手番の順序はない。 */
  'game:flip': () => void;
  /** このラウンドはこれ以上めくらないと宣言する。 */
  'game:stop': () => void;
  /** 看守イベントの対象者のみ。指定された隣人があと何枚捨てられるかを(嘘でもよい)回答する。 */
  'game:guardEvent:respond': (payload: { count: number }) => void;
  'chat:send': (payload: { text: string }) => void;
  /** 結果発表中のみ。接続中の全員が押すと、同じメンバー・同じルールで次のゲームが始まる。 */
  'game:nextGame:ready': () => void;
  /** 手錠ルールのみ。自分の番の手錠解除カードをめくる。 */
  'game:release:flip': () => void;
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

/** 手錠解除カードが1枚めくられた公開イベント(ラウンド終了時・チャンス効果の両方)。 */
export interface ReleaseDrawnPayload {
  readonly playerId: string;
  readonly source: 'roundEnd' | 'chance';
  /** めくった部位。山札・捨て札ともに空ならnull。 */
  readonly drawn: CuffLocation | null;
  readonly outcome: ReleaseDrawOutcome;
  /** ダブり札2枚の交換で外した部位(交換が起きなければnull)。 */
  readonly exchangedFor: CuffLocation | null;
  readonly released: readonly CuffLocation[];
  /** 本人がめくらず、時間切れでサーバーが代わりにめくった。 */
  readonly auto: boolean;
}

export interface ServerToClientEvents {
  /** ルーム全員へ。手錠解除カードが1枚めくられた公開イベント。 */
  'game:release:drawn': (payload: ReleaseDrawnPayload) => void;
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
  /** ルーム全員へ。ラウンド終了時の①②精算・座精算の一時的な表示用サマリ(GameStateには保存されない)。 */
  'game:round:resolved': (payload: RoundResolvedSummary) => void;
  /** ルーム全員へ。4ラウンド終了時。同率優勝あり。 */
  'game:ended': (payload: { winnerIds: readonly string[] }) => void;
  /** ルーム全員へ。看守マーク付きカードがめくられ、ラウンドが一時停止したことの公開イベント。 */
  'game:guardEvent:triggered': (payload: GuardEventTriggeredPayload) => void;
  /** ルーム全員へ。対象者が回答し、ラウンドが再開したことの公開イベント。 */
  'game:guardEvent:resolved': (payload: GuardEventResolvedPayload) => void;
  'chat:message': (payload: ChatMessage) => void;
}
