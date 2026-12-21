/**
 * ver10(公開ババ抜き)のゲーム画面。サーバーから届く本人視点のビュー(`v10:view`)だけで描く。
 * - 席: 状態(残っている/止めた/アウト)・手錠・この回戦の★・手札(本人は裏3枚。位置だけ)・手元。
 *   自分の手番には、残っている他人の手札の札を押して「抜く」、または「止める」。
 * - 言い当て: アウトした直後、手錠が付いていれば 1〜15 から3つ選んで言い当てる(パス可。2つ以上合えば手錠が外れる)。
 * - ログ: 抜いた位置・数字・補充が入った位置(本人の手札に入った補充札は「?」)。
 * - カード内訳の早見表(数字ごとの★・全枚数・見えている枚数)、減刑の表、話す(定型文。嘘もOK)。
 * - round_end: 回戦の結果のオーバーレイと「読んだ」。game_end: 順位と「次のゲームへ」。
 */

import { V10_GROUPS, V10_MAX_NUMBER, V10_MIN_NUMBER, V10_TOTAL_ROUNDS, V10_UNCUFFED_MULTIPLIER, v10CopiesOf, v10GroupOf, type V10Card } from '../../shared/v10/engine.js';
import type { V10EventView, V10PlayerView, V10View } from '../../shared/v10/view.js';
import { buildReadyPanel } from './readyPanel.js';

export interface V10Callbacks {
  readonly onDraw: (targetId: string, index: number) => void;
  readonly onStop: () => void;
  readonly onChallenge: (guess: number[] | null) => void;
  readonly onRead: () => void;
  readonly onNextGameReady: () => void;
  readonly onSend: (text: string) => void;
}

export interface V10Context {
  readonly names: ReadonlyMap<string, string>;
  readonly disconnectedIds: ReadonlySet<string>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== '') e.textContent = text;
  return e;
}

function who(view: V10View, ctx: V10Context, playerId: string): string {
  return playerId === view.viewerPlayerId ? 'あなた' : (ctx.names.get(playerId) ?? '(不明なプレイヤー)');
}

/** 手札の位置の呼び方(本人から見て左が一番小さい)。 */
function posName(index: number, size: number): string {
  if (size === 3) return ['左', '真ん中', '右'][index] ?? `${index + 1}枚目`;
  return `左から${index + 1}枚目`;
}

function stars(n: number): string {
  return '★'.repeat(n);
}

function dots(n: number): string {
  return '●'.repeat(n);
}

function cardEl(card: V10Card | null, opts: { big?: boolean; note?: string; extraClass?: string } = {}): HTMLElement {
  const groupClass = card === null ? ' v10-card--back' : ` v10-g${card.group}${card.bonus ? ' v10-card--bonus' : ''}`;
  const e = el('div', `v10-card${opts.big === true ? ' v10-card--big' : ''}${groupClass}${opts.extraClass ?? ''}`);
  if (card === null) {
    e.appendChild(el('div', 'v10-card-num', '?'));
  } else {
    const copies = dots(v10CopiesOf(card.number));
    e.appendChild(el('div', 'v10-card-dots v10-card-dots--left', copies));
    e.appendChild(el('div', 'v10-card-dots v10-card-dots--right', copies));
    e.appendChild(el('div', `v10-card-num${card.number === 6 || card.number === 9 ? ' card-num--69' : ''}`, String(card.number)));
    e.appendChild(el('div', 'v10-card-stars', stars(card.stars)));
  }
  if (opts.note !== undefined && opts.note !== '') e.appendChild(el('div', 'v10-card-note', opts.note));
  return e;
}

/** 抜こうとして選んでいる札。 */
let selected: { targetId: string; index: number; key: string } | null = null;
/** 言い当てで選んでいる数字(昇順に並べ直して見せる)。 */
let guess: number[] = [];
let guessKey = '';
let showReference = false;
let chatTarget: string | null = null;
let chatNumber: number | null = null;
let overlay: HTMLElement | null = null;
let rerender: (() => void) | null = null;

