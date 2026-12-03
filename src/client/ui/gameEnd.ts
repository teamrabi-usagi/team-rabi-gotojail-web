/**
 * ゲーム終了演出。ゲーム終了後、ワースト(刑期が多い順)からベストへ、
 * 1人ずつ判決を言い渡すようにCSSアニメーションで順番に明かし、最後に勝者を
 * 紙吹雪(にんじん)付きで祝う。`game_end`フェーズに入った瞬間に1度だけ構築される
 * (main.tsがgame:endedを受けてのみ再描画をトリガーするため、演出の途中で
 * 無関係な再描画によって壊れることはない)。
 */

import type { PublicGameState } from '../../shared/game/publicState.js';
import { finalStandingRanks } from '../../shared/rules/roundResolution.js';

function nameFor(names: ReadonlyMap<string, string>, playerId: string): string {
  return names.get(playerId) ?? '(不明なプレイヤー)';
}

interface StandingRow {
  readonly playerId: string;
  readonly sentence: number;
  readonly finalRoundReceived: number;
  readonly rank: number;
}

/** 刑期が少ない順、同数なら最終ラウンドで受け取った枚数が少ない順(サーバーの勝者判定と同じ)。 */
function computeStandings(players: PublicGameState['players']): StandingRow[] {
  const inputs = players.map((p) => ({
    playerId: p.playerId,
    sentence: p.sentence,
    finalRoundReceived: p.receivedByRound[p.receivedByRound.length - 1] ?? 0,
  }));
  const ranks = finalStandingRanks(inputs);
  return inputs.map((p, i) => ({ ...p, rank: ranks[i] as number })).sort((x, y) => x.rank - y.rank);
}

const STAGGER_SECONDS = 0.5;
const INTRO_SECONDS = 0.8;
const CONFETTI_COUNT = 28;
const CONFETTI_EMOJI = ['🥕', '🐰', '✨'];

function createConfettiLayer(delaySeconds: number): HTMLElement {
  const layer = document.createElement('div');
  layer.className = 'confetti-layer';
  for (let i = 0; i < CONFETTI_COUNT; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.textContent = CONFETTI_EMOJI[Math.floor(Math.random() * CONFETTI_EMOJI.length)] ?? '🥕';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.animationDelay = `${delaySeconds + Math.random() * 0.6}s`;
    piece.style.animationDuration = `${1.8 + Math.random() * 1.4}s`;
    layer.appendChild(piece);
  }
  return layer;
}

export interface GameEndCallbacks {
  readonly onNextGameReady: () => void;
}

/** 「次のゲームへ」ボタンと、押した人の一覧。接続中の全員が押すと同じメンバー・同じルールで次のゲームが始まる。 */
function buildNextGamePanel(
  gameState: PublicGameState,
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
  callbacks: GameEndCallbacks,
): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'next-game';

  const ready = gameState.nextGameReadyIds;
  const selfReady = ready.includes(selfPlayerId);

  const button = document.createElement('button');
  button.textContent = selfReady ? '他のプレイヤーを待っています…' : '次のゲームへ';
  button.disabled = selfReady;
  button.addEventListener('click', () => callbacks.onNextGameReady());
  panel.appendChild(button);

  const status = document.createElement('div');
  status.className = 'next-game-status';
  const readyNames = ready.map((id) => (id === selfPlayerId ? 'あなた' : nameFor(names, id)));
  status.textContent =
    `準備OK ${ready.length} / ${gameState.players.length}人${readyNames.length > 0 ? `(${readyNames.join(', ')})` : ''}` +
    ' ※全員が押すと、同じメンバーで次のゲームが始まります(切断中の人は待ちません)';
  panel.appendChild(status);

  return panel;
}

/** 既に結果発表を表示中なら「次のゲームへ」欄だけ差し替えてtrueを返す(演出を再生し直さない)。 */
export function updateGameEndInPlace(
  container: HTMLElement,
  gameState: PublicGameState,
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
  callbacks: GameEndCallbacks,
): boolean {
  const existing = container.querySelector('.game-end .next-game');
  if (existing === null) {
    return false;
  }
  const fresh = buildNextGamePanel(gameState, selfPlayerId, names, callbacks);
  // 差し替えのたびにフェードインし直さないよう、表示済みの状態で置く。
  fresh.style.animation = 'none';
  fresh.style.opacity = '1';
  existing.replaceWith(fresh);
  return true;
}

export function renderGameEnd(
  container: HTMLElement,
  gameState: PublicGameState,
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
  winnerIds: readonly string[],
  callbacks: GameEndCallbacks,
): void {
  const root = document.createElement('div');
  root.className = 'game-end panel';

  const intro = document.createElement('div');
  intro.className = 'game-end-intro';
  intro.textContent = '判決の時…';
  root.appendChild(intro);

  const standings = computeStandings(gameState.players);
  const worstFirst = [...standings].reverse();

  const list = document.createElement('div');
  list.className = 'standings';
  worstFirst.forEach((row, i) => {
    const isSelf = row.playerId === selfPlayerId;
    const isWinner = winnerIds.includes(row.playerId);

    const rowEl = document.createElement('div');
    rowEl.className = `standing-row${isWinner ? ' standing-row--winner' : ''}${isSelf ? ' standing-row--you' : ''}`;
    rowEl.style.animationDelay = `${INTRO_SECONDS + i * STAGGER_SECONDS}s`;

    const rankEl = document.createElement('span');
    rankEl.className = 'standing-rank';
    rankEl.textContent = isWinner ? '🏆 無罪放免' : `${row.rank}位`;
    rowEl.appendChild(rankEl);

    const nameEl = document.createElement('span');
    nameEl.className = 'standing-name';
    nameEl.textContent = isSelf ? 'あなた' : nameFor(names, row.playerId);
    rowEl.appendChild(nameEl);

    const zoneEl = document.createElement('span');
    zoneEl.className = 'standing-sentence';
    zoneEl.textContent = `刑期${row.sentence}枚(最終ラウンド+${row.finalRoundReceived})`;
    rowEl.appendChild(zoneEl);

    list.appendChild(rowEl);
  });
  root.appendChild(list);

  const finalDelay = INTRO_SECONDS + standings.length * STAGGER_SECONDS + 0.2;

  const finalMessage = document.createElement('div');
  finalMessage.className = 'game-end-final-message';
  finalMessage.style.animationDelay = `${finalDelay}s`;
  const isSelfWinner = winnerIds.includes(selfPlayerId);
  if (isSelfWinner) {
    finalMessage.textContent = '🎉 無罪放免!あなたの勝利です!';
  } else {
    const winnerNames = winnerIds.map((id) => nameFor(names, id)).join(', ');
    finalMessage.textContent = `残念、まだ娑婆には出られないようです…(勝者: ${winnerNames})`;
  }
  root.appendChild(finalMessage);

  const nextGame = buildNextGamePanel(gameState, selfPlayerId, names, callbacks);
  nextGame.style.animationDelay = `${finalDelay + 0.6}s`;
  root.appendChild(nextGame);

  root.appendChild(createConfettiLayer(finalDelay));

  container.appendChild(root);
}
