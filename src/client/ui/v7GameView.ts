/**
 * ver7(インカの黄金風)のゲーム画面。サーバーから届く本人視点のビュー(`v7:view`)だけで描く。
 * - round_active: 各席に囚人番号・刑期・未払い(出目カードの代金。1枚1年、ゲーム終了時に刑期へ足す)・もらったアウトの枚数・手錠・OKの目・手札。自分の手札は裏のまま、どこからでもクリックでめくる。
 *   手番順のときは自分の手番だけめくれる/やめられる(いま誰の手番かをヘッダーと席に出す)。配り残りのアウトは裏向きの捨て札として枚数だけ出す。
 * - buy / dice / round_end: ジャッジのオーバーレイ(そのラウンドの減刑・アウト・ダイス)。buy では手錠が付いている人が手番順に
 *   出目カードを山札から1枚引く(1年)かパス(いま誰の番か・直前に引いた数字を出す)。dice で手錠が付いている人が振る。
 *   全員が振り終わると「読んだ」の確認欄が出る(ver6と同じ作法)。
 *   最後のジャッジでは、結果発表の前に未払いを刑期へ足すことも見せる。
 * - game_end: 結果発表(刑期+未払い=最終の刑期)と「次のゲームへ」。
 */

import type { V7Card } from '../../shared/v7/engine.js';
import { flippedOutsText, outsBreakdownText } from '../../shared/v7/labels.js';
import type { V7PlayerView, V7View } from '../../shared/v7/view.js';
import { v7CardArtSvg } from './v7CardArt.js';
import { buildReadyPanel } from './readyPanel.js';

export interface V7Callbacks {
  readonly onFlip: (index: number) => void;
  readonly onStop: () => void;
  readonly onBuyKey: () => void;
  readonly onPassBuy: () => void;
  readonly onRoll: () => void;
  readonly onRead: () => void;
  readonly onNextGameReady: () => void;
  readonly onSend: (text: string) => void;
}

export interface V7Context {
  readonly names: ReadonlyMap<string, string>;
  readonly disconnectedIds: ReadonlySet<string>;
}

const MEEPLE_SVG =
  '<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">' +
  '<path d="M20 5c-4 0-6.5 3-6.5 6.5 0 2 .9 3.8 2 5-5 1.8-7.8 5.8-8.7 11-.6 3.3 1.7 6.5 5 6.5h16.4c3.3 0 5.6-3.2 5-6.5-.9-5.2-3.7-9.2-8.7-11 1.1-1.2 2-3 2-5C26.5 8 24 5 20 5z" fill="currentColor"/>' +
  '</svg>';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== '') e.textContent = text;
  return e;
}

function who(view: V7View, ctx: V7Context, playerId: string): string {
  return playerId === view.viewerPlayerId ? 'あなた' : (ctx.names.get(playerId) ?? '(不明なプレイヤー)');
}

/** 本人にも見えている(めくった)札だけから「めくったアウト：…」を作る。 */
function seatFlippedOutsText(p: V7PlayerView): string {
  return flippedOutsText(
    p.cards.map((c) => (c.hidden ? null : c.card)),
    p.flipOrder,
  );
}

function isMyTurn(view: V7View): boolean {
  return view.playMode !== 'turn' || view.currentTurnId === view.viewerPlayerId;
}

function statusText(view: V7View, p: V7PlayerView): string {
  switch (p.status) {
    case 'out':
      return `💥アウト(同じ種類が2枚。減刑0) / ${seatFlippedOutsText(p)}`;
    case 'stopped':
      return `✋やめた(減刑${p.pending}年)`;
    case 'timeout':
      return `⌛時間切れ(減刑${p.pending}年)`;
    case 'playing':
      return `仮の減刑 ${p.pending}年 / ${seatFlippedOutsText(p)}${p.forcedFlip ? ' 👮看守!次の1枚を必ずめくる' : ''}`;
  }
}

