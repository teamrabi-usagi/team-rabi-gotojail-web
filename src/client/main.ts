/**
 * 接続・イベント配線。`room:state`/`game:state`/`game:handsView`を受けて描画を更新する。
 */

import type { PublicRoomState, SelfIdentity } from '../shared/types.js';
import type { PublicGameState } from '../shared/game/publicState.js';
import type { HandsView } from '../shared/game/handsView.js';
import type { RoundResolvedSummary } from '../shared/game/state.js';
import { createSocket, loadSession, saveSession, clearSession, type AppSocket } from './socket.js';
import { renderLobbyForm, renderReconnecting, renderWaitingRoom } from './ui/lobby.js';
import { renderGameView } from './ui/gameView.js';
import { showBluffToast } from './ui/bluffToast.js';
import { syncRoundJudge } from './ui/roundJudge.js';
import { clearV7Overlay, renderV7GameView } from './ui/v7GameView.js';
import type { V7View } from '../shared/v7/view.js';
import { clearV9Overlay, renderV9GameView } from './ui/v9GameView.js';
import type { V9View } from '../shared/v9/view.js';
import { clearV10Overlay, renderV10GameView } from './ui/v10GameView.js';
import type { V10View } from '../shared/v10/view.js';
import { clearV11Overlay, renderV11GameView } from './ui/v11GameView.js';
import type { V11View } from '../shared/v11/view.js';
import { clearV12Overlay, renderV12GameView } from './ui/v12GameView.js';
import type { V12View } from '../shared/v12/view.js';

const appRoot = document.getElementById('app');
if (appRoot === null) {
  throw new Error('main.ts: #app not found');
}
const app: HTMLElement = appRoot;

let self: SelfIdentity | null = null;
let currentRoom: PublicRoomState | null = null;
let currentGameState: PublicGameState | null = null;
let currentHandsView: HandsView | null = null;
let winnerIds: readonly string[] | null = null;
/** ver7のゲーム中だけnullでない(本人視点のビュー)。 */
let currentV7View: V7View | null = null;
/** ver9のゲーム中だけnullでない(本人視点のビュー)。 */
let currentV9View: V9View | null = null;
/** ver10のゲーム中だけnullでない(本人視点のビュー)。 */
let currentV10View: V10View | null = null;
/** ver11のゲーム中だけnullでない(本人視点のビュー)。 */
let currentV11View: V11View | null = null;
/** ver12のゲーム中だけnullでない(本人視点のビュー)。 */
let currentV12View: V12View | null = null;

const roundSummaries: RoundResolvedSummary[] = [];

function namesMap(): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (currentRoom !== null) {
    for (const p of currentRoom.players) {
      map.set(p.id, p.name);
    }
  }
  return map;
}

function showLobbyForm(errorMessage: string | null): void {
  renderLobbyForm(
    app,
    {
      onCreate: (name) => socket.emit('room:create', { name }),
      onJoin: (code, name) => socket.emit('room:join', { code, name }),
    },
    errorMessage,
  );
}

function showWaitingRoom(): void {
  if (self === null || currentRoom === null) {
    return;
  }
  renderWaitingRoom(app, currentRoom, self.playerId, {
    onLeave: () => {
      socket.emit('room:leave');
      clearSession();
      self = null;
      currentRoom = null;
      showLobbyForm(null);
    },
    onStart: () => {
      socket.emit('game:start');
    },
    onAddCpu: (level) => socket.emit('room:addCpu', { level }),
    onRemoveCpu: (playerId) => socket.emit('room:removeCpu', { playerId }),
    onSetRules: (version) => socket.emit('room:setRules', { version }),
    onSetV7Mode: (mode) => socket.emit('room:setV7Mode', { mode }),
  });
}

function disconnectedIds(): ReadonlySet<string> {
  return new Set((currentRoom?.players ?? []).filter((p) => !p.connected).map((p) => p.id));
}

function showGameView(): void {
  if (self === null || currentGameState === null || currentHandsView === null) {
    return;
  }
  const names = namesMap();
  const away = disconnectedIds();
  renderGameView(
    app,
    currentGameState,
    currentHandsView,
    self.playerId,
    names,
    { roundSummaries, winnerIds, disconnectedIds: away },
    {
      onSubmit: (position) => socket.emit('game:luckyPlacement:submit', { position }),
      onFlip: () => socket.emit('game:flip'),
      onStop: () => socket.emit('game:stop'),
      onGuardEventRespond: (count) => socket.emit('game:guardEvent:respond', { count }),
      onSend: (text) => socket.emit('chat:send', { text }),
      onNextGameReady: () => socket.emit('game:nextGame:ready'),
    },
  );
  syncRoundJudge(currentGameState, {
    selfPlayerId: self.playerId,
    names,
    disconnectedIds: away,
    onRead: () => socket.emit('game:roundResult:read'),
  });
}

