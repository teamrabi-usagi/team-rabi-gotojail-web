/**
 * ver11(置くか渡して山分け)のゲーム画面。サーバーから届く本人視点のビュー(`v11:view`)だけで描く。
 * - 席: 状態・手錠・この回の★見込み(手元・渡された札・山分けトークン)・手札(本人は裏3枚)・手元。
 * - 自分の手番: 「山札から1枚引く」か「止める」。引いたら「自分の手元に置く」か「○○に渡す(山分け)」か「捨てる(★なし)」。
 * - カード: ★は「★2」のように数字で書く。上側に「自分：★2(山分け：★1)」、下側は逆向きに「山分け：★1(自分：★2)」。
 *   自分で置いた札は「自分」側が上、渡された札は「山分け」側が上(札ごと逆さ)。
 * - 言い当て: アウトした直後、手錠が付いていれば 1〜15 から3つ選ぶ(パス可。2つ以上合えば手錠が外れる)。
 * - カード内訳(山分けの値つき)はいつも表示。ログ・話す(定型文)・★の表・回戦の結果/結果発表のオーバーレイ。
 */

import { V10_GROUPS, V10_MAX_NUMBER, V10_MIN_NUMBER, v10CopiesOf, v10GroupOf } from '../../shared/v10/engine.js';
import { V11_TOTAL_ROUNDS, V11_UNCUFFED_BONUS, v11RoundMultiplier, v11KeptValue, v11ShareOf, type V11Card, type V11Event, type V11KeptCard } from '../../shared/v11/engine.js';
import type { V11PlayerView, V11View } from '../../shared/v11/view.js';
import { buildReadyPanel } from './readyPanel.js';

export interface V11Callbacks {
  readonly onDraw: () => void;
  readonly onPlace: (toId: string | null) => void;
  readonly onDiscard: () => void;
  readonly onStop: () => void;
  readonly onChallenge: (guess: number[] | null) => void;
  readonly onRead: () => void;
  readonly onNextGameReady: () => void;
  readonly onSend: (text: string) => void;
}

export interface V11Context {
  readonly names: ReadonlyMap<string, string>;
  readonly disconnectedIds: ReadonlySet<string>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== '') e.textContent = text;
  return e;
}

function who(view: V11View, ctx: V11Context, playerId: string): string {
  return playerId === view.viewerPlayerId ? 'あなた' : (ctx.names.get(playerId) ?? '(不明なプレイヤー)');
}

/** 6 と 9 は上下逆さでも見分けられるように下線を付ける。 */
function numClass(n: number): string {
  return n === 6 || n === 9 ? ' card-num--69' : '';
}

function dots(n: number): string {
  return '●'.repeat(n);
}

/** 札の名前(例: 14(★4))。 */
function cardName(c: V11Card): string {
  return `${c.number}(★${c.stars})`;
}

/**
 * ver11 の札。上側に「自分：★n(山分け：★m)」、下側は逆向きに「山分け：★m(自分：★n)」。
 * received=true(渡された札)は札ごと逆さにして「山分け」側を上に見せる。
 */
