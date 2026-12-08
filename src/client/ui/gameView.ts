/**
 * ゲーム画面の描画(ラウンド・倍率・刑期トークンのヘッダー + round_setup/round_activeの内容)。
 */

import type { PublicGameState } from '../../shared/game/publicState.js';
import type { HandsView } from '../../shared/game/handsView.js';
import type { RoundResolvedSummary } from '../../shared/game/state.js';
import { renderHandsView } from './handsView.js';
import { renderLuckyPlacement, renderWaitingForOthersLuckyPlacement, type LuckyPlacementCallbacks } from './luckyPlacement.js';
import { renderChat, type ChatCallbacks, type ChatTarget } from './chat.js';
import { renderGameEnd, updateGameEndInPlace, type GameEndCallbacks } from './gameEnd.js';

export interface GameViewCallbacks extends LuckyPlacementCallbacks, ChatCallbacks, GameEndCallbacks {
  readonly onFlip: () => void;
  readonly onStop: () => void;
  readonly onGuardEventRespond: (count: number) => void;
}

export interface GameViewLog {
  readonly roundSummaries: readonly RoundResolvedSummary[];
  readonly winnerIds: readonly string[] | null;
  /** 切断中のplayerId(確認待ちでは待たない人として表示する)。 */
  readonly disconnectedIds: ReadonlySet<string>;
}

const PHASE_ORDER: readonly PublicGameState['phase'][] = ['round_setup', 'round_active', 'round_end', 'game_end'];

const PHASE_LABELS: Record<PublicGameState['phase'], string> = {
  round_setup: '①チャンス挿入',
  round_active: '②めくり',
  round_end: '③精算',
  game_end: '④結果発表',
};

/** 直前に描画したフェーズ。フェーズが実際に変わった瞬間だけ色フラッシュを出すための判定に使う。 */
let lastRenderedPhase: PublicGameState['phase'] | null = null;

function nameFor(names: ReadonlyMap<string, string>, playerId: string): string {
  return names.get(playerId) ?? '(不明なプレイヤー)';
}