export function clearV10Overlay(): void {
  overlay?.remove();
  overlay = null;
  closeOutPopup();
}

let outPopup: HTMLElement | null = null;
let outTimer: ReturnType<typeof setTimeout> | null = null;
let shownOutKey = '';

function closeOutPopup(): void {
  outPopup?.remove();
  outPopup = null;
  if (outTimer !== null) clearTimeout(outTimer);
  outTimer = null;
}

/** アウトが起きたら「○○がアウトを宣言」を大きく出す(数秒で消える。クリックでも消える)。 */
function syncOutPopup(view: V10View, ctx: V10Context): void {
  const last = [...view.events].reverse().find((e) => e.kind === 'draw');
  if (last === undefined || last.kind !== 'draw' || last.result !== 'out') return;
  const key = `${view.roundNo}:${last.seq}`;
  if (key === shownOutKey) return;
  shownOutKey = key;
  closeOutPopup();
  outPopup = el('div', 'v9-spring-popup');
  outPopup.appendChild(el('div', 'v9-spring-title', `📣 ${who(view, ctx, last.declaredBy ?? last.targetId)}が「アウト!」を宣言`));
  outPopup.appendChild(
    el('div', 'v9-spring-line', `${who(view, ctx, last.drawerId)}が抜いた ${last.card.number} は、${who(view, ctx, last.drawerId)}の${last.clashWith === 'kept' ? '手元' : '手札'}にもある`),
  );
  outPopup.addEventListener('click', closeOutPopup);
  document.body.appendChild(outPopup);
  outTimer = setTimeout(closeOutPopup, 3500);
}

function statusText(p: V10PlayerView): string {
  return p.status === 'active' ? '残っている' : p.status === 'stopped' ? '止めた' : '💥アウト';
}

function eventText(view: V10View, ctx: V10Context, e: V10EventView): string {
  switch (e.kind) {
    case 'draw': {
      const size = 3;
      const target = who(view, ctx, e.targetId);
      const head = `${who(view, ctx, e.drawerId)}が ${target}の手札の${posName(e.fromIndex, size)}から ${e.card.number}${stars(e.card.stars)} を抜いた`;
      const result =
        e.result === 'safe'
          ? 'セーフ'
          : `📣 ${who(view, ctx, e.declaredBy ?? e.targetId)}が「アウト!」を宣言(${who(view, ctx, e.drawerId)}の${e.clashWith === 'kept' ? '手元' : '手札'}に同じ数字${e.lost.length > 0 ? `。手元 ${e.lost.map((c) => c.number).join('・')} を失った` : ''})`;
      const refill =
        e.refillIndex === null
          ? ''
          : ` / 補充は ${target}の手札の${posName(e.refillIndex, size)}へ${e.refillHidden ? '(あなたには見えない)' : `(${e.refill?.number ?? '?'})`}`;
      return `${head} → ${result}${refill}`;
    }
    case 'stop':
      return e.reason === 'self'
        ? `${who(view, ctx, e.playerId)}が止めた`
        : e.reason === 'lastOne'
          ? `${who(view, ctx, e.playerId)}は残り1人になったので自動で止まった`
          : `山札が尽きたので ${who(view, ctx, e.playerId)}は止まった`;
    case 'challenge':
      return e.guess === null
        ? `${who(view, ctx, e.playerId)}は言い当てをパスした → 手札をオープン: ${e.hand.map((c) => c.number).join('・')}`
        : `${who(view, ctx, e.playerId)}の言い当て「${e.guess.join('・')}」→ ${e.matches}つ当たり${e.success ? ' 🔓 手錠が外れた' : '(2つ以上で外れる)'} → 手札をオープン: ${e.hand.map((c) => c.number).join('・')}`;
  }
}

