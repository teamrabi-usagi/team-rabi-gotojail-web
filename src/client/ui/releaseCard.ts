/**
 * 手錠解除カードの表示。
 * - renderReleasePanel: めくる人を待っている間のパネル。自分の番なら裏向きのカードをクリックしてめくる。
 * - showReleaseReveal: `game:release:drawn`を受けて、カードが裏から表へ返る演出を全員に一度だけ見せる。
 *   roundJudge.tsと同じく`document.body`へ直接追加し、通常の再描画とは無関係に自分で消える。
 */

import type { PublicGameState } from '../../shared/game/publicState.js';
import type { ReleaseDrawnPayload } from '../../shared/types.js';
import { CUFF_LOCATION_LABELS } from '../../shared/rules/cuffs.js';
import { cuffPartSvg, releaseCardBackSvg } from './cuffArt.js';

const REVEAL_LIFETIME_MS = 3200;

export interface ReleasePanelCallbacks {
  readonly onReleaseFlip: () => void;
}

function nameFor(names: ReadonlyMap<string, string>, playerId: string): string {
  return names.get(playerId) ?? '(不明なプレイヤー)';
}

export function renderReleasePanel(
  container: HTMLElement,
  gameState: PublicGameState,
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
  callbacks: ReleasePanelCallbacks,
): void {
  const pending = gameState.pendingReleaseDraw;
  if (pending === null) {
    return;
  }

  const panel = document.createElement('div');
  panel.className = 'panel release-panel';

  const headline = document.createElement('div');
  headline.className = 'release-panel-headline';
  headline.textContent = pending.source === 'chance' ? '🍀 チャンス成功!手錠解除カードをめくれ!' : '🔓 手錠解除カード';
  panel.appendChild(headline);

  const row = document.createElement('div');
  row.className = 'release-panel-cards';
  for (const playerId of pending.remainingPlayerIds) {
    const isSelf = playerId === selfPlayerId;
    const slot = document.createElement('div');
    slot.className = 'release-slot';

    const card = document.createElement(isSelf ? 'button' : 'div');
    card.className = `release-card release-card--back${isSelf ? ' release-card--mine' : ''}`;
    card.innerHTML = releaseCardBackSvg();
    if (isSelf) {
      card.setAttribute('aria-label', '手錠解除カードをめくる');
      card.addEventListener('click', () => {
        (card as HTMLButtonElement).disabled = true;
        callbacks.onReleaseFlip();
      });
    }
    slot.appendChild(card);

    const caption = document.createElement('div');
    caption.className = 'release-slot-caption';
    caption.textContent = isSelf ? 'クリックしてめくる!' : `${nameFor(names, playerId)}がめくるのを待っています…`;
    slot.appendChild(caption);

    row.appendChild(slot);
  }
  panel.appendChild(row);

  const note = document.createElement('div');
  note.className = 'release-panel-note';
  const seconds = Math.max(0, Math.ceil((pending.deadline - Date.now()) / 1000));
  note.textContent = `${seconds}秒以内にめくらないと、自動でめくられます`;
  panel.appendChild(note);

  container.appendChild(panel);
}

function resultText(payload: ReleaseDrawnPayload): string {
  const released = payload.released.map((l) => CUFF_LOCATION_LABELS[l]).join('・');
  const drawn = payload.drawn !== null ? CUFF_LOCATION_LABELS[payload.drawn] : '';
  switch (payload.outcome) {
    case 'unlocked':
      return `${released}の手錠が外れた!`;
    case 'deckEmpty':
      return `解除カードが尽きていたので、${released}の手錠を外した!`;
    case 'discarded':
      return `${drawn}はもう外れていた…(捨て札へ)`;
    case 'held':
      return payload.exchangedFor !== null
        ? `${drawn}はダブり…ダブり札2枚で${CUFF_LOCATION_LABELS[payload.exchangedFor]}の手錠を外した!`
        : `${drawn}はダブり…手元に置いておく(2枚で好きな所を外せる)`;
  }
}

export function showReleaseReveal(
  payload: ReleaseDrawnPayload,
  players: PublicGameState['players'],
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
): void {
  const prisonerNumber = (players.find((p) => p.playerId === payload.playerId)?.seat ?? 0) + 1;
  const who = payload.playerId === selfPlayerId ? 'あなた' : `囚人${prisonerNumber}番 ${nameFor(names, payload.playerId)}`;
  // 表面は「めくった部位」。山札が尽きて直接外した場合は外した部位。
  const face = payload.drawn ?? payload.released[0] ?? null;
  const releasedSomething = payload.released.length > 0;

  const overlay = document.createElement('div');
  overlay.className = 'release-reveal';

  const box = document.createElement('div');
  box.className = 'release-reveal-box';

  const title = document.createElement('div');
  title.className = 'release-reveal-title';
  title.textContent = `${who}${payload.auto ? '(時間切れで自動)' : ''}の手錠解除カード`;
  box.appendChild(title);

  const flipper = document.createElement('div');
  flipper.className = 'release-flipper';
  const inner = document.createElement('div');
  inner.className = 'release-flipper-inner';
  const back = document.createElement('div');
  back.className = 'release-flipper-face release-flipper-back';
  back.innerHTML = releaseCardBackSvg();
  const front = document.createElement('div');
  front.className = `release-flipper-face release-flipper-front${releasedSomething ? ' release-flipper-front--glow' : ''}`;
  // 既に外れていた部位(ダブり・捨て札)は外れた絵のまま、光らせない。
  front.innerHTML = face !== null ? cuffPartSvg(face, false) : releaseCardBackSvg();
  inner.appendChild(back);
  inner.appendChild(front);
  flipper.appendChild(inner);
  box.appendChild(flipper);

  const result = document.createElement('div');
  result.className = `release-reveal-result${releasedSomething ? ' release-reveal-result--good' : ''}`;
  result.textContent = resultText(payload);
  box.appendChild(result);

  overlay.appendChild(box);
  document.body.appendChild(overlay);

  setTimeout(() => overlay.remove(), REVEAL_LIFETIME_MS);
}
