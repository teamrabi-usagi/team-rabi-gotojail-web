/**
 * ver9(数字かぶりと罠)のゲーム画面。サーバーから届く本人視点のビュー(`v9:view`)だけで描く。
 * - round_active: 各席(選び終わったか・この回戦の減刑・伏せた罠の枚数)、場(表の札は数字と★、罠は「誰の罠か・枚数」だけの伏せ札)、
 *   直前の手番の結果、自分の手札2枚(押すと「表で出す」「罠にする(残り○枚)」)。締め切りまでの残り秒。
 *   罠に掛かった瞬間は「誰の罠に誰が掛かったか・何年か」を大きく出す(数秒で消える。クリックでも消える)。
 * - 回戦ごとの点と合計の表は常に出す。
 * - round_end: 回戦の結果のオーバーレイと「読んだ」。game_end: 順位と「次のゲームへ」。
 */

import type { V9Card, V9FaceOutcome } from '../../shared/v9/engine.js';
import { V9_TOTAL_ROUNDS } from '../../shared/v9/engine.js';
import type { V9View } from '../../shared/v9/view.js';
import { buildReadyPanel } from './readyPanel.js';

export interface V9Callbacks {
  readonly onPlay: (index: number, mode: 'face' | 'trap') => void;
  readonly onRead: () => void;
  readonly onNextGameReady: () => void;
}

export interface V9Context {
  readonly names: ReadonlyMap<string, string>;
  readonly disconnectedIds: ReadonlySet<string>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== '') e.textContent = text;
  return e;
}

function who(view: V9View, ctx: V9Context, playerId: string): string {
  return playerId === view.viewerPlayerId ? 'あなた' : (ctx.names.get(playerId) ?? '(不明なプレイヤー)');
}

const OUTCOME_TEXT: Readonly<Record<V9FaceOutcome, string>> = {
  score: '',
  ownTrap: '自分の罠',
  seen: '出ていた数字',
  clash: 'かぶり',
  trapped: '罠に掛かった',
};

function stars(n: number): string {
  return '★'.repeat(n);
}

function cardEl(card: V9Card | null, opts: { big?: boolean; note?: string; extraClass?: string } = {}): HTMLElement {
  const e = el('div', `v9-card${opts.big === true ? ' v9-card--big' : ''}${card === null ? ' v9-card--back' : ` v9-card--s${card.stars}`}${opts.extraClass ?? ''}`);
  if (card === null) {
    e.appendChild(el('div', 'v9-card-num', '?'));
  } else {
    e.appendChild(el('div', 'v9-card-num', String(card.number)));
    e.appendChild(el('div', 'v9-card-stars', stars(card.stars)));
  }
  if (opts.note !== undefined && opts.note !== '') e.appendChild(el('div', 'v9-card-note', opts.note));
  return e;
}

/** 手札で選びかけているカード(再描画しても選んだままにする)。 */
let selectedIndex: number | null = null;
let selectedKey = '';
let overlay: HTMLElement | null = null;
let springPopup: HTMLElement | null = null;
let springTimer: ReturnType<typeof setTimeout> | null = null;
let shownSpringSeq = -1;
/** 最後に描いた引数での再描画(手札を押したとき、いちばん新しいビューで描き直す)。 */
let rerender: (() => void) | null = null;

export function clearV9Overlay(): void {
  overlay?.remove();
  overlay = null;
  closeSpringPopup();
}

function closeSpringPopup(): void {
  springPopup?.remove();
  springPopup = null;
  if (springTimer !== null) clearTimeout(springTimer);
  springTimer = null;
}

function syncSpringPopup(view: V9View, ctx: V9Context): void {
  const turn = view.lastTurn;
  if (turn === null || turn.seq === shownSpringSeq) return;
  shownSpringSeq = turn.seq;
  if (turn.springs.length === 0) return;
  closeSpringPopup();
  springPopup = el('div', 'v9-spring-popup');
  springPopup.appendChild(el('div', 'v9-spring-title', '🪤 罠に掛かった!'));
  for (const s of turn.springs) {
    springPopup.appendChild(el('div', 'v9-spring-line', `${who(view, ctx, s.ownerId)}の罠「${s.number}」に ${who(view, ctx, s.victimId)}が掛かった → ${who(view, ctx, s.ownerId)} +${s.years}年`));
  }
  springPopup.addEventListener('click', closeSpringPopup);
  document.body.appendChild(springPopup);
  springTimer = setTimeout(closeSpringPopup, 4000);
}