function showV7View(view: V7View): void {
  renderV7GameView(
    app,
    view,
    { names: namesMap(), disconnectedIds: disconnectedIds() },
    {
      onFlip: (index) => socket.emit('v7:flip', { index }),
      onStop: () => socket.emit('v7:stop'),
      onBuyKey: () => socket.emit('v7:buyKey'),
      onPassBuy: () => socket.emit('v7:passBuy'),
      onRoll: () => socket.emit('v7:roll'),
      onRead: () => socket.emit('game:roundResult:read'),
      onNextGameReady: () => socket.emit('game:nextGame:ready'),
      onSend: (text) => socket.emit('chat:send', { text }),
    },
  );
}

function render(): void {
  if (self === null) {
    return;
  }
  if (currentV12View !== null) {
    clearV7Overlay();
    clearV9Overlay();
    clearV10Overlay();
    clearV11Overlay();
    renderV12GameView(
      app,
      currentV12View,
      { names: namesMap(), disconnectedIds: disconnectedIds() },
      {
        onSecret: (deck) => socket.emit('v12:secret', { deck }),
        onDraw: (deck) => socket.emit('v12:draw', { deck }),
        onPlace: (toId) => socket.emit('v12:place', { toId }),
        onDiscard: () => socket.emit('v12:discard'),
        onStop: () => socket.emit('v12:stop'),
        onChallenge: (guess) => socket.emit('v12:challenge', { guess }),
        onGuardAdd: (deck) => socket.emit('v12:guardAdd', { deck }),
        onGuardKeep: (keep) => socket.emit('v12:guardKeep', { keep }),
        onGuardSwap: (deck) => socket.emit('v12:guardSwap', { deck }),
        onGuardEscape: (guess) => socket.emit('v12:guardEscape', { guess }),
        onRead: () => socket.emit('game:roundResult:read'),
        onNextGameReady: () => socket.emit('game:nextGame:ready'),
        onSend: (text) => socket.emit('chat:send', { text }),
      },
    );
    return;
  }
  clearV12Overlay();
  if (currentV11View !== null) {
    clearV7Overlay();
    clearV9Overlay();
    clearV10Overlay();
    renderV11GameView(
      app,
      currentV11View,
      { names: namesMap(), disconnectedIds: disconnectedIds() },
      {
        onDraw: () => socket.emit('v11:draw'),
        onPlace: (toId) => socket.emit('v11:place', { toId }),
        onDiscard: () => socket.emit('v11:discard'),
        onStop: () => socket.emit('v11:stop'),
        onChallenge: (guess) => socket.emit('v11:challenge', { guess }),
        onRead: () => socket.emit('game:roundResult:read'),
        onNextGameReady: () => socket.emit('game:nextGame:ready'),
        onSend: (text) => socket.emit('chat:send', { text }),
      },
    );
    return;
  }
  clearV11Overlay();
  if (currentV10View !== null) {
    clearV7Overlay();
    clearV9Overlay();
    renderV10GameView(
      app,
      currentV10View,
      { names: namesMap(), disconnectedIds: disconnectedIds() },
      {
        onDraw: (targetId, index) => socket.emit('v10:draw', { targetId, index }),
        onStop: () => socket.emit('v10:stop'),
        onChallenge: (guess) => socket.emit('v10:challenge', { guess }),
        onRead: () => socket.emit('game:roundResult:read'),
        onNextGameReady: () => socket.emit('game:nextGame:ready'),
        onSend: (text) => socket.emit('chat:send', { text }),
      },
    );
    return;
  }
  clearV10Overlay();
  if (currentV9View !== null) {
    clearV7Overlay();
    renderV9GameView(
      app,
      currentV9View,
      { names: namesMap(), disconnectedIds: disconnectedIds() },
      {
        onPlay: (index, mode) => socket.emit('v9:play', { index, mode }),
        onRead: () => socket.emit('game:roundResult:read'),
        onNextGameReady: () => socket.emit('game:nextGame:ready'),
      },
    );
    return;
  }
  clearV9Overlay();
  if (currentV7View !== null) {
    showV7View(currentV7View);
    return;
  }
  clearV7Overlay();
  if (currentGameState !== null && currentHandsView !== null) {
    showGameView();
  } else {
    showWaitingRoom();
  }
}

