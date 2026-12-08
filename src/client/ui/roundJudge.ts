/**
 * ラウンド終了時の「ジャッジ」演出。round_end(結果の確認待ち)の間だけ、フルスクリーンの
 * オーバーレイで精算結果を表示し続ける。接続中の全員が「読んだ」を押すとサーバーが次へ進め、
 * phaseが変わったところで消える。`document.body`へ直接追加し、通常の再描画サイクル
 * (`renderGameView`のinnerHTML総入れ替え)とは切り離す。演出はラウンドごとに1回だけ再生し、
 * 「読んだ」の状況が変わったときは確認欄だけを差し替える。
 *
 * 各プレイヤーの、このラウンドでまだめくっていなかった残りのカードを
 * ここで初めて全員に一斉公開する(`finalHand`/`flippedCountAtEnd`、
 * 本人の自分の手札も含む — ラウンドが終わった後の見せ場なので例外的に解禁する)。
 */

import type { PublicGameState } from '../../shared/game/publicState.js';
import type { RoundResolvedSummary } from '../../shared/game/state.js';
import { cardArtSvg } from './cardArt.js';
import { buildReadyPanel } from './readyPanel.js';

const REVEAL_START_DELAY = 0.7;
const CARD_STAGGER = 0.08;
const ANNOUNCEMENT_DELAY = REVEAL_START_DELAY + 8 * CARD_STAGGER + 0.3;

export interface RoundJudgeContext {
  readonly selfPlayerId: string;
  readonly names: ReadonlyMap<string, string>;
  readonly disconnectedIds: ReadonlySet<string>;
  readonly onRead: () => void;
}

/** 表示中のオーバーレイと、そのラウンド番号。 */
let current: { readonly overlay: HTMLElement; readonly roundNo: number } | null = null;

function nameFor(names: ReadonlyMap<string, string>, playerId: string): string {
  return names.get(playerId) ?? '(不明なプレイヤー)';
}

/** round_end中ならジャッジを出す(出ていれば確認欄だけ更新)、それ以外なら消す。render()のたびに呼ぶ。 */
export function syncRoundJudge(gameState: PublicGameState, context: RoundJudgeContext): void {
  const summary = gameState.phase === 'round_end' ? gameState.lastRoundSummary : null;
  if (summary === null) {
    current?.overlay.remove();
    current = null;
    return;
  }

  if (current !== null && current.roundNo === summary.roundNo && current.overlay.isConnected) {
    const existing = current.overlay.querySelector('.ready-panel');
    const fresh = buildJudgeReadyPanel(gameState, context);
    // 差し替えのたびにフェードインし直さないよう、表示済みの状態で置く。
    fresh.style.animation = 'none';
    fresh.style.opacity = '1';
    existing?.replaceWith(fresh);
    return;
  }

  current?.overlay.remove();
  const overlay = buildOverlay(summary, gameState, context);
  document.body.appendChild(overlay);
  current = { overlay, roundNo: summary.roundNo };
}

function buildJudgeReadyPanel(gameState: PublicGameState, context: RoundJudgeContext): HTMLElement {
  const isFinal = gameState.roundNo >= gameState.totalRounds;
  const panel = buildReadyPanel({
    playerIds: gameState.players.map((p) => p.playerId),
    readyIds: gameState.roundResultReadyIds,
    disconnectedIds: context.disconnectedIds,
    selfPlayerId: context.selfPlayerId,
    names: context.names,
    buttonLabel: isFinal ? '読んだ(結果発表へ)' : '読んだ(次のラウンドへ)',
    whenAllReady: isFinal ? '結果発表に進みます' : `ラウンド${gameState.roundNo + 1}のチャンス差し込みに進みます(砂時計は止まっています)`,
    onReady: context.onRead,
  });
  panel.classList.add('judge-ready');
  panel.style.animationDelay = `${ANNOUNCEMENT_DELAY + 0.2}s`;
  return panel;
}

