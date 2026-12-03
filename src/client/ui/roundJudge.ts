/**
 * ラウンド終了時の「ジャッジ」演出。`game:round:resolved`を受けて1回だけ
 * フルスクリーンのオーバーレイを表示する。`document.body`へ直接追加し、
 * 通常の再描画サイクル(`renderGameView`のinnerHTML総入れ替え)とは無関係に
 * 自分でタイマー管理して消える(bluffToast.tsと同じ理由)。
 *
 * 各プレイヤーの、このラウンドでまだめくっていなかった残りのカードを
 * ここで初めて全員に一斉公開する(`finalHand`/`flippedCountAtEnd`、
 * 本人の自分の手札も含む — ラウンドが終わった後の見せ場なので例外的に解禁する)。
 */

import type { PublicGameState } from '../../shared/game/publicState.js';
import type { RoundResolvedSummary } from '../../shared/game/state.js';
import { cardArtSvg } from './cardArt.js';

const REVEAL_START_DELAY = 0.7;
const CARD_STAGGER = 0.08;
const OVERLAY_LIFETIME_MS = 4600;

function nameFor(names: ReadonlyMap<string, string>, playerId: string): string {
  return names.get(playerId) ?? '(不明なプレイヤー)';
}

export function showRoundJudge(
  summary: RoundResolvedSummary,
  players: PublicGameState['players'],
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
): void {
  const overlay = document.createElement('div');
  overlay.className = 'judge-overlay';

  const backdrop = document.createElement('div');
  backdrop.className = 'judge-backdrop';
  overlay.appendChild(backdrop);

  const modal = document.createElement('div');
  modal.className = 'judge-modal';

  const title = document.createElement('div');
  title.className = 'judge-title';
  title.textContent = 'ジャッジ!';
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
    const place = p.rank === null ? '爆発' : `${p.rank}位`;
    const notes = [
      ...(p.chanceReturned > 0 ? [`チャンスで${p.chanceReturned}枚返した`] : []),
      ...(p.bombChanceReturned > 0 ? [`ボムの中のチャンスを抱えて生還、${p.bombChanceReturned}枚返した`] : []),
    ];
    const returned = notes.length > 0 ? `(${notes.join('、')})` : '';
    return `<div>囚人番号${prisonerNumber}番 ${place}:刑期+${p.received}枚 → ${p.sentence}枚${returned}</div>`;
  });
  const heading = summary.multiplier > 1 ? `<div>🔥 最終ラウンド ×${summary.multiplier}!</div>` : '';
  announcement.innerHTML = heading + lines.join('');
  announcement.style.animationDelay = `${REVEAL_START_DELAY + 8 * CARD_STAGGER + 0.3}s`;
  modal.appendChild(announcement);

  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  setTimeout(() => overlay.remove(), OVERLAY_LIFETIME_MS);
}