function cardEl(card: V11Card | null, opts: { size?: 'big' | 'mid'; note?: string; received?: boolean; extraClass?: string } = {}): HTMLElement {
  const groupClass = card === null ? ' v10-card--back' : ` v10-g${card.group}${card.bonus ? ' v10-card--bonus' : ''}`;
  const sizeClass = opts.size === 'big' ? ' v11-card--big' : opts.size === 'mid' ? ' v11-card--mid' : '';
  const wrap = el('div', 'v11-card-wrap');
  const e = el('div', `v11-card${sizeClass}${groupClass}${opts.received === true ? ' v11-card--received' : ''}${opts.extraClass ?? ''}`);
  if (card === null) {
    e.appendChild(el('div', 'v11-card-num', '?'));
  } else {
    const self = card.stars;
    const share = v11ShareOf(card.stars);
    const copies = dots(v10CopiesOf(card.number));
    e.appendChild(el('div', 'v10-card-dots v10-card-dots--left', copies));
    e.appendChild(el('div', 'v10-card-dots v10-card-dots--right', copies));
    const top = el('div', 'v11-half');
    top.appendChild(el('div', 'v11-half-main', `自分：★${self}`));
    top.appendChild(el('div', 'v11-half-sub', `(山分け：★${share})`));
    const bottom = el('div', 'v11-half v11-half--flip');
    bottom.appendChild(el('div', 'v11-half-main', `山分け：★${share}`));
    bottom.appendChild(el('div', 'v11-half-sub', `(自分：★${self})`));
    e.appendChild(top);
    e.appendChild(el('div', `v11-card-num${numClass(card.number)}`, String(card.number)));
    e.appendChild(bottom);
  }
  wrap.appendChild(e);
  if (opts.note !== undefined && opts.note !== '') wrap.appendChild(el('div', 'v11-card-note', opts.note));
  return wrap;
}

let guess: number[] = [];
let guessKey = '';
let chatTarget: string | null = null;
let chatNumber: number | null = null;
let overlay: HTMLElement | null = null;
let outPopup: HTMLElement | null = null;
let outTimer: ReturnType<typeof setTimeout> | null = null;
let shownOutKey = '';
let rerender: (() => void) | null = null;

function closeOutPopup(): void {
  outPopup?.remove();
  outPopup = null;
  if (outTimer !== null) clearTimeout(outTimer);
  outTimer = null;
}

export function clearV11Overlay(): void {
  overlay?.remove();
  overlay = null;
  closeOutPopup();
}

/** アウトが起きたら大きく出す(数秒で消える。クリックでも消える)。 */
function syncOutPopup(view: V11View, ctx: V11Context): void {
  const last = [...view.events].reverse().find((e) => e.kind === 'place');
  if (last === undefined || last.kind !== 'place' || last.result !== 'out') return;
  const key = `${view.roundNo}:${last.seq}`;
  if (key === shownOutKey) return;
  shownOutKey = key;
  closeOutPopup();
  outPopup = el('div', 'v9-spring-popup');
  outPopup.appendChild(el('div', 'v9-spring-title', `📣 ${who(view, ctx, last.playerId)}はアウト!`));
  outPopup.appendChild(
    el('div', 'v9-spring-line', `手元に置いた ${cardName(last.card)} は ${who(view, ctx, last.playerId)}の${last.clashWith === 'kept' ? '手元' : '手札'}にもある → この回の★${last.lostYears} を失った`),
  );
  outPopup.addEventListener('click', closeOutPopup);
  document.body.appendChild(outPopup);
  outTimer = setTimeout(closeOutPopup, 3500);
}

function statusText(p: V11PlayerView): string {
  return p.status === 'active' ? '残っている' : p.status === 'stopped' ? '止めた' : '💥アウト';
}

function eventText(view: V11View, ctx: V11Context, e: V11Event): string {
  switch (e.kind) {
    case 'place':
      if (e.result === 'given') return `${who(view, ctx, e.playerId)}が ${cardName(e.card)} を${who(view, ctx, e.toId!)}に渡した(各★${e.share})`;
      if (e.result === 'discarded') return `${who(view, ctx, e.playerId)}が ${cardName(e.card)} を捨てた`;
      if (e.result === 'safe') return `${who(view, ctx, e.playerId)}が ${cardName(e.card)} を自分の手元に置いた(+★${e.card.stars})`;
      return `📣 ${who(view, ctx, e.playerId)}が ${cardName(e.card)} を手元に置いてアウト!(${e.clashWith === 'kept' ? '手元' : '手札'}に同じ数字。この回の★${e.lostYears} を失った)`;
    case 'stop':
      return e.reason === 'self' ? `${who(view, ctx, e.playerId)}が止めた` : `山札が尽きたので ${who(view, ctx, e.playerId)}は止まった`;
    case 'challenge': {
      const open = `手札をオープン: ${e.hand.map((c) => c.number).join('・')}`;
      return e.guess === null
        ? `${who(view, ctx, e.playerId)}は言い当てをパスした → ${open}`
        : `${who(view, ctx, e.playerId)}の言い当て「${e.guess.join('・')}」→ ${e.matches}つ当たり${e.success ? ` 🔓 手錠が外れた(ゲーム終了時に+★${V11_UNCUFFED_BONUS})` : '(2つ以上で外れる)'} → ${open}`;
    }
  }
}