const socket: AppSocket = createSocket();

socket.on('connect', () => {
  const session = loadSession();
  if (session !== null) {
    renderReconnecting(app);
    socket.emit('room:reconnect', { code: session.code, reconnectToken: session.reconnectToken });
    return;
  }

  showLobbyForm(null);
});

socket.on('room:joined', (payload) => {
  self = payload.self;
  currentRoom = payload.room;
  saveSession({ code: payload.room.code, reconnectToken: payload.self.reconnectToken });
  render();
});

socket.on('room:state', (room) => {
  currentRoom = room;
  if (self !== null) {
    render();
  }
});

socket.on('game:state', (gameState) => {
  // 結果発表から全員が「次のゲームへ」を押して新しいゲームが始まったら、前のゲームの記録を消す。
  if (winnerIds !== null && gameState.phase !== 'game_end') {
    winnerIds = null;
    roundSummaries.length = 0;
  }
  currentGameState = gameState;
  currentV7View = null;
  currentV9View = null;
  currentV10View = null;
  currentV11View = null;
  currentV12View = null;
  if (self !== null) {
    render();
  }
});

socket.on('v12:view', (view) => {
  currentV12View = view;
  currentV11View = null;
  currentV10View = null;
  currentV9View = null;
  currentV7View = null;
  currentGameState = null;
  currentHandsView = null;
  if (self !== null) {
    render();
  }
});

socket.on('v11:view', (view) => {
  currentV11View = view;
  currentV12View = null;
  currentV10View = null;
  currentV9View = null;
  currentV7View = null;
  currentGameState = null;
  currentHandsView = null;
  if (self !== null) {
    render();
  }
});

socket.on('v10:view', (view) => {
  currentV10View = view;
  currentV12View = null;
  currentV11View = null;
  currentV9View = null;
  currentV7View = null;
  currentGameState = null;
  currentHandsView = null;
  if (self !== null) {
    render();
  }
});

socket.on('v9:view', (view) => {
  currentV9View = view;
  currentV12View = null;
  currentV11View = null;
  currentV10View = null;
  currentV7View = null;
  currentGameState = null;
  currentHandsView = null;
  if (self !== null) {
    render();
  }
});

socket.on('v7:view', (view) => {
  currentV7View = view;
  currentV12View = null;
  currentV11View = null;
  currentV10View = null;
  currentV9View = null;
  currentGameState = null;
  currentHandsView = null;
  if (self !== null) {
    render();
  }
});

socket.on('game:handsView', (handsView) => {
  currentHandsView = handsView;
  if (self !== null) {
    render();
  }
});

// ジャッジ演出は公開stateのround_end(lastRoundSummary)から出す(再接続した人にも出るように)。ここでは記録だけ残す。
socket.on('game:round:resolved', (summary) => {
  roundSummaries.push(summary);
});

socket.on('game:ended', (payload) => {
  winnerIds = payload.winnerIds;
  render();
});

socket.on('chat:message', (message) => {
  showBluffToast(message.playerId, message.text);
});

socket.on('game:guardEvent:resolved', (payload) => {
  showBluffToast(payload.targetPlayerId, payload.message);
});

socket.on('room:error', (err) => {
  if (self === null) {
    clearSession();
    showLobbyForm(err.message);
  } else {
    // 既にルームに参加済みの状態でのエラーは、今の画面を保ったまま
    // 今後ui側でトースト表示を追加する。
    console.error('[room:error]', err);
  }
});

socket.on('game:error', (err) => {
  // 不正な配置・不正なめくり等。今の画面を保ったままログに出す(トースト表示は将来追加)。
  console.error('[game:error]', err);
});

socket.on('session:replaced', (payload) => {
  console.warn('[session:replaced]', payload.message);
});

// round_active中、残り時間の表示を1秒ごとに更新するためだけの再描画(通信は発生しない)。
setInterval(() => {
  if (self !== null && (currentGameState?.phase === 'round_active' || currentV7View?.phase === 'round_active' || currentV9View?.phase === 'round_active')) {
    render();
  }
}, 1000);