function cuffText(p: V7PlayerView): string {
  return p.cuffed ? `🔒手錠 OKの目: ${p.okFaces.join('・')}` : '🔓手錠が外れた';
}

function cardEl(card: V7Card | null, opts: { mini?: boolean; flipped?: boolean; clickable?: boolean; order?: number } = {}): HTMLElement {
  const e = el('div', `hand-card v7-card${opts.mini === true ? ' hand-card--mini' : ''}${opts.flipped === true ? ' v7-card--flipped' : ''}${opts.clickable === true ? ' v7-card--clickable' : ''}`);
  e.innerHTML = v7CardArtSvg(card);
  if (opts.order !== undefined) {
    const badge = el('span', 'v7-card-order', String(opts.order));
    e.appendChild(badge);
  }
  return e;
}

/** 各席の手札。右から何番目かのラベル付き(チャットで位置を指せるように)。 */
function renderCards(view: V7View, p: V7PlayerView, callbacks: V7Callbacks): HTMLElement {
  const row = el('div', 'v7-cards');
  const isSelf = p.playerId === view.viewerPlayerId;
  const canFlip = isSelf && view.phase === 'round_active' && p.status === 'playing' && isMyTurn(view);
  const n = p.cards.length;
  p.cards.forEach((c, i) => {
    const wrap = el('div', 'v7-card-slot');
    const order = p.flipOrder.indexOf(i);
    const card = c.hidden ? null : c.card;
    const flipped = !c.hidden && c.flipped;
    const e = cardEl(card, { flipped, clickable: canFlip && c.hidden, ...(order >= 0 ? { order: order + 1 } : {}) });
    if (canFlip && c.hidden) {
      e.title = 'このカードをめくる';
      e.addEventListener('click', () => callbacks.onFlip(i));
    }
    wrap.appendChild(e);
    wrap.appendChild(el('div', 'v7-card-pos', `右${n - i}`));
    row.appendChild(wrap);
  });
  return row;
}

function renderSeat(view: V7View, ctx: V7Context, p: V7PlayerView, callbacks: V7Callbacks): HTMLElement {
  const isSelf = p.playerId === view.viewerPlayerId;
  const turn = view.phase === 'round_active' && view.currentTurnId === p.playerId;
  const seat = el('div', `panel v7-seat${isSelf ? ' v7-seat--you' : ''}${turn ? ' v7-seat--turn' : ''}`);
  if (turn) seat.style.outline = '3px solid #e5533d';
  const head = el('div', 'v7-seat-head');
  const meeple = el('span', 'v7-meeple');
  meeple.dataset.meepleFor = p.playerId;
  meeple.innerHTML = MEEPLE_SVG;
  head.appendChild(meeple);
  head.appendChild(el('span', `v7-seat-name${isSelf ? ' you' : ''}`, `${turn ? '▶ ' : ''}囚人${p.prisonerNumber}番 ${who(view, ctx, p.playerId)}${ctx.disconnectedIds.has(p.playerId) ? '(切断中)' : ''}`));
  head.appendChild(el('span', 'v7-sentence', `刑期 ${p.sentence}年`));
  seat.appendChild(head);
  seat.appendChild(el('div', 'v7-seat-line v7-unpaid', `未払い ${p.unpaid}年(出目カードの代金。1枚${view.keyCost}年、ゲーム終了時に刑期へ足す)`));
  seat.appendChild(el('div', 'v7-seat-line', `もらったアウト ${p.extraOuts}枚(累計の減刑トップでもらう。毎ラウンド配る枚数に足す)`));
  seat.appendChild(el('div', 'v7-seat-line', cuffText(p)));
  seat.appendChild(el('div', 'v7-seat-line', statusText(view, p)));
  const comp = p.composition;
  seat.appendChild(
    el('div', 'v7-seat-line v7-seat-comp', `手札: 減刑${comp.reliefYears.join('・')}年 / 看守${comp.guards}枚 / ${outsBreakdownText(comp.outs)}${isSelf ? '(種類は見えない)' : ''}`),
  );
  seat.appendChild(renderCards(view, p, callbacks));
  return seat;
}