/** 本人に見えている枚数(他人の手札・全員の手元・捨て札)。回戦の後は全部。 */
function visibleCounts(view: V10View): Map<number, number> {
  const m = new Map<number, number>();
  const add = (c: V10Card): void => {
    m.set(c.number, (m.get(c.number) ?? 0) + 1);
  };
  for (const p of view.players) {
    for (const c of p.hand ?? []) add(c);
    for (const c of p.kept) add(c);
  }
  for (const c of view.discard) add(c);
  return m;
}

function referenceTable(view: V10View): HTMLElement {
  const wrap = el('div', 'v10-reference');
  const table = el('table', 'v10-ref-table');
  const head = el('tr');
  for (const h of ['数字', 'グループ', '★', '全枚数', '見えている']) head.appendChild(el('th', '', h));
  table.appendChild(head);
  const seen = visibleCounts(view);
  for (let n = V10_MIN_NUMBER; n <= V10_MAX_NUMBER; n++) {
    const g = v10GroupOf(n);
    const row = el('tr', `v10-ref-g${g.group}`);
    row.appendChild(el('td', 'v10-ref-num', String(n)));
    row.appendChild(el('td', '', `G${g.group}`));
    row.appendChild(el('td', '', g.bonusNumbers.includes(n) ? `${stars(g.stars)} (1枚だけ${stars(g.stars + 1)})` : stars(g.stars)));
    row.appendChild(el('td', '', `${g.copies}枚 ${dots(g.copies)}`));
    row.appendChild(el('td', '', `${seen.get(n) ?? 0}枚`));
    table.appendChild(row);
  }
  wrap.appendChild(table);
  const total = V10_GROUPS.reduce((s, g) => s + (g.to - g.from + 1) * g.copies, 0);
  wrap.appendChild(
    el('div', 'lobby-note', `全${total}枚。回戦の始めに${view.burnedCount}枚を見ずに除く。「見えている」はあなたから見える札(他人の手札・全員の手元・捨て札)。`),
  );
  return wrap;
}

/** カード枚数の内訳(いつも出す小さな帯)。狭い画面では折り返す。 */
function compositionStrip(view: V10View): HTMLElement {
  const strip = el('div', 'v10-comp');
  for (const g of V10_GROUPS) {
    const chip = el('div', `v10-comp-chip v10-g${g.group}`);
    chip.appendChild(el('b', '', `グループ${g.group}`));
    chip.appendChild(el('span', 'v10-comp-range', `${g.from}〜${g.to}`));
    chip.appendChild(el('span', '', `各${g.copies}枚 ${stars(g.stars)}`));
    chip.appendChild(el('span', 'v10-comp-bonus', `上乗せ${stars(g.stars + 1)}: ${g.bonusNumbers.join('・')}`));
    strip.appendChild(chip);
  }
  const total = V10_GROUPS.reduce((s, g) => s + (g.to - g.from + 1) * g.copies, 0);
  strip.appendChild(el('div', 'v10-comp-note', `合計${total}枚。各回戦のはじめに${view.burnedCount}枚を見ずに除外。`));
  return strip;
}

function scoreTable(view: V10View, ctx: V10Context): HTMLElement {
  const table = el('table', 'v9-score-table');
  const head = el('tr');
  head.appendChild(el('th', '', ''));
  for (let r = 1; r <= V10_TOTAL_ROUNDS; r++) head.appendChild(el('th', '', `${r}回戦`));
  head.appendChild(el('th', '', '合計'));
  head.appendChild(el('th', '', '手錠'));
  head.appendChild(el('th', '', '得点'));
  table.appendChild(head);
  for (const p of view.players) {
    const row = el('tr', p.playerId === view.viewerPlayerId ? 'v9-row--you' : '');
    row.appendChild(el('td', '', who(view, ctx, p.playerId)));
    for (let r = 1; r <= V10_TOTAL_ROUNDS; r++) {
      const done = p.roundScores[r - 1];
      const live = view.phase === 'round_active' && r === view.roundNo ? `(${p.roundYears})` : '';
      row.appendChild(el('td', '', done !== undefined ? `★${done}` : live));
    }
    row.appendChild(el('td', '', `★${p.total}`));
    row.appendChild(el('td', '', p.handcuffed ? '🔗' : `🔓×${V10_UNCUFFED_MULTIPLIER}`));
    row.appendChild(el('td', 'v9-total', String(p.finalScore)));
    table.appendChild(row);
  }
  return table;
}