/** カード内訳(山分けの値つき)。いつも出す。 */
function compositionStrip(view: V11View): HTMLElement {
  const strip = el('div', 'v10-comp');
  for (const g of V10_GROUPS) {
    const chip = el('div', `v10-comp-chip v10-g${g.group}`);
    chip.appendChild(el('b', '', `グループ${g.group}`));
    chip.appendChild(el('span', 'v10-comp-range', `${g.from}〜${g.to}`));
    chip.appendChild(el('span', '', `各${g.copies}枚 自分：★${g.stars} / 山分け：★${v11ShareOf(g.stars)}`));
    chip.appendChild(el('span', 'v10-comp-bonus', `上乗せ ${g.bonusNumbers.join('・')}: 自分：★${g.stars + 1} / 山分け：★${v11ShareOf(g.stars + 1)}`));
    strip.appendChild(chip);
  }
  const total = V10_GROUPS.reduce((s, g) => s + (g.to - g.from + 1) * g.copies, 0);
  strip.appendChild(el('div', 'v10-comp-note', `合計${total}枚。各回戦のはじめに${view.burnedCount}枚を見ずに除外。渡すと、渡した人も相手と同じ★(山分け)をもらう。`));
  return strip;
}

function scoreTable(view: V11View, ctx: V11Context): HTMLElement {
  const table = el('table', 'v9-score-table');
  const head = el('tr');
  head.appendChild(el('th', '', ''));
  for (let r = 1; r <= V11_TOTAL_ROUNDS; r++) {
    const m = v11RoundMultiplier(r);
    head.appendChild(el('th', '', m === 1 ? `${r}回戦` : `${r}回戦(★×${m})`));
  }
  for (const h of ['合計', '手錠', '得点']) head.appendChild(el('th', '', h));
  table.appendChild(head);
  for (const p of view.players) {
    const row = el('tr', p.playerId === view.viewerPlayerId ? 'v9-row--you' : '');
    row.appendChild(el('td', '', who(view, ctx, p.playerId)));
    for (let r = 1; r <= V11_TOTAL_ROUNDS; r++) {
      const done = p.roundScores[r - 1];
      const m = v11RoundMultiplier(r);
      const fmt = (n: number): string => (m === 1 ? `★${n}` : `★${n}×${m}=${n * m}`);
      const live = view.phase === 'round_active' && r === view.roundNo ? `(${fmt(p.roundYears)})` : '';
      row.appendChild(el('td', '', done !== undefined ? fmt(done) : live));
    }
    row.appendChild(el('td', '', `★${p.total}`));
    row.appendChild(el('td', '', p.handcuffed ? '🔗' : `🔓+★${V11_UNCUFFED_BONUS}`));
    row.appendChild(el('td', 'v9-total', String(p.finalScore)));
    table.appendChild(row);
  }
  return table;
}

/** 手元の★の内訳(自分で置いた札 / 渡された札 / 山分けトークン)。 */
function breakdown(kept: readonly V11KeptCard[], tokens: number): string {
  const own = kept.filter((k) => k.fromId === null).reduce((s, k) => s + v11KeptValue(k), 0);
  const recv = kept.filter((k) => k.fromId !== null).reduce((s, k) => s + v11KeptValue(k), 0);
  return `置いた★${own} + 渡された★${recv} + トークン★${tokens}`;
}