/** 直前に引いた出目カード。「囚人2番 ○○が引いた: 5(持っていたので捨てて引き直し)→ 9 がOKの目に」。 */
function lastDrawText(view: V7View, ctx: V7Context): string | null {
  const d = view.lastFaceDraw;
  if (d === null) return null;
  const p = view.players.find((x) => x.playerId === d.playerId);
  const head = `🎴 囚人${p?.prisonerNumber ?? '?'}番 ${who(view, ctx, d.playerId)}が引いた: `;
  const steps = d.drawn.map((f, i) => {
    if (f === d.got) return `${f} → OKの目に!`;
    return i < d.drawn.length - 1 ? `${f}(もう持っていたので捨てて引き直し)` : `${f}(もう持っていた。ムダになった)`;
  });
  return head + steps.join(' → ');
}

/** 出目カードを買うフェーズ。手番順に、手錠が付いている人が「1年で1枚引く」か「パス」。 */
function renderBuyPanel(view: V7View, ctx: V7Context, me: V7PlayerView | undefined, callbacks: V7Callbacks): HTMLElement {
  const panel = el('div', 'v7-dice-panel v7-keys');
  panel.appendChild(
    el('div', 'chat-form-label', `🎴 出目カードを買う(手番順。1枚 未払い+${view.keyCost}年、ゲーム終了時に刑期へ足す。山札 残り${view.faceDeckCount}枚)`),
  );
  const last = lastDrawText(view, ctx);
  if (last !== null) panel.appendChild(el('div', 'v7-dice-line', last));
  const current = view.players.find((p) => p.playerId === view.buyTurnId);
  if (me !== undefined && view.buyTurnId === me.playerId) {
    panel.appendChild(el('div', 'v7-turn', `▶ あなたの番!山札から1枚引く(数字はランダム)か、パスしてください。今のOKの目: ${me.okFaces.join('・')}`));
    const draw = el('button', '', `🎴 刑期${view.keyCost}年で1枚引く`);
    draw.disabled = view.faceDeckCount === 0;
    draw.addEventListener('click', () => callbacks.onBuyKey());
    panel.appendChild(draw);
    const pass = el('button', 'secondary', 'パス(このラウンドはもう引かない)');
    pass.addEventListener('click', () => callbacks.onPassBuy());
    panel.appendChild(pass);
  } else if (current !== undefined) {
    panel.appendChild(el('div', 'v7-turn', `▶ いまは 囚人${current.prisonerNumber}番 ${who(view, ctx, current.playerId)} が選ぶ番です`));
  }
  if (view.buyPassedIds.length > 0) {
    panel.appendChild(el('div', 'lobby-note', `パスした人: ${view.buyPassedIds.map((id) => who(view, ctx, id)).join('・')}`));
  }
  return panel;
}

function renderControls(view: V7View, me: V7PlayerView, callbacks: V7Callbacks): HTMLElement {
  const panel = el('div', 'panel flip-controls');
  let line: string;
  const myTurn = isMyTurn(view);
  if (me.status === 'playing' && !myTurn) {
    const current = view.players.find((p) => p.playerId === view.currentTurnId);
    line = `いまは囚人${current?.prisonerNumber ?? '?'}番の手番です。自分の手番を待っています…`;
  } else if (me.status === 'playing') {
    line = me.forcedFlip
      ? '👮 看守!どれか1枚を必ずめくってください(アウトのペアでなければ+1年)'
      : view.playMode === 'turn'
        ? '▶ あなたの手番!手札のどれか1枚をクリックしてめくるか、ここでやめてください'
        : '自分の手札のどれか1枚をクリックしてめくるか、ここでやめてください';
  } else {
    line = `${statusText(view, me)}。他のプレイヤーを待っています…`;
  }
  panel.appendChild(el('div', '', line));
  const stop = el('button', 'secondary', `やめる(減刑${me.pending}年で確定)`);
  stop.disabled = me.status !== 'playing' || me.forcedFlip || !myTurn;
  stop.addEventListener('click', () => callbacks.onStop());
  panel.appendChild(stop);
  return panel;
}