function scoreTable(view: V9View, ctx: V9Context): HTMLElement {
  const table = el('table', 'v9-score-table');
  const head = el('tr');
  head.appendChild(el('th', '', ''));
  for (let r = 1; r <= V9_TOTAL_ROUNDS; r++) head.appendChild(el('th', '', `${r}回戦`));
  head.appendChild(el('th', '', '合計'));
  table.appendChild(head);
  for (const p of view.players) {
    const row = el('tr', p.playerId === view.viewerPlayerId ? 'v9-row--you' : '');
    row.appendChild(el('td', '', who(view, ctx, p.playerId)));
    for (let r = 1; r <= V9_TOTAL_ROUNDS; r++) {
      const done = p.roundScores[r - 1];
      const live = view.phase === 'round_active' && r === view.roundNo ? `(${p.roundYears})` : '';
      row.appendChild(el('td', '', done !== undefined ? `${done}年` : live));
    }
    const total = view.phase === 'round_active' ? p.total + p.roundYears : p.total;
    row.appendChild(el('td', 'v9-total', `${total}年`));
    table.appendChild(row);
  }
  return table;
}

function ranking(view: V9View, ctx: V9Context): HTMLElement {
  const list = el('ol', 'v9-ranking');
  const sorted = [...view.players].sort((a, b) => b.total - a.total);
  for (const p of sorted) {
    const rank = 1 + sorted.filter((q) => q.total > p.total).length;
    const win = view.winnerIds?.includes(p.playerId) === true;
    list.appendChild(el('li', win ? 'v9-winner' : '', `${rank}位 ${who(view, ctx, p.playerId)} ${p.total}年${win ? ' 🏆' : ''}`));
  }
  return list;
}

function syncOverlay(view: V9View, ctx: V9Context, callbacks: V9Callbacks): void {
  if (view.phase === 'round_active') {
    overlay?.remove();
    overlay = null;
    return;
  }
  if (overlay === null || !overlay.isConnected) {
    overlay = el('div', 'judge-overlay');
    overlay.appendChild(el('div', 'judge-backdrop'));
    overlay.appendChild(el('div', 'judge-modal'));
    document.body.appendChild(overlay);
  }
  const modal = overlay.querySelector('.judge-modal') as HTMLElement;
  modal.innerHTML = '';
  const summary = view.lastRoundSummary;
  if (view.phase === 'round_end' && summary !== null) {
    modal.appendChild(el('h2', '', `第${summary.roundNo}回戦の結果(${summary.turns}手番)`));
    const list = el('ul', 'v9-round-rows');
    for (const row of summary.players) {
      const traps = row.unsprungTraps.length > 0 ? `(掛からなかった罠: ${row.unsprungTraps.join('・')})` : '';
      list.appendChild(el('li', '', `${who(view, ctx, row.playerId)}: +${row.years}年 → 合計${row.total}年${traps}`));
    }
    modal.appendChild(list);
    modal.appendChild(scoreTable(view, ctx));
    modal.appendChild(
      buildReadyPanel({
        playerIds: view.playerOrder,
        readyIds: view.roundResultReadyIds,
        disconnectedIds: ctx.disconnectedIds,
        selfPlayerId: view.viewerPlayerId,
        names: ctx.names,
        buttonLabel: '読んだ',
        whenAllReady: summary.roundNo >= V9_TOTAL_ROUNDS ? '全員がそろうと結果発表へ進みます' : '全員がそろうと次の回戦(全部混ぜ直し)へ進みます',
        onReady: callbacks.onRead,
      }),
    );
  } else if (view.phase === 'game_end') {
    modal.appendChild(el('h2', '', '🏁 結果発表(3回戦の合計減刑)'));
    modal.appendChild(ranking(view, ctx));
    modal.appendChild(scoreTable(view, ctx));
    modal.appendChild(
      buildReadyPanel({
        playerIds: view.playerOrder,
        readyIds: view.nextGameReadyIds,
        disconnectedIds: ctx.disconnectedIds,
        selfPlayerId: view.viewerPlayerId,
        names: ctx.names,
        buttonLabel: '次のゲームへ',
        whenAllReady: '全員がそろうと同じメンバーで次のゲームが始まります',
        onReady: callbacks.onNextGameReady,
      }),
    );
  }
}