export function renderGameView(
  container: HTMLElement,
  gameState: PublicGameState,
  handsView: HandsView,
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
  log: GameViewLog,
  callbacks: GameViewCallbacks,
): void {
  // 再接続直後はgame:endedを受け取っていないので、公開stateの勝者で補う。
  const winnerIds = log.winnerIds ?? (gameState.phase === 'game_end' ? gameState.winnerIds : null);

  // 結果発表中の再描画(「次のゲームへ」の準備状況の更新)で演出を最初から再生し直さないよう、既存の画面をその場で更新する。
  if (winnerIds !== null && updateGameEndInPlace(container, gameState, selfPlayerId, names, log.disconnectedIds, callbacks)) {
    return;
  }

  container.innerHTML = '';

  const title = document.createElement('h1');
  title.textContent = '🔒 GOTOJAIL!(刑務所に行け!)';
  container.appendChild(title);

  const phaseChanged = lastRenderedPhase !== null && lastRenderedPhase !== gameState.phase;
  lastRenderedPhase = gameState.phase;

  const phaseStepper = document.createElement('div');
  phaseStepper.className = 'phase-stepper';
  PHASE_ORDER.forEach((phase) => {
    const isActive = phase === gameState.phase;
    const step = document.createElement('div');
    step.className = `phase-step${isActive ? ` phase-step--active phase-badge--${phase}${phaseChanged ? ' phase-badge--flash' : ''}` : ''}`;
    step.textContent = PHASE_LABELS[phase];
    phaseStepper.appendChild(step);
  });
  container.appendChild(phaseStepper);

  if (winnerIds !== null) {
    renderGameEnd(container, gameState, selfPlayerId, names, winnerIds, log.disconnectedIds, callbacks);
    return;
  }

  const header = document.createElement('div');
  header.className = 'panel game-header';

  const roundLabel = document.createElement('div');
  roundLabel.textContent = `ラウンド ${gameState.roundNo} / ${gameState.totalRounds}`;
  header.appendChild(roundLabel);

  const multiplierLabel = document.createElement('div');
  multiplierLabel.className = gameState.roundMultiplier > 1 ? 'multiplier-label multiplier-label--final' : 'multiplier-label';
  multiplierLabel.textContent =
    gameState.roundMultiplier > 1
      ? `🔥 最終ラウンド:受け取る刑期が${gameState.roundMultiplier}倍!`
      : `r位は(r−1)枚、爆発したら${gameState.players.length - 1}枚の刑期を受け取る`;
  header.appendChild(multiplierLabel);

  if (gameState.roundEndsAt !== null) {
    const remainingSec = Math.max(0, Math.ceil((gameState.roundEndsAt - Date.now()) / 1000));
    const timerLabel = document.createElement('div');
    timerLabel.textContent = `残り時間: ${remainingSec}秒`;
    header.appendChild(timerLabel);
  } else if (gameState.phase === 'round_active' && gameState.pendingGuardEvent !== null) {
    const pausedLabel = document.createElement('div');
    pausedLabel.textContent = '⏸ 看守イベントのため一時停止中';
    header.appendChild(pausedLabel);
  } else if (gameState.phase === 'round_end') {
    const pausedLabel = document.createElement('div');
    pausedLabel.textContent = `⏸ ラウンド結果の確認中(砂時計は止まっています。次のラウンドは残り${gameState.roundTimerSeconds}秒から)`;
    header.appendChild(pausedLabel);
  }

  const tokensList = document.createElement('ul');
  tokensList.className = 'player-list';
  for (const p of gameState.players) {
    const li = document.createElement('li');
    const isSelf = p.playerId === selfPlayerId;
    const span = document.createElement('span');
    span.className = isSelf ? 'you' : '';
    const label = isSelf ? 'あなた' : nameFor(names, p.playerId);
    span.textContent = `${label}(囚人${p.seat + 1}番): 刑期 ${p.sentence}枚`;
    li.appendChild(span);
    tokensList.appendChild(li);
  }
  header.appendChild(tokensList);

  container.appendChild(header);

  if (gameState.phase !== 'round_setup') {
    const targets: ChatTarget[] = gameState.players
      .filter((p) => p.playerId !== selfPlayerId)
      .map((p) => ({ playerId: p.playerId, name: nameFor(names, p.playerId), prisonerNumber: p.seat + 1 }));

    const chatContainer = document.createElement('div');
    renderChat(chatContainer, targets, callbacks);
    container.appendChild(chatContainer);
  }

  if (gameState.phase === 'round_setup') {
    const placementContainer = document.createElement('div');
    if (gameState.pendingLuckyPlacementOwners.includes(selfPlayerId)) {
      renderLuckyPlacement(placementContainer, handsView, selfPlayerId, gameState.players.length, names, callbacks);
    } else {
      renderWaitingForOthersLuckyPlacement(placementContainer, gameState.pendingLuckyPlacementOwners);
    }
    container.appendChild(placementContainer);
  }

  if (gameState.phase === 'round_active' && gameState.pendingGuardEvent !== null) {
    const pending = gameState.pendingGuardEvent;
    const isTarget = pending.targetPlayerId === selfPlayerId;
    const directionLabel = pending.direction === 'left' ? '左隣' : '右隣';
    const targetLabel = isTarget ? 'あなた' : `囚人${pending.targetPrisonerNumber}番 ${nameFor(names, pending.targetPlayerId)}`;
    const neighborLabel = pending.neighborPlayerId === selfPlayerId ? 'あなた' : nameFor(names, pending.neighborPlayerId);

    const panel = document.createElement('div');
    panel.className = 'panel guard-event-panel';

    const headline = document.createElement('div');
    headline.className = 'guard-event-headline';
    headline.textContent = '🔔 看守イベント発生!';
    panel.appendChild(headline);

    const cardText = document.createElement('div');
    cardText.className = 'guard-event-card-text';
    cardText.textContent = `「囚人番号${pending.targetPrisonerNumber}番!お前の${directionLabel}のプレイヤーはあと何枚捨てられる?嘘をついてもいいぞ」`;
    panel.appendChild(cardText);

    if (isTarget) {
      const prompt = document.createElement('div');
      prompt.textContent = `${neighborLabel}は、あと何枚捨てられますか?`;
      panel.appendChild(prompt);

      const row = document.createElement('div');
      row.className = 'guard-event-response-row';
      for (let count = 1; count <= 8; count++) {
        const btn = document.createElement('button');
        btn.className = 'chat-chip';
        btn.textContent = String(count);
        btn.addEventListener('click', () => callbacks.onGuardEventRespond(count));
        row.appendChild(btn);
      }
      panel.appendChild(row);
    } else {
      const waiting = document.createElement('div');
      waiting.className = 'guard-event-waiting';
      waiting.textContent = `${targetLabel}の回答を待っています…`;
      panel.appendChild(waiting);
    }

    container.appendChild(panel);
  }

  if (gameState.phase === 'round_active' && gameState.pendingGuardEvent === null) {
    const ownHand = handsView.hands.find((h) => h.playerId === selfPlayerId);
    const canAct = ownHand !== undefined && !ownHand.busted && !ownHand.stopped && ownHand.flippedCount < ownHand.cardCount;

    const controls = document.createElement('div');
    controls.className = 'panel flip-controls';

    const statusLine = document.createElement('div');
    if (ownHand?.busted === true) {
      statusLine.textContent = '爆弾を引いて脱落しました。他のプレイヤーの結果を待っています…';
    } else if (ownHand?.stopped === true) {
      statusLine.textContent = 'やめました。他のプレイヤーの結果を待っています…';
    } else if (ownHand !== undefined && ownHand.flippedCount >= ownHand.cardCount) {
      statusLine.textContent = '手札を全て使い切りました!他のプレイヤーの結果を待っています…';
    } else {
      statusLine.textContent = '自分の手札の次の1枚をめくりますか、それともここでやめますか?';
    }
    controls.appendChild(statusLine);

    const buttonRow = document.createElement('div');
    buttonRow.className = 'flip-button-row';

    const flipButton = document.createElement('button');
    flipButton.textContent = '次のカードをめくる';
    flipButton.disabled = !canAct;
    flipButton.addEventListener('click', () => callbacks.onFlip());
    buttonRow.appendChild(flipButton);

    const stopButton = document.createElement('button');
    stopButton.className = 'secondary';
    stopButton.textContent = 'やめる';
    stopButton.disabled = !canAct;
    stopButton.addEventListener('click', () => callbacks.onStop());
    buttonRow.appendChild(stopButton);

    controls.appendChild(buttonRow);
    container.appendChild(controls);
  }

  const handsContainer = document.createElement('div');
  renderHandsView(handsContainer, handsView, selfPlayerId, names);
  container.appendChild(handsContainer);

  if (log.roundSummaries.length > 0) {
    const eventLog = document.createElement('div');
    eventLog.className = 'panel event-log';
    for (const r of log.roundSummaries.slice(-1)) {
      const line = document.createElement('div');
      const parts = r.players.map((p) => {
        const who = p.playerId === selfPlayerId ? 'あなた' : nameFor(names, p.playerId);
        const place = p.rank === null ? '爆発' : `${p.rank}位`;
        return `${who} ${place} +${p.received}枚${p.bombChanceReturned > 0 ? `(生還で-${p.bombChanceReturned})` : ''}`;
      });
      line.textContent = `ラウンド${r.roundNo}の結果${r.multiplier > 1 ? `(×${r.multiplier})` : ''}: ${parts.join(' / ')}`;
      eventLog.appendChild(line);
    }
    container.appendChild(eventLog);
  }
}