function keptRow(view: V11View, ctx: V11Context, kept: readonly V11KeptCard[]): HTMLElement {
  const row = el('div', 'v10-card-row v10-kept');
  row.appendChild(el('span', 'v10-small', '手元:'));
  for (const k of kept) {
    row.appendChild(cardEl(k.card, { received: k.fromId !== null, note: k.fromId === null ? '自分で置いた' : `${who(view, ctx, k.fromId)}から` }));
  }
  if (kept.length === 0) row.appendChild(el('span', 'v10-small', 'なし'));
  return row;
}

function syncOverlay(view: V11View, ctx: V11Context, callbacks: V11Callbacks): void {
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
    const m = v11RoundMultiplier(summary.roundNo);
    modal.appendChild(el('h2', '', `第${summary.roundNo}回戦の結果${m === 1 ? '' : `(この回戦は★×${m})`}`));
    for (const row of summary.players) {
      const line = el('div', 'v10-result-row');
      const head =
        row.status === 'out'
          ? `${who(view, ctx, row.playerId)}: 💥アウト → ★0`
          : `${who(view, ctx, row.playerId)}: ${breakdown(row.kept, row.tokens)} → ★${row.years}${row.multiplier === 1 ? '' : ` ×${row.multiplier} = ★${row.weightedYears}`}`;
      line.appendChild(el('div', '', `${head}(合計 ★${row.total})${row.handcuffed ? '' : ' 🔓'}`));
      const hand = el('div', 'v10-card-row');
      hand.appendChild(el('span', 'v10-small', '手札:'));
      for (const c of row.hand) hand.appendChild(cardEl(c));
      line.appendChild(hand);
      modal.appendChild(line);
    }
    const burned = el('div', 'v10-card-row');
    burned.appendChild(el('span', 'v10-small', '除いていた札:'));
    for (const c of summary.burned) burned.appendChild(cardEl(c));
    modal.appendChild(burned);
    modal.appendChild(
      buildReadyPanel({
        playerIds: view.playerOrder,
        readyIds: view.roundResultReadyIds,
        disconnectedIds: ctx.disconnectedIds,
        selfPlayerId: view.viewerPlayerId,
        names: ctx.names,
        buttonLabel: '読んだ',
        whenAllReady: summary.roundNo >= V11_TOTAL_ROUNDS ? '全員がそろうと結果発表へ進みます' : '全員がそろうと次の回戦へ進みます',
        onReady: callbacks.onRead,
      }),
    );
  } else if (view.phase === 'game_end') {
    modal.appendChild(el('h2', '', `🏁 結果発表(3回戦の★合計。手錠が外れた人は+★${V11_UNCUFFED_BONUS})`));
    const list = el('ol', 'v9-ranking');
    const sorted = [...view.players].sort((a, b) => b.finalScore - a.finalScore);
    for (const p of sorted) {
      const rank = 1 + sorted.filter((q) => q.finalScore > p.finalScore).length;
      const win = view.winnerIds?.includes(p.playerId) === true;
      const calc = p.handcuffed ? `${p.finalScore}` : `${p.total}+${V11_UNCUFFED_BONUS}=${p.finalScore}`;
      list.appendChild(el('li', win ? 'v9-winner' : '', `${rank}位 ${who(view, ctx, p.playerId)} ${calc}${win ? ' 🏆' : ''}`));
    }
    modal.appendChild(list);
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

function challengePanel(view: V11View, callbacks: V11Callbacks): HTMLElement {
  const key = `${view.roundNo}:${view.events.length}`;
  if (key !== guessKey) {
    guessKey = key;
    guess = [];
  }
  const panel = el('div', 'panel v10-challenge');
  panel.appendChild(el('div', 'v9-section-title', '🔗 アウトしたので、言い当てのチャンス(1回だけ・外れても罰なし。答えたら手札をオープン)'));
  panel.appendChild(el('div', 'lobby-note', '自分の手札3枚の数字を選んでください(同じ数字を2回選んでもOK)。3つのうち2つ以上合えば手錠が外れ、ゲーム終了時に★合計に+★5。'));
  const sorted = [...guess].sort((a, b) => a - b);
  const slots = el('div', 'v10-card-row');
  for (let i = 0; i < 3; i++) {
    const n = sorted[i];
    slots.appendChild(el('div', `v11-guess-slot${n === undefined ? '' : ` v10-g${v10GroupOf(n).group}${numClass(n)}`}`, n === undefined ? '?' : String(n)));
  }
  panel.appendChild(slots);
  const grid = el('div', 'v10-number-grid');
  for (let n = V10_MIN_NUMBER; n <= V10_MAX_NUMBER; n++) {
    const b = el('button', `chat-chip v10-ref-g${v10GroupOf(n).group}`, String(n));
    b.disabled = guess.length >= 3;
    b.addEventListener('click', () => {
      if (guess.length < 3) guess.push(n);
      rerender?.();
    });
    grid.appendChild(b);
  }
  panel.appendChild(grid);
  const actions = el('div', 'v9-actions');
  const go = el('button', '', `「${sorted.join('・') || '…'}」で言い当てる`);
  go.disabled = guess.length !== 3;
  go.addEventListener('click', () => {
    const g = [...guess];
    guess = [];
    callbacks.onChallenge(g);
  });
  const undo = el('button', 'secondary', 'ひとつ戻す');
  undo.disabled = guess.length === 0;
  undo.addEventListener('click', () => {
    guess.pop();
    rerender?.();
  });
  const pass = el('button', 'secondary', 'パス');
  pass.addEventListener('click', () => {
    guess = [];
    callbacks.onChallenge(null);
  });
  actions.append(go, undo, pass);
  panel.appendChild(actions);
  return panel;
}

function chatPanel(view: V11View, ctx: V11Context, callbacks: V11Callbacks): HTMLElement {
  const panel = el('div', 'panel chat-panel');
  const others = view.players.filter((p) => p.playerId !== view.viewerPlayerId);
  if (chatTarget !== null && !others.some((p) => p.playerId === chatTarget)) chatTarget = null;
  panel.appendChild(el('div', 'chat-form-label', '💬 話す(嘘でもいい): 誰の手札について?'));
  const targets = el('div', 'chat-target-row');
  for (const p of others) {
    const b = el('button', `chat-chip${chatTarget === p.playerId ? ' chat-chip--active' : ''}`, who(view, ctx, p.playerId));
    b.addEventListener('click', () => {
      chatTarget = p.playerId;
      rerender?.();
    });
    targets.appendChild(b);
  }
  panel.appendChild(targets);
  const nums = el('div', 'chat-count-row');
  for (let n = V10_MIN_NUMBER; n <= V10_MAX_NUMBER; n++) {
    const b = el('button', `chat-chip${chatNumber === n ? ' chat-chip--active' : ''}`, String(n));
    b.addEventListener('click', () => {
      chatNumber = n;
      rerender?.();
    });
    nums.appendChild(b);
  }
  panel.appendChild(nums);
  const actions = el('div', 'v9-actions');
  for (const [label, verb] of [
    ['ある', 'があるよ'],
    ['ない', 'はないよ'],
    ['置くと危ない', 'を置くと危ないぞ…'],
  ] as const) {
    const b = el('button', 'secondary', label);
    b.disabled = chatTarget === null || chatNumber === null;
    b.addEventListener('click', () => {
      if (chatTarget === null || chatNumber === null) return;
      const name = ctx.names.get(chatTarget) ?? '';
      callbacks.onSend(verb === 'を置くと危ないぞ…' ? `${name}、${chatNumber}${verb}` : `${name}、きみの手札に${chatNumber}${verb}`);
      chatNumber = null;
      rerender?.();
    });
    actions.appendChild(b);
  }
  panel.appendChild(actions);
  return panel;
}

function actionPanel(view: V11View, ctx: V11Context, callbacks: V11Callbacks): HTMLElement | null {
  if (view.phase !== 'round_active' || view.challengerId !== null || view.turnPlayerId === null) return null;
  const mine = view.turnPlayerId === view.viewerPlayerId;
  const panel = el('div', `panel v11-action${mine ? ' v10-challenge' : ''}`);
  const card = view.pendingCard;
  if (card === null) {
    if (!mine) return null;
    panel.appendChild(el('div', 'v9-section-title', '👉 あなたの手番: 山札から1枚引くか、止める'));
    const row = el('div', 'v9-actions');
    const draw = el('button', '', `🂠 山札から1枚引く(残り${view.deckCount}枚)`);
    draw.addEventListener('click', callbacks.onDraw);
    const stop = el('button', 'secondary', '✋ 止める(★を確定)');
    stop.addEventListener('click', callbacks.onStop);
    row.append(draw, stop);
    panel.appendChild(row);
    return panel;
  }
  panel.appendChild(el('div', 'v9-section-title', mine ? '引いた札をどこに置く?' : `${who(view, ctx, view.turnPlayerId)}が引いた札(どこに置くか考え中…)`));
  const body = el('div', 'v11-pending');
  body.appendChild(cardEl(card, { size: 'big' }));
  if (mine) {
    const opts = el('div', 'v11-place-options');
    const self = el('button', '', `自分の手元に置く(+★${card.stars}。手札か手元に${card.number}があればアウト)`);
    self.addEventListener('click', () => callbacks.onPlace(null));
    opts.appendChild(self);
    const share = v11ShareOf(card.stars);
    for (const p of view.players) {
      if (p.playerId === view.viewerPlayerId || p.status !== 'active') continue;
      const ok = view.giveTargets.includes(p.playerId);
      const b = el('button', 'secondary', ok ? `${who(view, ctx, p.playerId)}に渡す(山分け 各★${share})` : `${who(view, ctx, p.playerId)}には渡せない(同じ数字がある)`);
      b.disabled = !ok;
      b.addEventListener('click', () => callbacks.onPlace(p.playerId));
      opts.appendChild(b);
    }
    const row = el('div', 'v11-discard-row');
    if (view.giveTargets.length === 0) row.appendChild(el('div', 'lobby-note', '渡せる相手がいません。'));
    const discard = el('button', 'secondary', '🗑 捨てる(★なし)');
    discard.addEventListener('click', callbacks.onDiscard);
    row.appendChild(discard);
    opts.appendChild(row);
    body.appendChild(opts);
  }
  panel.appendChild(body);
  return panel;
}

export function renderV11GameView(container: HTMLElement, view: V11View, ctx: V11Context, callbacks: V11Callbacks): void {
  rerender = () => renderV11GameView(container, view, ctx, callbacks);
  container.innerHTML = '';
  const root = el('div', 'v10-game');
  const myTurn = view.turnPlayerId === view.viewerPlayerId;

  const header = el('div', 'panel v9-header');
  header.appendChild(el('div', 'v9-title', `ver11 置くか渡して山分け 第${view.roundNo}/${V11_TOTAL_ROUNDS}回戦 ・ 山札${view.deckCount}枚`));
  if (view.phase === 'round_active') {
    const status =
      view.challengerId !== null
        ? view.challengerId === view.viewerPlayerId
          ? '🔗 あなたの言い当てのチャンス'
          : `🔗 ${who(view, ctx, view.challengerId)}が言い当てを考え中…`
        : myTurn
          ? '👉 あなたの手番'
          : `⏳ ${view.turnPlayerId === null ? '' : who(view, ctx, view.turnPlayerId)}の手番`;
    header.appendChild(el('div', myTurn || view.challengerId === view.viewerPlayerId ? 'v10-your-turn' : '', status));
  }
  root.appendChild(header);
  if (view.roundMultiplier !== 1 && view.phase === 'round_active') {
    root.appendChild(el('div', 'panel v11-double-banner', `🔥 最終回戦: この回戦は★×${view.roundMultiplier}(手錠の+★${V11_UNCUFFED_BONUS}は倍にならない)`));
  }
  root.appendChild(compositionStrip(view));

  if (view.challengerId === view.viewerPlayerId) root.appendChild(challengePanel(view, callbacks));
  const action = actionPanel(view, ctx, callbacks);
  if (action !== null) root.appendChild(action);

  const seats = el('div', 'v10-seats');
  for (const p of view.players) {
    const isMe = p.playerId === view.viewerPlayerId;
    const turnClass = view.turnPlayerId === p.playerId ? ' v10-seat--turn' : '';
    const seat = el('div', `panel v10-seat${isMe ? ' v9-seat--you' : ''}${p.status !== 'active' ? ' v10-seat--done' : ''}${turnClass}`);
    const name = el('div', 'v9-seat-name', `${who(view, ctx, p.playerId)}${ctx.disconnectedIds.has(p.playerId) ? '(切断中)' : ''}`);
    name.dataset.meepleFor = p.playerId;
    seat.appendChild(name);
    seat.appendChild(el('div', 'v9-seat-line', `${statusText(p)} ・ ${p.handcuffed ? '🔗手錠' : `🔓手錠が外れた(+★${V11_UNCUFFED_BONUS})`} ・ 合計 ★${p.total}`));
    seat.appendChild(
      el('div', 'v11-estimate', p.status === 'out' ? 'この回の★見込み: 0(アウト)' : `この回の★見込み: ★${p.roundYears}${view.roundMultiplier === 1 ? '' : ` ×${view.roundMultiplier} = ★${p.roundYears * view.roundMultiplier}`}(${breakdown(p.kept, p.tokens)})`),
    );
    const hand = el('div', 'v10-card-row');
    hand.appendChild(el('span', 'v10-small', '手札:'));
    if (p.hand === null) {
      for (let i = 0; i < p.handCount; i++) hand.appendChild(cardEl(null, { size: 'mid' }));
    } else {
      for (const c of p.hand) hand.appendChild(cardEl(c, { size: 'mid' }));
    }
    seat.appendChild(hand);
    if (p.hand === null) seat.appendChild(el('div', 'v10-small', 'あなたの手札(見えない。回戦のあいだ変わらない)'));
    seat.appendChild(keptRow(view, ctx, p.kept));
    if (p.tokens > 0) seat.appendChild(el('div', 'v11-tokens', `🪙 山分けトークン ★${p.tokens}`));
    seats.appendChild(seat);
  }
  root.appendChild(seats);

  if (view.discard.length > 0) {
    const discard = el('div', 'panel');
    discard.appendChild(el('div', 'v9-section-title', '捨て札(アウトで失った札)'));
    const row = el('div', 'v10-card-row');
    for (const c of [...view.discard].sort((a, b) => a.number - b.number)) row.appendChild(cardEl(c));
    discard.appendChild(row);
    root.appendChild(discard);
  }

  const log = el('div', 'panel v10-log');
  log.appendChild(el('div', 'v9-section-title', 'この回戦のできごと(新しい順)'));
  if (view.events.length === 0) log.appendChild(el('div', 'lobby-note', 'まだ何も起きていません'));
  for (const e of [...view.events].reverse()) {
    const mine = e.kind === 'place' ? e.playerId === view.viewerPlayerId || e.toId === view.viewerPlayerId : e.playerId === view.viewerPlayerId;
    const big = (e.kind === 'place' && e.result === 'out') || (e.kind === 'challenge' && e.success);
    log.appendChild(el('div', `v9-last-line${mine ? ' v10-log--mine' : ''}${big ? ' v10-log--big' : ''}`, eventText(view, ctx, e)));
  }
  root.appendChild(log);

  if (view.phase === 'round_active') root.appendChild(chatPanel(view, ctx, callbacks));

  const scores = el('div', 'panel');
  scores.appendChild(el('div', 'v9-section-title', '★の表'));
  scores.appendChild(scoreTable(view, ctx));
  root.appendChild(scores);

  container.appendChild(root);
  syncOutPopup(view, ctx);
  syncOverlay(view, ctx, callbacks);
}