// ---------------------------------------------------------------------------
// チャット(位置を指せる定型文)
// ---------------------------------------------------------------------------

let chatTarget: string | null = null;
let chatPos: number | null = null;
let chatKind: '減刑' | 'アウト' = '減刑';

function renderChat(view: V7View, ctx: V7Context, callbacks: V7Callbacks, rerender: () => void): HTMLElement {
  const panel = el('div', 'panel chat-panel');
  const others = view.players.filter((p) => p.playerId !== view.viewerPlayerId);
  if (chatTarget !== null && !others.some((p) => p.playerId === chatTarget)) chatTarget = null;
  panel.appendChild(el('div', 'chat-form-label', '誰へ伝える?(嘘でもいい)'));
  const targets = el('div', 'chat-target-row');
  for (const p of others) {
    const b = el('button', `chat-chip${chatTarget === p.playerId ? ' chat-chip--active' : ''}`, `囚人${p.prisonerNumber}番 ${who(view, ctx, p.playerId)}`);
    b.addEventListener('click', () => {
      chatTarget = p.playerId;
      rerender();
    });
    targets.appendChild(b);
  }
  panel.appendChild(targets);
  const target = others.find((p) => p.playerId === chatTarget);
  const count = target?.cards.length ?? Math.max(0, ...others.map((p) => p.cards.length));
  if (chatPos !== null && chatPos > count) chatPos = null;
  panel.appendChild(el('div', 'chat-form-label', '右から何番目?'));
  const posRow = el('div', 'chat-count-row');
  for (let k = 1; k <= count; k++) {
    const b = el('button', `chat-chip${chatPos === k ? ' chat-chip--active' : ''}`, String(k));
    b.addEventListener('click', () => {
      chatPos = k;
      rerender();
    });
    posRow.appendChild(b);
  }
  panel.appendChild(posRow);
  const kindRow = el('div', 'chat-count-row');
  for (const k of ['減刑', 'アウト'] as const) {
    const b = el('button', `chat-chip${chatKind === k ? ' chat-chip--active' : ''}`, k);
    b.addEventListener('click', () => {
      chatKind = k;
      rerender();
    });
    kindRow.appendChild(b);
  }
  panel.appendChild(kindRow);
  const send = el('button', '', 'この内容で伝える');
  send.disabled = target === undefined || chatPos === null;
  send.addEventListener('click', () => {
    if (target === undefined || chatPos === null) return;
    callbacks.onSend(`囚人${target.prisonerNumber}番!右から${chatPos}番目は${chatKind}だぞ…!`);
    chatTarget = null;
    chatPos = null;
    rerender();
  });
  panel.appendChild(send);
  return panel;
}

// ---------------------------------------------------------------------------
// ジャッジ(dice / round_end)
// ---------------------------------------------------------------------------

let overlay: HTMLElement | null = null;