function buildOverlay(summary: RoundResolvedSummary, gameState: PublicGameState, context: RoundJudgeContext): HTMLElement {
  const { selfPlayerId, names } = context;
  const players = gameState.players;
  const n = players.length;

  const overlay = document.createElement('div');
  overlay.className = 'judge-overlay';

  const backdrop = document.createElement('div');
  backdrop.className = 'judge-backdrop';
  overlay.appendChild(backdrop);

  const modal = document.createElement('div');
  modal.className = 'judge-modal';

  const title = document.createElement('div');
  title.className = 'judge-title';
  title.textContent = summary.roundNo >= gameState.totalRounds ? '最終ジャッジ!' : `ラウンド${summary.roundNo} ジャッジ!`;
  modal.appendChild(title);

  const handsEl = document.createElement('div');
  handsEl.className = 'judge-hands';

  for (const p of summary.players) {
    const playerMeta = players.find((pp) => pp.playerId === p.playerId);
    const prisonerNumber = (playerMeta?.seat ?? 0) + 1;
    const isSelf = p.playerId === selfPlayerId;

    const row = document.createElement('div');
    row.className = 'judge-player-hand';

    const nameEl = document.createElement('div');
    nameEl.className = 'judge-player-name';
    const label = isSelf ? 'あなた' : nameFor(names, p.playerId);
    const survivedBomb = p.bombChanceReturned > 0 ? ' 💣生還−1' : '';
    const place = p.rank === null ? '💥爆発' : `${p.rank}位(残りセーフ${p.remainingSafe}枚)${survivedBomb}`;
    nameEl.textContent = `囚人${prisonerNumber}番 ${label}: ${place} → 刑期+${p.received}枚`;
    row.appendChild(nameEl);

    const cardsEl = document.createElement('div');
    cardsEl.className = 'judge-cards';

    const boundaryLabel = p.busted ? '💥<br>脱落' : 'ここで<br>やめた';
    const showBoundary = p.flippedCountAtEnd < p.finalHand.length;

    p.finalHand.forEach((card, idx) => {
      if (showBoundary && idx === p.flippedCountAtEnd) {
        const boundary = document.createElement('div');
        boundary.className = 'judge-flip-boundary';
        boundary.innerHTML = boundaryLabel;
        cardsEl.appendChild(boundary);
      }

      const cardEl = document.createElement('div');
      const alreadyFlipped = idx < p.flippedCountAtEnd;
      cardEl.className =
        `hand-card hand-card--${card.kind} hand-card--mini${alreadyFlipped ? ' judge-card-already-flipped' : ' judge-card-reveal'}`;
      cardEl.innerHTML = cardArtSvg(card.kind, card.number, card.chanceRole ?? null);
      if (!alreadyFlipped) {
        const delay = REVEAL_START_DELAY + (idx - p.flippedCountAtEnd) * CARD_STAGGER;
        cardEl.style.animationDelay = `${delay}s`;
      }
      cardsEl.appendChild(cardEl);
    });
    row.appendChild(cardsEl);

    handsEl.appendChild(row);
  }
  modal.appendChild(handsEl);

  const announcement = document.createElement('div');
  announcement.className = 'judge-announcement';
  const ordered = [...summary.players].sort((x, y) => (x.rank ?? Infinity) - (y.rank ?? Infinity));
  const lines = ordered.map((p) => {
    const prisonerNumber = (players.find((pp) => pp.playerId === p.playerId)?.seat ?? 0) + 1;
    const who = p.playerId === selfPlayerId ? 'あなた' : nameFor(names, p.playerId);
    const place = p.rank === null ? '爆発' : `${p.rank}位`;
    // ラウンド開始時の枚数から、受け取り・返却を順に並べて「なぜこの枚数か」を読めるようにする。
    const before = p.sentence - p.received + p.chanceReturned + p.bombChanceReturned;
    const steps = [
      `+${p.received}`,
      ...(p.chanceReturned > 0 ? [`−${p.chanceReturned}(チャンス)`] : []),
      ...(p.bombChanceReturned > 0 ? [`−${p.bombChanceReturned}(ボムの中のチャンスを抱えて生還)`] : []),
    ];
    const line = document.createElement('div');
    line.textContent = `囚人${prisonerNumber}番 ${who} ${place}:刑期 ${before} ${steps.join(' ')} → ${p.sentence}枚`;
    return line;
  });
  if (summary.multiplier > 1) {
    const heading = document.createElement('div');
    heading.textContent = `🔥 最終ラウンド ×${summary.multiplier}!`;
    announcement.appendChild(heading);
  }
  lines.forEach((line) => announcement.appendChild(line));

  const rule = document.createElement('div');
  rule.className = 'judge-rule';
  const m = summary.multiplier > 1 ? `×${summary.multiplier}` : '';
  rule.textContent =
    `生き残った人は残りセーフが少ない順に順位(同じ枚数なら同じ順位)。r位は(r−1)${m}枚、爆発は${n - 1}${m}枚。` +
    (summary.timedOut ? ' ⌛時間切れで終了' : '');
  announcement.appendChild(rule);

  announcement.style.animationDelay = `${ANNOUNCEMENT_DELAY}s`;
  modal.appendChild(announcement);

  modal.appendChild(buildJudgeReadyPanel(gameState, context));

  overlay.appendChild(modal);
  return overlay;
}
