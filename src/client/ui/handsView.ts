/**
 * 手札ビュー(`game:handsView`)の描画。
 *
 * 円卓レイアウト: 自分を常に上(12時の位置)に固定し、他プレイヤーを座席順に
 * 円周上へ配置する。カードはプレースホルダー画像(cardArt.ts)で表示し、
 * 新たにめくられたカードにだけ「捨てた」アニメーションを1回だけ適用する
 * (直前との`flippedCount`差分で判定。タイマー等の無関係な再描画では再生しない)。
 */

import type { HandsView, PlayerHandView } from '../../shared/game/handsView.js';
import type { ChanceRole } from '../../shared/types.js';
import { cardArtSvg, CHANCE_ROLE_LABELS } from './cardArt.js';
import { showBluffToast } from './bluffToast.js';

/** playerId -> 直前に描画したflippedCount。新規めくりの検出にだけ使う。 */
const lastFlippedCounts = new Map<string, number>();

/** めくったチャンスカードの扱いごとの吹き出し(ボム扱いは爆発の演出に任せる)。 */
const CHANCE_FLIP_MESSAGES: Readonly<Record<ChanceRole, string | null>> = {
  chance: 'チャンス!次のカードがセーフなら刑期を1枚返せる!',
  safe: 'チャンスカード…でもボムの直前だったので、ただのセーフ',
  bomb: null,
};

const CHANCE_PENDING_MESSAGE = '次のカードがセーフなら刑期を1枚返せる…!';

function nameFor(names: ReadonlyMap<string, string>, playerId: string): string {
  return names.get(playerId) ?? '(不明なプレイヤー)';
}

/** プレイヤーを表す簡易ミープル風アイコン(色はCSSの`color`で制御)。 */
const MEEPLE_SVG =
  '<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">' +
  '<path d="M20 5c-4 0-6.5 3-6.5 6.5 0 2 .9 3.8 2 5-5 1.8-7.8 5.8-8.7 11-.6 3.3 1.7 6.5 5 6.5h16.4c3.3 0 5.6-3.2 5-6.5-.9-5.2-3.7-9.2-8.7-11 1.1-1.2 2-3 2-5C26.5 8 24 5 20 5z" fill="currentColor"/>' +
  '</svg>';

function renderCard(view: PlayerHandView['cards'][number], isMini: boolean, justRevealed: boolean): HTMLElement {
  const el = document.createElement('div');
  const sizeClass = isMini ? 'hand-card--mini' : '';
  if (view.revealed) {
    const roleClass = view.chanceRole !== null ? ` hand-card--chance-${view.chanceRole}` : '';
    el.className = `hand-card hand-card--${view.kind}${roleClass} ${sizeClass}${view.flipped ? ' hand-card--flipped' : ''}${justRevealed ? ' hand-card--discard-anim' : ''}`.trim();
    el.innerHTML = cardArtSvg(view.kind, view.number, view.chanceRole);
    if (view.chanceRole !== null) {
      el.title = CHANCE_ROLE_LABELS[view.chanceRole];
    }
  } else {
    el.className = `hand-card hand-card--hidden ${sizeClass}`.trim();
    el.innerHTML = cardArtSvg('hidden');
  }
  return el;
}

interface RenderedSeat {
  readonly el: HTMLElement;
  /** 新たにチャンスカードが公開された場合のみ、その扱い。seatElがDOMに追加された後にトーストを出すため、呼び出し元へ伝搬する。 */
  readonly justRevealedChance: ChanceRole | null;
}

function renderSeat(hand: PlayerHandView, isSelf: boolean, names: ReadonlyMap<string, string>): RenderedSeat {
  const seatEl = document.createElement('div');
  seatEl.className = `table-seat${isSelf ? ' you' : ''}`;
  seatEl.dataset.playerId = hand.playerId;

  const label = document.createElement('div');
  label.className = 'table-seat-label';
  const statusSuffix = hand.busted ? '(脱落)' : hand.stopped ? '(停止)' : '';
  label.textContent = `${isSelf ? 'あなた' : nameFor(names, hand.playerId)}${statusSuffix}`;
  seatEl.appendChild(label);

  const meepleWrap = document.createElement('div');
  meepleWrap.className = 'table-seat-meeple-wrap';
  meepleWrap.dataset.meepleFor = hand.playerId;

  const meeple = document.createElement('div');
  meeple.className = 'table-seat-meeple';
  meeple.innerHTML = MEEPLE_SVG;
  meepleWrap.appendChild(meeple);

  if (hand.luckyBonusPending) {
    const chanceNote = document.createElement('div');
    chanceNote.className = 'meeple-bubble meeple-bubble--pending';
    chanceNote.textContent = CHANCE_PENDING_MESSAGE;
    meepleWrap.appendChild(chanceNote);
  }

  seatEl.appendChild(meepleWrap);

  const cardsEl = document.createElement('div');
  cardsEl.className = 'table-seat-cards';

  let justRevealedChance: ChanceRole | null = null;

  if (!hand.handReady) {
    const placeholder = document.createElement('div');
    placeholder.className = 'hand-card hand-card--pending hand-card--mini';
    placeholder.textContent = `準備中(${hand.cardCount})`;
    cardsEl.appendChild(placeholder);
  } else {
    const prevFlipped = lastFlippedCounts.get(hand.playerId) ?? 0;
    const newlyRevealedFrom = hand.flippedCount > prevFlipped ? prevFlipped : null;
    lastFlippedCounts.set(hand.playerId, hand.flippedCount);

    hand.cards.forEach((card, idx) => {
      const justRevealed = newlyRevealedFrom !== null && idx >= newlyRevealedFrom && idx < hand.flippedCount;
      if (justRevealed && card.revealed && card.chanceRole !== null) {
        justRevealedChance = card.chanceRole;
      }
      cardsEl.appendChild(renderCard(card, true, justRevealed));
    });
  }

  seatEl.appendChild(cardsEl);
  return { el: seatEl, justRevealedChance };
}

export function renderHandsView(
  container: HTMLElement,
  view: HandsView,
  selfPlayerId: string,
  names: ReadonlyMap<string, string>,
): void {
  container.innerHTML = '';
  container.className = 'table-circle';

  const selfIndex = view.hands.findIndex((h) => h.playerId === selfPlayerId);
  const n = view.hands.length;

  view.hands.forEach((hand, i) => {
    const isSelf = hand.playerId === selfPlayerId;
    const { el: seatEl, justRevealedChance } = renderSeat(hand, isSelf, names);

    const offset = selfIndex === -1 ? i : i - selfIndex;
    const angle = -Math.PI / 2 + (2 * Math.PI * offset) / n;
    const cx = 50 + 40 * Math.cos(angle);
    const cy = 50 + 40 * Math.sin(angle);
    seatEl.style.left = `${cx}%`;
    seatEl.style.top = `${cy}%`;

    container.appendChild(seatEl);

    // トーストはseatElがDOMに追加された後でないと座席位置を取得できない。
    const chanceMessage = justRevealedChance !== null ? CHANCE_FLIP_MESSAGES[justRevealedChance] : null;
    if (chanceMessage !== null) {
      showBluffToast(hand.playerId, chanceMessage);
    }
  });
}