function syncJudge(view: V7View, ctx: V7Context, callbacks: V7Callbacks): void {
  const summary = view.phase === 'buy' || view.phase === 'dice' || view.phase === 'round_end' ? view.lastRoundSummary : null;
  if (summary === null) {
    overlay?.remove();
    overlay = null;
    return;
  }
  const fresh = overlay === null || !overlay.isConnected;
  if (fresh) {
    overlay?.remove();
    overlay = el('div', 'judge-overlay');
    overlay.appendChild(el('div', 'judge-backdrop'));
    overlay.appendChild(el('div', 'judge-modal'));
    document.body.appendChild(overlay);
  }
  const modal = overlay!.querySelector('.judge-modal') as HTMLElement;
  const scroll = modal.scrollTop;
  modal.innerHTML = '';

  const titleEl = el('div', 'judge-title', summary.roundNo >= view.totalRounds ? '最終ジャッジ!' : `ラウンド${summary.roundNo} ジャッジ!`);
  if (!fresh) titleEl.style.animation = 'none';
  if (!fresh) titleEl.style.opacity = '1';
  modal.appendChild(titleEl);

  const ended = view.winnerIds !== null || view.roundNo >= view.totalRounds;
  const settling = view.phase === 'round_end' && ended;
  const list = el('div', 'judge-hands');
  for (const row of summary.players) {
    const p = view.players.find((x) => x.playerId === row.playerId);
    if (p === undefined) continue;
    const box = el('div', 'judge-player-hand');
    const result =
      (row.status === 'out' ? `💥同じ種類のアウト2枚 → 減刑0` : `減刑${row.relief}年${row.status === 'timeout' ? ' ⌛時間切れ' : ''}`) +
      ` / ${flippedOutsText(row.hand, row.flipOrder)}`;
    box.appendChild(el('div', 'judge-player-name', `囚人${p.prisonerNumber}番 ${who(view, ctx, p.playerId)}: ${result} 刑期 ${row.sentenceBefore} → ${row.sentenceAfter}年`));
    const cards = el('div', 'judge-cards');
    row.hand.forEach((c, i) => {
      const order = row.flipOrder.indexOf(i);
      cards.appendChild(cardEl(c, { mini: true, flipped: order < 0, ...(order >= 0 ? { order: order + 1 } : {}) }));
    });
    box.appendChild(cards);
    if (row.gotOut) box.appendChild(el('div', 'v7-dice-line', '🎴 累計の減刑トップ!アウトを1枚もらう(この先ずっと手札に入る)'));
    const dice = p.cuffed
      ? `🔒 OKの目 ${p.okFaces.join('・')}${row.roll !== null ? ` 🎲${row.roll} はずれ` : view.phase === 'dice' ? ' 🎲まだ振っていません' : view.phase === 'buy' && view.buyTurnId === p.playerId ? ' 🎴出目カードを選んでいます' : ''}`
      : row.unlocked
        ? `🎲${row.roll} → 🔓手錠が外れた!`
        : '🔓手錠は外れています';
    box.appendChild(el('div', 'v7-dice-line', dice));
    box.appendChild(
      el(
        'div',
        'v7-dice-line v7-unpaid',
        settling
          ? `💸 未払い${p.unpaid}年を刑期へ足す: 刑期 ${p.sentence} + ${p.unpaid} → ${p.sentence + p.unpaid}年`
          : `未払い ${p.unpaid}年(出目カード${p.keysBought}枚分。ゲーム終了時に刑期へ足す)`,
      ),
    );
    list.appendChild(box);
  }
  modal.appendChild(list);

  if (summary.releasedIds.length > 0) {
    modal.appendChild(el('div', 'judge-announcement v7-release', `🎉 釈放!${summary.releasedIds.map((id) => who(view, ctx, id)).join('・')}が刑期0年で手錠も外れていたので優勝!`));
  }

  if (settling) {
    modal.appendChild(el('div', 'judge-announcement', '💸 ゲーム終了!出目カードの代金(未払い)をまとめて刑期へ足して、その刑期で判決します'));
  }

  const me = view.players.find((p) => p.playerId === view.viewerPlayerId);
  if (view.phase === 'buy') {
    modal.appendChild(renderBuyPanel(view, ctx, me, callbacks));
  } else if (view.phase === 'dice') {
    const panel = el('div', 'v7-dice-panel');
    if (me !== undefined && me.cuffed && !me.rolled) {
      const roll = el('button', '', `🎲 12面ダイスを振る(OKの目: ${me.okFaces.join('・')})`);
      roll.addEventListener('click', () => callbacks.onRoll());
      panel.appendChild(roll);
    } else {
      const waiting = view.players.filter((p) => p.cuffed && !p.rolled).map((p) => who(view, ctx, p.playerId));
      panel.appendChild(el('div', '', `ダイスを振るのを待っています…(${waiting.join('・')})`));
    }
    modal.appendChild(panel);
  } else {
    const ready = buildReadyPanel({
      playerIds: view.players.map((p) => p.playerId),
      readyIds: view.roundResultReadyIds,
      disconnectedIds: ctx.disconnectedIds,
      selfPlayerId: view.viewerPlayerId,
      names: ctx.names,
      buttonLabel: ended ? '読んだ(結果発表へ)' : '読んだ(次のラウンドへ)',
      whenAllReady: ended ? '結果発表に進みます' : `ラウンド${view.roundNo + 1}に進みます`,
      onReady: callbacks.onRead,
    });
    ready.style.animation = 'none';
    ready.style.opacity = '1';
    modal.appendChild(ready);
  }
  modal.scrollTop = scroll;
}