function syncOverlay(view: V10View, ctx: V10Context, callbacks: V10Callbacks): void {
  if (view.phase === 'round_active') {
    clearV10Overlay();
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
    modal.appendChild(el('h2', '', `第${summary.roundNo}回戦の結果`));
    for (const row of summary.players) {
      const line = el('div', 'v10-result-row');
      const head =
        row.status === 'out'
          ? `${who(view, ctx, row.playerId)}: 💥アウト → ★0`
          : `${who(view, ctx, row.playerId)}: 手元 ${row.kept.map((c) => c.number).join('・') || 'なし'} → ★${row.years}`;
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
        whenAllReady: summary.roundNo >= V10_TOTAL_ROUNDS ? '全員がそろうと結果発表へ進みます' : '全員がそろうと次の回戦へ進みます',
        onReady: callbacks.onRead,
      }),
    );
  } else if (view.phase === 'game_end') {
    modal.appendChild(el('h2', '', `🏁 結果発表(3回戦の★合計。手錠が外れた人は×${V10_UNCUFFED_MULTIPLIER})`));
    const list = el('ol', 'v9-ranking');
    const sorted = [...view.players].sort((a, b) => b.finalScore - a.finalScore);
    for (const p of sorted) {
      const rank = 1 + sorted.filter((q) => q.finalScore > p.finalScore).length;
      const win = view.winnerIds?.includes(p.playerId) === true;
      const calc = p.handcuffed ? `${p.finalScore}` : `${p.total}×${V10_UNCUFFED_MULTIPLIER}=${p.finalScore}`;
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

function challengePanel(view: V10View, callbacks: V10Callbacks): HTMLElement {
  const key = `${view.roundNo}:${view.events.length}`;
  if (key !== guessKey) {
    guessKey = key;
    guess = [];
  }
  const panel = el('div', 'panel v10-challenge');
  const mine = [...view.events].reverse().find((e) => (e.kind === 'stop' && e.playerId === view.viewerPlayerId) || (e.kind === 'draw' && e.drawerId === view.viewerPlayerId && e.result === 'out'));
  const reason = mine?.kind === 'stop' ? '止めたので' : 'アウトしたので';
  panel.appendChild(el('div', 'v9-section-title', `🔗 ${reason}、言い当てのチャンス(1回だけ・外れても罰なし。答えたら手札をオープン)`));
  panel.appendChild(el('div', 'lobby-note', '自分の手札3枚の数字を選んでください(同じ数字を2回選んでもOK)。3つのうち2つ以上合えば手錠が外れ、ゲーム終了時に★合計が2倍。'));
  const sorted = [...guess].sort((a, b) => a - b);
  const slots = el('div', 'v10-card-row');
  for (let i = 0; i < 3; i++) {
    const n = sorted[i];
    slots.appendChild(n === undefined ? cardEl(null, { extraClass: ' v10-card--empty' }) : cardEl({ id: -1, number: n, stars: v10GroupOf(n).stars, bonus: false, group: v10GroupOf(n).group }));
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

function chatPanel(view: V10View, ctx: V10Context, callbacks: V10Callbacks): HTMLElement {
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
    ['抜くと危ない', 'を抜くと危ないぞ…'],
  ] as const) {
    const b = el('button', 'secondary', label);
    b.disabled = chatTarget === null || chatNumber === null;
    b.addEventListener('click', () => {
      if (chatTarget === null || chatNumber === null) return;
      const name = ctx.names.get(chatTarget) ?? '';
      const text = verb === 'を抜くと危ないぞ…' ? `${name}、${chatNumber}${verb}` : `${name}、きみの手札に${chatNumber}${verb}`;
      callbacks.onSend(text);
      chatNumber = null;
      rerender?.();
    });
    actions.appendChild(b);
  }
  panel.appendChild(actions);
  return panel;
}

export function renderV10GameView(container: HTMLElement, view: V10View, ctx: V10Context, callbacks: V10Callbacks): void {
  rerender = () => renderV10GameView(container, view, ctx, callbacks);
  container.innerHTML = '';
  const root = el('div', 'v10-game');
  const myTurn = view.turnPlayerId === view.viewerPlayerId;
  const eventsKey = `${view.roundNo}:${view.events.length}`;
  if (selected !== null && (selected.key !== eventsKey || !myTurn)) selected = null;

  const header = el('div', 'panel v9-header');
  header.appendChild(el('div', 'v9-title', `ver10 公開ババ抜き 第${view.roundNo}/${V10_TOTAL_ROUNDS}回戦 ・ 山札${view.deckCount}枚`));
  if (view.phase === 'round_active') {
    const status =
      view.challengerId !== null
        ? view.challengerId === view.viewerPlayerId
          ? '🔗 あなたの言い当てのチャンス'
          : `🔗 ${who(view, ctx, view.challengerId)}が言い当てを考え中…`
        : myTurn
          ? '👉 あなたの手番: 他の人の手札から抜くか、止める'
          : `⏳ ${view.turnPlayerId === null ? '' : who(view, ctx, view.turnPlayerId)}の手番`;
    header.appendChild(el('div', myTurn || view.challengerId === view.viewerPlayerId ? 'v10-your-turn' : '', status));
  }
  const refBtn = el('button', 'secondary', showReference ? 'カード内訳を閉じる' : '📋 カード内訳');
  refBtn.addEventListener('click', () => {
    showReference = !showReference;
    rerender?.();
  });
  header.appendChild(refBtn);
  root.appendChild(header);
  root.appendChild(compositionStrip(view));
  if (showReference) {
    const ref = el('div', 'panel');
    ref.appendChild(referenceTable(view));
    root.appendChild(ref);
  }

  if (view.challengerId === view.viewerPlayerId) root.appendChild(challengePanel(view, callbacks));

  // 自分の手番の操作。
  if (myTurn && view.challengerId === null) {
    const act = el('div', 'panel v10-actions-panel');
    if (selected !== null) {
      const sel = selected;
      const target = view.players.find((p) => p.playerId === sel.targetId);
      const c = target?.hand?.[sel.index];
      const go = el('button', '', c === undefined ? '抜く' : `${who(view, ctx, sel.targetId)}の ${c.number}${stars(c.stars)} を抜く`);
      go.addEventListener('click', () => {
        selected = null;
        callbacks.onDraw(sel.targetId, sel.index);
      });
      const cancel = el('button', 'secondary', 'やめる');
      cancel.addEventListener('click', () => {
        selected = null;
        rerender?.();
      });
      act.append(go, cancel);
    } else {
      act.appendChild(el('div', 'lobby-note', '抜く札を、残っている人の手札から押してください。'));
    }
    const stop = el('button', 'secondary', '✋ 止める(手元を確定)');
    stop.addEventListener('click', () => {
      selected = null;
      callbacks.onStop();
    });
    act.appendChild(stop);
    root.appendChild(act);
  }

  // 席。
  const lastDrawOnMe = [...view.events].reverse().find((e) => e.kind === 'draw' && e.targetId === view.viewerPlayerId);
  const seats = el('div', 'v10-seats');
  for (const p of view.players) {
    const isMe = p.playerId === view.viewerPlayerId;
    const turnClass = view.turnPlayerId === p.playerId ? ' v10-seat--turn' : '';
    const seat = el('div', `panel v10-seat${isMe ? ' v9-seat--you' : ''}${p.status !== 'active' ? ' v10-seat--done' : ''}${turnClass}`);
    const name = el('div', 'v9-seat-name', `${who(view, ctx, p.playerId)}${ctx.disconnectedIds.has(p.playerId) ? '(切断中)' : ''}`);
    name.dataset.meepleFor = p.playerId;
    seat.appendChild(name);
    seat.appendChild(
      el('div', 'v9-seat-line', `${statusText(p)} ・ ${p.handcuffed ? '🔗手錠' : '🔓手錠なし'} ・ この回戦 ★${p.roundYears} / 合計 ★${p.total}`),
    );
    const hand = el('div', 'v10-card-row');
    if (p.hand === null) {
      for (let i = 0; i < p.handCount; i++) {
        const fresh = lastDrawOnMe !== undefined && lastDrawOnMe.kind === 'draw' && lastDrawOnMe.refillIndex === i;
        hand.appendChild(cardEl(null, { big: true, note: `${posName(i, p.handCount)}${fresh ? '・補充' : ''}`, extraClass: fresh ? ' v10-card--fresh' : '' }));
      }
    } else {
      const drawable = myTurn && view.challengerId === null && !isMe && p.status === 'active';
      p.hand.forEach((c, i) => {
        const isSel = selected?.targetId === p.playerId && selected.index === i;
        const e = cardEl(c, { big: true, extraClass: `${drawable ? ' v10-card--drawable' : ''}${isSel ? ' v9-card--selected' : ''}` });
        if (drawable) {
          e.addEventListener('click', () => {
            selected = isSel ? null : { targetId: p.playerId, index: i, key: eventsKey };
            rerender?.();
          });
        }
        hand.appendChild(e);
      });
    }
    seat.appendChild(hand);
    if (p.hand === null) seat.appendChild(el('div', 'v10-small', 'あなたの手札(見えない。左が一番小さい)'));
    else if (isMe && view.phase === 'round_active') seat.appendChild(el('div', 'v10-small', 'あなたの手札(言い当てのあとオープン)'));
    const kept = el('div', 'v10-card-row v10-kept');
    kept.appendChild(el('span', 'v10-small', '手元:'));
    for (const c of p.kept) kept.appendChild(cardEl(c));
    if (p.kept.length === 0) kept.appendChild(el('span', 'v10-small', 'なし'));
    seat.appendChild(kept);
    seats.appendChild(seat);
  }
  root.appendChild(seats);

  if (view.discard.length > 0) {
    const discard = el('div', 'panel');
    discard.appendChild(el('div', 'v9-section-title', '捨て札(アウトで捨てた札)'));
    const row = el('div', 'v10-card-row');
    for (const c of [...view.discard].sort((a, b) => a.number - b.number)) row.appendChild(cardEl(c));
    discard.appendChild(row);
    root.appendChild(discard);
  }

  const log = el('div', 'panel v10-log');
  log.appendChild(el('div', 'v9-section-title', 'この回戦のできごと(新しい順)'));
  if (view.events.length === 0) log.appendChild(el('div', 'lobby-note', 'まだ何も起きていません'));
  for (const e of [...view.events].reverse()) {
    const mine = (e.kind === 'draw' && e.targetId === view.viewerPlayerId) || (e.kind !== 'draw' && e.playerId === view.viewerPlayerId);
    const bad = (e.kind === 'draw' && e.result === 'out') || (e.kind === 'challenge' && e.success);
    log.appendChild(el('div', `v9-last-line${mine ? ' v10-log--mine' : ''}${bad ? ' v10-log--big' : ''}`, eventText(view, ctx, e)));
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