export function renderV9GameView(container: HTMLElement, view: V9View, ctx: V9Context, callbacks: V9Callbacks): void {
  rerender = () => renderV9GameView(container, view, ctx, callbacks);
  container.innerHTML = '';
  const root = el('div', 'v9-game');

  const secondsLeft = view.turnEndsAt === null ? null : Math.max(0, Math.ceil((view.turnEndsAt - Date.now()) / 1000));
  const header = el('div', 'panel v9-header');
  header.appendChild(el('div', 'v9-title', `ver9 第${view.roundNo}/${V9_TOTAL_ROUNDS}回戦 ・ 手番${view.turnNo} ・ 山札${view.deckCount}枚`));
  if (view.phase === 'round_active' && secondsLeft !== null) {
    header.appendChild(el('div', `v9-timer${secondsLeft <= 10 ? ' v9-timer--low' : ''}`, `⏳ 残り${secondsLeft}秒(選ばないと★が高い方を表で出します)`));
  }
  root.appendChild(header);

  // 席: 選び終わったか・この回戦の減刑・伏せた罠。
  const seats = el('div', 'v9-seats');
  for (const p of view.players) {
    const seat = el('div', `panel v9-seat${p.playerId === view.viewerPlayerId ? ' v9-seat--you' : ''}`);
    const away = ctx.disconnectedIds.has(p.playerId) ? '(切断中)' : '';
    seat.appendChild(el('div', 'v9-seat-name', `${who(view, ctx, p.playerId)}${away}`));
    if (view.phase === 'round_active') {
      seat.appendChild(el('div', p.chosen ? 'v9-chosen' : 'v9-thinking', p.chosen ? '✅ 選び終わった' : '🤔 考え中…'));
    }
    seat.appendChild(el('div', 'v9-seat-line', `この回戦 ${p.roundYears}年 / 合計 ${p.total + (view.phase === 'round_active' ? p.roundYears : 0)}年`));
    seat.appendChild(el('div', 'v9-seat-line', `罠 ${p.trapsUsed}/${view.trapLimit}枚使用・伏せ${p.hiddenTraps}枚`));
    seats.appendChild(seat);
  }
  root.appendChild(seats);

  // 場: 表の札と伏せた罠。
  const field = el('div', 'panel v9-field');
  field.appendChild(el('div', 'v9-section-title', '場'));
  const faceRow = el('div', 'v9-card-row');
  const sortedTable = [...view.table].sort((a, b) => a.card.number - b.card.number);
  for (const t of sortedTable) {
    const note = t.outcome === 'sprungTrap' ? `🪤${who(view, ctx, t.playerId)}` : t.outcome === 'score' ? '' : OUTCOME_TEXT[t.outcome];
    faceRow.appendChild(cardEl(t.card, { note, extraClass: t.outcome === 'sprungTrap' ? ' v9-card--sprung' : t.years === 0 ? ' v9-card--zero' : '' }));
  }
  if (view.table.length === 0) faceRow.appendChild(el('div', 'lobby-note', 'まだ表の札はありません'));
  field.appendChild(faceRow);
  const trapRow = el('div', 'v9-card-row');
  for (const p of view.players) {
    if (p.hiddenTraps === 0) continue;
    const group = el('div', 'v9-trap-group');
    if (p.playerId === view.viewerPlayerId) {
      for (const n of view.myTraps) group.appendChild(cardEl(null, { note: `あなたの罠 ${n}`, extraClass: ' v9-card--mytrap' }));
    } else {
      for (let k = 0; k < p.hiddenTraps; k++) group.appendChild(cardEl(null));
      group.appendChild(el('div', 'v9-trap-owner', `${who(view, ctx, p.playerId)}の罠 ×${p.hiddenTraps}`));
    }
    trapRow.appendChild(group);
  }
  field.appendChild(trapRow);
  root.appendChild(field);

  // 直前の手番の結果。
  if (view.lastTurn !== null && view.lastTurn.roundNo === view.roundNo) {
    const last = el('div', 'panel v9-last');
    last.appendChild(el('div', 'v9-section-title', `手番${view.lastTurn.turnNo}の結果`));
    for (const play of view.lastTurn.plays) {
      const auto = play.auto ? '(時間切れ)' : '';
      const text =
        play.mode === 'trap'
          ? `${who(view, ctx, play.playerId)}: 罠を伏せた${play.card !== null ? `(${play.card.number})` : ''}${auto}`
          : `${who(view, ctx, play.playerId)}: ${play.card?.number ?? '?'} を表 → ${play.outcome === 'score' || play.outcome === 'ownTrap' ? `+${play.years}年` : `0年(${OUTCOME_TEXT[play.outcome!]})`}${auto}`;
      last.appendChild(el('div', 'v9-last-line', text));
    }
    for (const s of view.lastTurn.springs) {
      last.appendChild(el('div', 'v9-last-line v9-last-spring', `🪤 ${who(view, ctx, s.ownerId)}の罠に ${who(view, ctx, s.victimId)}が掛かった: +${s.years}年`));
    }
    root.appendChild(last);
  }

  // 自分の手札。
  if (view.phase === 'round_active') {
    const handKey = `${view.roundNo}:${view.turnNo}:${view.myHand.map((c) => c.id).join(',')}`;
    if (handKey !== selectedKey) {
      selectedKey = handKey;
      selectedIndex = null;
    }
    const handPanel = el('div', 'panel v9-hand');
    handPanel.appendChild(
      el('div', 'v9-section-title', view.myChoice === null ? 'あなたの手札(押して出し方を選ぶ)' : '選びました。全員がそろうまで選び直せます'),
    );
    const row = el('div', 'v9-card-row');
    view.myHand.forEach((card, i) => {
      const chosen = view.myChoice?.index === i;
      const label = chosen ? (view.myChoice?.mode === 'trap' ? '罠にする' : '表で出す') : '';
      const c = cardEl(card, { big: true, note: label, extraClass: `${chosen ? ' v9-card--chosen' : ''}${selectedIndex === i ? ' v9-card--selected' : ''}` });
      c.addEventListener('click', () => {
        selectedIndex = selectedIndex === i ? null : i;
        rerender?.();
      });
      row.appendChild(c);
    });
    handPanel.appendChild(row);
    if (selectedIndex !== null && view.myHand[selectedIndex] !== undefined) {
      const index = selectedIndex;
      const actions = el('div', 'v9-actions');
      const face = el('button', '', '表で出す');
      face.addEventListener('click', () => {
        selectedIndex = null;
        callbacks.onPlay(index, 'face');
      });
      const left = view.trapLimit - (view.players.find((p) => p.playerId === view.viewerPlayerId)?.trapsUsed ?? 0);
      const trap = el('button', 'secondary', `罠にする(残り${Math.max(0, left)}枚)`);
      trap.disabled = !view.canTrap;
      trap.addEventListener('click', () => {
        selectedIndex = null;
        callbacks.onPlay(index, 'trap');
      });
      actions.appendChild(face);
      actions.appendChild(trap);
      handPanel.appendChild(actions);
    }
    root.appendChild(handPanel);
  }

  const scores = el('div', 'panel');
  scores.appendChild(el('div', 'v9-section-title', '減刑の表'));
  scores.appendChild(scoreTable(view, ctx));
  root.appendChild(scores);

  container.appendChild(root);
  syncSpringPopup(view, ctx);
  syncOverlay(view, ctx, callbacks);
}