// ---------------------------------------------------------------------------
// 結果発表
// ---------------------------------------------------------------------------

function renderGameEnd(container: HTMLElement, view: V7View, ctx: V7Context, callbacks: V7Callbacks): void {
  const winners = view.winnerIds ?? [];
  const root = el('div', 'game-end panel');
  root.appendChild(el('div', 'game-end-intro', '判決の時…'));
  const rows = [...view.players].sort((a, b) => {
    const wa = winners.includes(a.playerId) ? 0 : 1;
    const wb = winners.includes(b.playerId) ? 0 : 1;
    return wa - wb || Number(a.cuffed) - Number(b.cuffed) || a.sentence - b.sentence;
  });
  const list = el('div', 'standings');
  for (const p of rows) {
    const isWinner = winners.includes(p.playerId);
    const row = el('div', `standing-row${isWinner ? ' standing-row--winner' : ''}${p.playerId === view.viewerPlayerId ? ' standing-row--you' : ''}`);
    row.style.animation = 'none';
    row.style.opacity = '1';
    row.style.transform = 'none';
    row.appendChild(el('span', 'standing-rank', isWinner ? '🏆 釈放' : p.cuffed ? '🔒' : '🔓'));
    row.appendChild(el('span', 'standing-name', `囚人${p.prisonerNumber}番 ${who(view, ctx, p.playerId)}`));
    row.appendChild(
      el(
        'span',
        'standing-sentence',
        `刑期${p.sentence - p.paidAtEnd}年+未払い${p.paidAtEnd}年=${p.sentence}年 ${p.cuffed ? '手錠あり' : '手錠なし'}(出目カード${p.keysBought}枚 = ${p.keysBought * view.keyCost}年)`,
      ),
    );
    list.appendChild(row);
  }
  root.appendChild(list);
  const msg = el(
    'div',
    'game-end-final-message',
    winners.includes(view.viewerPlayerId) ? '🎉 釈放!あなたの勝利です!' : `残念、まだ娑婆には出られないようです…(勝者: ${winners.map((id) => who(view, ctx, id)).join(', ')})`,
  );
  msg.style.animation = 'none';
  msg.style.opacity = '1';
  root.appendChild(msg);
  root.appendChild(el('div', 'lobby-note', '未払いを足した後の刑期で判定。手錠が外れている人の中で刑期が一番少ない人の勝ち(誰も外せなかったら全員の中で一番少ない人)'));
  const ready = buildReadyPanel({
    playerIds: view.players.map((p) => p.playerId),
    readyIds: view.nextGameReadyIds,
    disconnectedIds: ctx.disconnectedIds,
    selfPlayerId: view.viewerPlayerId,
    names: ctx.names,
    buttonLabel: '次のゲームへ',
    whenAllReady: '同じメンバーで次のゲームが始まります',
    onReady: callbacks.onNextGameReady,
  });
  ready.style.animation = 'none';
  ready.style.opacity = '1';
  root.appendChild(ready);
  container.appendChild(root);
}

export function renderV7GameView(container: HTMLElement, view: V7View, ctx: V7Context, callbacks: V7Callbacks): void {
  const rerender = (): void => renderV7GameView(container, view, ctx, callbacks);
  container.innerHTML = '';
  container.appendChild(el('h1', '', '🔒 GOTOJAIL!(刑務所に行け!) ver7'));

  syncJudge(view, ctx, callbacks);

  if (view.phase === 'game_end') {
    renderGameEnd(container, view, ctx, callbacks);
    return;
  }

  const header = el('div', 'panel game-header');
  header.appendChild(el('div', '', `ラウンド ${view.roundNo} / ${view.totalRounds}`));
  header.appendChild(
    el(
      'div',
      'multiplier-label',
      `${view.playMode === 'turn' ? '囚人番号の順に1人1枚ずつ、手札のどこからでもめくる(やめるのも自分の手番で)。' : '手札のどこからでも1枚ずつめくる。'}そのラウンドにめくったのと同じ種類のアウトをめくったら、減刑は0。違う種類ならセーフ。看守の次の1枚は必ずめくり、減刑かペアでないアウトなら減刑+1年(ペアのアウトなら通常どおりアウト)。各ラウンドの終わりに累計の減刑トップはアウトを1枚もらい、以後ずっと配る枚数に足す。ラウンドの後、手錠が付いている人は手番順に出目カードを山札から引く(1枚1年、ゲーム終了時に払う)かパスしてから、12面ダイスを振る。`,
    ),
  );
  header.appendChild(el('div', '', `🎴 出目カードの山札 残り${view.faceDeckCount}枚(数字は引くまで分からない)`));
  if (view.discardCount > 0) {
    header.appendChild(el('div', '', `🗑 裏向きの捨て札 ${view.discardCount}枚(配り残りのアウト。種類は誰にも見えない)`));
  }
  if (view.playMode === 'turn') {
    if (view.phase === 'round_active') {
      const current = view.players.find((p) => p.playerId === view.currentTurnId);
      if (current !== undefined) {
        const turnEl = el('div', 'v7-turn', `▶ いまは 囚人${current.prisonerNumber}番 ${who(view, ctx, current.playerId)} の手番`);
        turnEl.style.fontSize = '1.3em';
        turnEl.style.fontWeight = 'bold';
        header.appendChild(turnEl);
      }
    }
  } else if (view.roundEndsAt !== null) {
    const sec = Math.max(0, Math.ceil((view.roundEndsAt - Date.now()) / 1000));
    header.appendChild(el('div', '', `残り時間: ${sec}秒`));
  } else {
    header.appendChild(el('div', '', `⏸ ジャッジとダイスの間は砂時計が止まっています(次のラウンドは残り${view.roundTimerSeconds}秒から)`));
  }
  if (view.players.length < 3) {
    header.appendChild(el('div', 'lobby-note', '2人はおまけルールです(正式は3〜6人)'));
  }
  container.appendChild(header);

  const me = view.players.find((p) => p.playerId === view.viewerPlayerId);
  if (me !== undefined && view.phase === 'round_active') {
    container.appendChild(renderControls(view, me, callbacks));
  }
  container.appendChild(renderChat(view, ctx, callbacks, rerender));

  const seats = el('div', 'v7-seats');
  const order = me === undefined ? view.players : [me, ...view.players.filter((p) => p !== me)];
  for (const p of order) seats.appendChild(renderSeat(view, ctx, p, callbacks));
  container.appendChild(seats);
}

/** ver7の画面を離れるとき(ver6のゲームやロビーに戻ったとき)にオーバーレイを消す。 */
export function clearV7Overlay(): void {
  overlay?.remove();
  overlay = null;
}
