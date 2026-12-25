/**
 * ver12(3つの山札)のゲーム画面。サーバーから届く本人視点のビュー(`v12:view`)だけで描く。
 * - 3つの山札の残り枚数、他の人の手札(自分のは裏)、各自の場(渡された札は横向き。同じ数字を置けばアウト)。
 * - 手番: 「止める」か「好きな山から1枚引く」。引いたら「自分の場に置く」か「○○に山分け」(捨てられない)。
 * - 看守札: 「看守が来た!」→ 看守イベント山から引いたイベントを全員に出す。①②③の参加(①は何も払わず、引いた札はせーので一斉にオープン)・②③の捨てる札と山は各自が選ぶ。
 *   ①は場の札を捨てずに誰でも(アウトした人も)参加できる。②③は場の札を1枚選んで捨てて参加。結果は全員にまとめて見せる。
 * - 言い当て(アウトした人): 数字を2つ選ぶ。手錠が外れたら最後に＋★7。3回戦は縦に置いた札1枚ごとに★+1。
 */

import {
  V12_ADD_BONUS,
  V12_DECKS,
  V12_DECK_IDS,
  V12_GUARD_LABELS,
  V12_GUESS_SIZE,
  V12_MAX_NUMBER,
  V12_MIN_NUMBER,
  V12_PARDON_BONUS,
  V12_SHARE,
  V12_TOTAL_ROUNDS,
  V12_UNCUFFED_BONUS,
  v12DeckOfNumber,
  v12DeckSpec,
  v12FieldValue,
  type V12Card,
  type V12DeckId,
  type V12Event,
  type V12FieldCard,
  type V12GuardKind,
  type V12GuardRecord,
  type V12GuardResult,
} from '../../shared/v12/engine.js';
import type { V12PlayerView, V12View } from '../../shared/v12/view.js';
import { buildReadyPanel } from './readyPanel.js';

export interface V12Callbacks {
  readonly onDraw: (deck: V12DeckId) => void;
  readonly onPlace: (toId: string | null) => void;
  readonly onStop: () => void;
  readonly onPardon: (use: boolean) => void;
  readonly onChallenge: (guess: number[] | null) => void;
  readonly onGuardAdd: (deck: V12DeckId | null) => void;
  readonly onGuardSwap: (deck: V12DeckId | null, payCardId: number | null) => void;
  readonly onGuardSwapKeep: (keep: boolean) => void;
  readonly onGuardEscape: (guess: number[] | null, payCardId: number | null) => void;
  readonly onRead: () => void;
  readonly onNextGameReady: () => void;
  readonly onSend: (text: string) => void;
}

export interface V12Context {
  readonly names: ReadonlyMap<string, string>;
  readonly disconnectedIds: ReadonlySet<string>;
}

const GUARD_HELP: Readonly<Record<V12GuardKind, string>> = {
  add: `🃏 誰でも参加(何も払わない) → 好きな山から1枚、自分も見ずに引く → せーので一斉にオープン。セーフなら場に置いて札の★+${V12_ADD_BONUS}、かぶればアウト(アウト中の人は手札と違えば★${V12_ADD_BONUS})。`,
  swap: '🔄 場の札を1枚選んで捨てて参加 → 好きな山から1枚引いて自分だけ見る → せーので、置く人は自分の場へ(かぶればアウト)、置かない人は伏せたまま捨てる。',
  escape: '🔓 場の札を1枚選んで捨てて参加 → 手札の数字を2つ言い、2つとも当たれば手錠が外れる。',
};

/** 看守イベントで捨てる場の札(本人が選ぶ。未選択なら★が一番低い札)。 */
let payPick: number | null = null;
let payPickKey = '';

/** 場の札から捨てる1枚を選ぶ部品。場が空なら null。 */
function payPicker(view: V12View, key: string): HTMLElement | null {
  const me = view.players.find((p) => p.playerId === view.viewerPlayerId);
  if (me === undefined || me.field.length === 0) return null;
  if (key !== payPickKey || !me.field.some((f) => f.card.id === payPick)) {
    payPickKey = key;
    // 最初は★が一番低い札を選んでおく。
    payPick = [...me.field].sort((a, b) => v12FieldValue(a) - v12FieldValue(b))[0]!.card.id;
  }
  const box = el('div', 'v12-pay');
  box.appendChild(el('div', 'v10-small', '捨てる場の札を選ぶ:'));
  const row = el('div', 'v10-card-row');
  for (const f of me.field) {
    const c = cardEl(f.card, { received: f.fromId !== null, bonus: f.bonus, note: `★${v12FieldValue(f)}${payPick === f.card.id ? ' ✔捨てる' : ''}` });
    c.classList.add('v12-pay-card');
    if (payPick === f.card.id) c.classList.add('v12-pay-card--on');
    c.addEventListener('click', () => {
      payPick = f.card.id;
      rerender?.();
    });
    row.appendChild(c);
  }
  box.appendChild(row);
  return box;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== '') e.textContent = text;
  return e;
}

function who(view: V12View, ctx: V12Context, playerId: string): string {
  return playerId === view.viewerPlayerId ? 'あなた' : (ctx.names.get(playerId) ?? '(不明なプレイヤー)');
}

function numClass(n: number): string {
  return n === 6 || n === 9 ? ' card-num--69' : '';
}

function deckLabel(d: V12DeckId): string {
  return v12DeckSpec(d).label;
}

function cardName(c: V12Card): string {
  return c.guard ? '看守札' : `${c.number}(★${c.stars})`;
}

/** 札。received=true(渡された札)は横向き。card=null は裏(deck を渡すと山の色)。 */
function cardEl(card: V12Card | null, opts: { size?: 'big' | 'mid'; note?: string; received?: boolean; backDeck?: V12DeckId; bonus?: number } = {}): HTMLElement {
  const deck = card?.deck ?? opts.backDeck;
  const sizeClass = opts.size === 'big' ? ' v12-card--big' : opts.size === 'mid' ? ' v12-card--mid' : '';
  const wrap = el('div', 'v11-card-wrap');
  const e = el('div', `v12-card${sizeClass}${deck !== undefined ? ` v12-d-${deck}` : ''}${card === null ? ' v12-card--back' : ''}${opts.received === true ? ' v12-card--received' : ''}`);
  if (card === null) {
    e.appendChild(el('div', 'v12-card-num', '?'));
  } else if (card.guard) {
    e.classList.add('v12-card--guard');
    e.appendChild(el('div', 'v12-card-guard', '👮'));
    e.appendChild(el('div', 'v12-card-stars', '看守が来た!'));
  } else {
    e.appendChild(el('div', `v12-card-num${numClass(card.number)}`, String(card.number)));
    e.appendChild(el('div', 'v12-card-stars', opts.received === true ? `★${V12_SHARE}(山分け)` : `★${card.stars}${(opts.bonus ?? 0) > 0 ? `+${opts.bonus}` : ''}`));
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
let popup: HTMLElement | null = null;
let popupTimer: ReturnType<typeof setTimeout> | null = null;
let shownPopupKey = '';
let rerender: (() => void) | null = null;

function closePopup(): void {
  popup?.remove();
  popup = null;
  if (popupTimer !== null) clearTimeout(popupTimer);
  popupTimer = null;
}

export function clearV12Overlay(): void {
  overlay?.remove();
  overlay = null;
  closePopup();
}

function showPopup(title: string, lines: readonly string[]): void {
  closePopup();
  popup = el('div', 'v9-spring-popup');
  popup.appendChild(el('div', 'v9-spring-title', title));
  for (const l of lines) popup.appendChild(el('div', 'v9-spring-line', l));
  popup.addEventListener('click', closePopup);
  document.body.appendChild(popup);
  popupTimer = setTimeout(closePopup, 5000);
}

function guardResultText(view: V12View, ctx: V12Context, kind: V12GuardKind, r: V12GuardResult): string {
  const name = who(view, ctx, r.playerId);
  const paid = r.paid !== null ? `${r.paid.number}を払い、` : '';
  switch (r.outcome) {
    case 'pass':
      return `${name}: 参加しない`;
    case 'nothing':
      return kind === 'swap' ? `${name}: ${paid}引ける札がなかった` : `${name}: ${paid}引ける札がなかった`;
    case 'discarded':
      return r.drawn === null
        ? `${name}: ${deckLabel(r.deck!)}から引いて、伏せたまま捨てた`
        : `${name}: ${paid}${deckLabel(r.deck!)}から ${cardName(r.drawn)} を引いて捨てた`;
    case 'safe':
      return kind === 'add'
        ? `${name}: ${paid}${deckLabel(r.deck!)}から ${cardName(r.drawn!)} を表に → +★${r.drawn!.stars}+${V12_ADD_BONUS}`
        : `${name}: ${paid}${deckLabel(r.deck!)}から ${cardName(r.drawn!)} を場に(セーフ)`;
    case 'out':
      return `💥 ${name}: ${paid}${deckLabel(r.deck!)}から ${cardName(r.drawn!)} → 同じ数字でアウト(★${r.lostYears}を失った)`;
    case 'escaped':
      return `🔓 ${name}: ${paid}「${r.guess!.join('・')}」を当てて手錠が外れた!`;
    case 'failed':
      return `${name}: ${paid}「${r.guess!.join('・')}」は外れ`;
    case 'pardoned':
      return `🙈 ${name}: ${paid}${deckLabel(r.deck!)}から ${cardName(r.drawn!)} → 同じ数字だが、みのがし札を使った(札は捨てる。${deckLabel(r.drawn!.deck)}はこの回戦もう引けない)`;
    case 'outBonus':
      return `${name}(アウト中): ${deckLabel(r.deck!)}から ${cardName(r.drawn!)} を表に → 手札と違うので +★${V12_ADD_BONUS}`;
    case 'outMiss':
      return `${name}(アウト中): ${deckLabel(r.deck!)}から ${cardName(r.drawn!)} を表に → 手札と同じ数字なので何も起きない`;
  }
}

function guardRecordLines(view: V12View, ctx: V12Context, rec: V12GuardRecord): string[] {
  if (rec.results.length === 0) return ['対象の人がいなかった'];
  return rec.results.map((r) => guardResultText(view, ctx, rec.kind, r));
}

function eventText(view: V12View, ctx: V12Context, e: V12Event): string {
  switch (e.kind) {
    case 'place': {
      const name = who(view, ctx, e.playerId);
      switch (e.result) {
        case 'given':
          return `${name}が ${cardName(e.card)} を${who(view, ctx, e.toId!)}に山分け(お互い★${V12_SHARE})`;
        case 'safe':
          return `${name}が ${cardName(e.card)} を自分の場に置いた(+★${e.card.stars})`;
        case 'pardoned':
          return `🙈 ${name}が ${cardName(e.card)} を自分の場に置いたが、${e.cause === 'hand' ? '手札' : '場の札'}と同じ数字 → みのがし札を使って見逃してもらった(札は捨てる。${deckLabel(e.card.deck)}はこの回戦もう引けない)`;
        case 'out':
          return `📣 ${name}が ${cardName(e.card)} を自分の場に置いてアウト!(${e.cause === 'hand' ? '手札' : '場の札'}に同じ数字。★${e.lostYears}を失った)`;
      }
      return '';
    }
    case 'stop':
      return e.reason === 'self' ? `${who(view, ctx, e.playerId)}が止めた` : `山札が全部尽きたので ${who(view, ctx, e.playerId)}は止まった`;
    case 'guard':
      return `👮 ${who(view, ctx, e.record.drawerId)}が${deckLabel(e.record.deck)}から看守札 → 看守が来た! イベント山から「${V12_GUARD_LABELS[e.record.kind]}」: ${guardRecordLines(view, ctx, e.record).join(' / ')}`;
    case 'challenge': {
      const open = `手札をオープン: ${e.hand.map((c) => c.number).join('・')}`;
      return e.guess === null
        ? `${who(view, ctx, e.playerId)}は言い当てをパスした → ${open}`
        : `${who(view, ctx, e.playerId)}の言い当て「${e.guess.join('・')}」→ ${e.success ? `🔓 当たり! 手錠が外れた(ゲーム終了時★${V12_UNCUFFED_BONUS})` : '外れ'} → ${open}`;
    }
  }
}

function syncPopup(view: V12View, ctx: V12Context): void {
  const last = view.events[view.events.length - 1];
  if (last === undefined) return;
  const key = `${view.roundNo}:${last.seq}`;
  if (key === shownPopupKey) return;
  shownPopupKey = key;
  if (last.kind === 'guard') {
    const seeno = last.record.kind === 'escape' ? [] : ['🙌 せーの! 全員の選択がそろったので一斉にオープン'];
    showPopup(`👮 看守が来た! イベント山から「${V12_GUARD_LABELS[last.record.kind]}」(${who(view, ctx, last.record.drawerId)}が看守札を引いた)`, [...seeno, ...guardRecordLines(view, ctx, last.record)]);
  } else if (last.kind === 'place' && last.result === 'pardoned') {
    showPopup(`🙈 ${who(view, ctx, last.playerId)}は看守に見逃してもらった…(みのがし札)`, [eventText(view, ctx, last)]);
  } else if (last.kind === 'place' && last.result === 'out') {
    showPopup(`📣 ${who(view, ctx, last.playerId)}はアウト!`, [eventText(view, ctx, last)]);
  }
}

/** 山札の内訳と残り枚数(いつも出す)。 */
function deckStrip(view: V12View): HTMLElement {
  const strip = el('div', 'v12-decks');
  for (const d of V12_DECKS) {
    const chip = el('div', `v12-deck-chip v12-d-${d.id}`);
    chip.appendChild(el('b', '', d.label));
    chip.appendChild(el('span', 'v10-comp-range', `${d.from}〜${d.to}`));
    chip.appendChild(el('span', '', `各${d.copies}枚 自分の場：★${d.stars}`));
    chip.appendChild(el('span', 'v12-deck-left', `残り ${view.deckCounts[d.id]}枚`));
    // この山の前に置かれたみのがし札(その人はこの回戦この山から引けない)。
    for (const p of view.players.filter((q) => q.blockedDeck === d.id)) {
      chip.appendChild(el('span', 'v12-minogashi', `🙈 みのがし札 No.${p.prisonerNo}(${p.playerId === view.viewerPlayerId ? 'あなた' : '他の人'})`));
    }
    strip.appendChild(chip);
  }
  strip.appendChild(
    el(
      'div',
      'v10-comp-note',
      `引いた札は捨てられない(自分の場に置くか、まだ続けている人に山分け。相手の手札か場と同じ数字は渡せない)。山分けはお互い★${V12_SHARE}。自分の場の札(横向きに渡された札も)と同じ数字を置いたらアウト。各山に看守札が1枚 → めくると看守イベント山(残り${view.eventDeckCount}枚: ①罪の上乗せ②罪の交換③罪の取引)から1枚。手錠が外れたら最後に＋★${V12_UNCUFFED_BONUS}。3回戦は縦に置いた札1枚ごとに★+1(横向きの札は付かない)。同点は手錠が外れている人の勝ち。みのがし札(1人1枚)はゲーム中1回だけアウトを無かったことにできる(その山はその回戦引けない)。使わず終われば最後に＋★${V12_PARDON_BONUS}。`,
    ),
  );
  return strip;
}

function scoreTable(view: V12View, ctx: V12Context): HTMLElement {
  const table = el('table', 'v9-score-table');
  const head = el('tr');
  head.appendChild(el('th', '', ''));
  for (let r = 1; r <= V12_TOTAL_ROUNDS; r++) {
    head.appendChild(el('th', '', r === V12_TOTAL_ROUNDS ? `${r}回戦(縦の札+★1)` : `${r}回戦`));
  }
  for (const h of ['合計', '手錠', 'みのがし札', '得点']) head.appendChild(el('th', '', h));
  table.appendChild(head);
  for (const p of view.players) {
    const row = el('tr', p.playerId === view.viewerPlayerId ? 'v9-row--you' : '');
    row.appendChild(el('td', '', who(view, ctx, p.playerId)));
    for (let r = 1; r <= V12_TOTAL_ROUNDS; r++) {
      const done = p.roundScores[r - 1];
      const upright = r === V12_TOTAL_ROUNDS ? (done !== undefined ? p.uprightBonusTotal : p.uprightBonus) : 0;
      const fmt = (n: number): string => (upright > 0 ? `★${n}(縦の札 +★${upright})` : `★${n}`);
      const live = view.phase !== 'round_end' && view.phase !== 'game_end' && r === view.roundNo ? `(${fmt(p.roundYears)})` : '';
      row.appendChild(el('td', '', done !== undefined ? fmt(done) : live));
    }
    row.appendChild(el('td', '', `★${p.total}`));
    row.appendChild(el('td', '', p.handcuffed ? '🔗' : `🔓★${V12_UNCUFFED_BONUS}`));
    row.appendChild(el('td', '', p.pardonUsed ? '使用済み' : `未使用 +★${V12_PARDON_BONUS}`));
    row.appendChild(el('td', 'v9-total', String(p.finalScore)));
    table.appendChild(row);
  }
  return table;
}

function fieldRow(view: V12View, ctx: V12Context, field: readonly V12FieldCard[]): HTMLElement {
  const row = el('div', 'v10-card-row v10-kept');
  row.appendChild(el('span', 'v10-small', '場:'));
  for (const f of field) {
    row.appendChild(cardEl(f.card, { received: f.fromId !== null, bonus: f.bonus, note: f.fromId === null ? `★${v12FieldValue(f)}` : `${who(view, ctx, f.fromId)}から ★${V12_SHARE}` }));
  }
  if (field.length === 0) row.appendChild(el('span', 'v10-small', 'なし'));
  return row;
}

function breakdown(field: readonly V12FieldCard[], tokens: number): string {
  const own = field.filter((f) => f.fromId === null).reduce((s, f) => s + v12FieldValue(f), 0);
  const recv = field.filter((f) => f.fromId !== null).reduce((s, f) => s + v12FieldValue(f), 0);
  return `置いた★${own} + 渡された★${recv} + トークン★${tokens}`;
}

/** 数字を2つ選ぶ部品(言い当て・罪の取引)。 */
function guessPicker(view: V12View, key: string, title: string, note: string, goLabel: (g: number[]) => string, onGo: (g: number[]) => void, onPass: () => void, passLabel: string): HTMLElement {
  if (key !== guessKey) {
    guessKey = key;
    guess = [];
  }
  const panel = el('div', 'panel v10-challenge');
  panel.appendChild(el('div', 'v9-section-title', title));
  panel.appendChild(el('div', 'lobby-note', note));
  const slots = el('div', 'v10-card-row');
  for (let i = 0; i < V12_GUESS_SIZE; i++) {
    const n = guess[i];
    slots.appendChild(el('div', `v11-guess-slot${n === undefined ? '' : ` v12-d-${v12DeckOfNumber(n).id}${numClass(n)}`}`, n === undefined ? '?' : String(n)));
  }
  panel.appendChild(slots);
  const grid = el('div', 'v10-number-grid');
  for (let n = V12_MIN_NUMBER; n <= V12_MAX_NUMBER; n++) {
    const b = el('button', `chat-chip v12-d-${v12DeckOfNumber(n).id}`, String(n));
    b.disabled = guess.length >= V12_GUESS_SIZE;
    b.addEventListener('click', () => {
      if (guess.length < V12_GUESS_SIZE) guess.push(n);
      rerender?.();
    });
    grid.appendChild(b);
  }
  panel.appendChild(grid);
  const actions = el('div', 'v9-actions');
  const go = el('button', '', goLabel(guess));
  go.disabled = guess.length !== V12_GUESS_SIZE;
  go.addEventListener('click', () => {
    const g = [...guess];
    guess = [];
    onGo(g);
  });
  const undo = el('button', 'secondary', 'ひとつ戻す');
  undo.disabled = guess.length === 0;
  undo.addEventListener('click', () => {
    guess.pop();
    rerender?.();
  });
  const pass = el('button', 'secondary', passLabel);
  pass.addEventListener('click', () => {
    guess = [];
    onPass();
  });
  actions.append(go, undo, pass);
  panel.appendChild(actions);
  void view;
  return panel;
}

function deckButtons(view: V12View, label: (d: V12DeckId) => string, onPick: (d: V12DeckId) => void, numberOnly = false): HTMLElement {
  const row = el('div', 'v9-actions');
  for (const d of V12_DECK_IDS) {
    const blocked = view.players.find((p) => p.playerId === view.viewerPlayerId)?.blockedDeck === d;
    const b = el('button', `v12-deck-btn v12-d-${d}`, blocked ? `${deckLabel(d)}はみのがし札で引けない` : `${label(d)}(残り${view.deckCounts[d]})`);
    b.disabled = view.deckCounts[d] === 0 || blocked;
    void numberOnly;
    b.addEventListener('click', () => onPick(d));
    row.appendChild(b);
  }
  return row;
}

/** アウトになる瞬間: みのがし札を使うか、使わずアウトか。 */
function pardonPanel(view: V12View, ctx: V12Context, callbacks: V12Callbacks): HTMLElement | null {
  const ask = view.pardonAsk;
  if (ask === null) return null;
  const mine = ask.playerId === view.viewerPlayerId;
  const me = view.players.find((p) => p.playerId === ask.playerId);
  const panel = el('div', `panel${mine ? ' v10-challenge' : ''} v12-pardon-ask`);
  panel.appendChild(
    el('div', 'v9-section-title', `💥 ${who(view, ctx, ask.playerId)}が置いた ${cardName(ask.card)} は${ask.cause === 'hand' ? '手札' : '場の札'}と同じ数字 → このままではアウト`),
  );
  if (!mine) {
    panel.appendChild(el('div', 'v10-small', `${who(view, ctx, ask.playerId)}がみのがし札を使うか考え中…`));
    return panel;
  }
  panel.appendChild(
    el(
      'div',
      'lobby-note',
      `🙈 みのがし札 No.${me?.prisonerNo ?? ''}(ゲーム中1回だけ): 使うとアウトにならず、札は捨てて手番は終わり。${deckLabel(ask.card.deck)}はこの回戦もう引けない。使わずに最後まで残せば終了時 +★${V12_PARDON_BONUS}。`,
    ),
  );
  const row = el('div', 'v9-actions');
  const use = el('button', '', `🙈 みのがし札を使う(この回の★${me?.roundYears ?? 0}を守る)`);
  use.addEventListener('click', () => callbacks.onPardon(true));
  const no = el('button', 'secondary', '使わずにアウト');
  no.addEventListener('click', () => callbacks.onPardon(false));
  row.append(use, no);
  panel.appendChild(row);
  return panel;
}

function guardPanel(view: V12View, ctx: V12Context, callbacks: V12Callbacks): HTMLElement | null {
  const g = view.guard;
  if (view.phase !== 'guard' || g === null) return null;
  const panel = el('div', 'panel v12-guard');
  panel.appendChild(el('div', 'v9-section-title', `👮 看守が来た!(${who(view, ctx, g.drawerId)}が${deckLabel(g.deck)}から看守札) → イベント山から「${V12_GUARD_LABELS[g.kind]}」`));
  panel.appendChild(el('div', 'lobby-note', GUARD_HELP[g.kind]));
  const me = view.viewerPlayerId;
  const waiting = g.eligibleIds.filter((id) => !g.doneIds.includes(id)).map((id) => who(view, ctx, id));
  if (g.eligibleIds.includes(me) && !g.doneIds.includes(me)) {
    if (g.kind === 'add') {
      panel.appendChild(deckButtons(view, (d) => `参加: ${deckLabel(d)}から(見ずに)引く`, (d) => callbacks.onGuardAdd(d)));
      const pass = el('button', 'secondary', '参加しない');
      pass.addEventListener('click', () => callbacks.onGuardAdd(null));
      panel.appendChild(pass);
    } else if (g.kind === 'swap') {
      const drawn = g.mine?.drawn ?? null;
      if (drawn === null) {
        const myBlocked = view.players.find((p) => p.playerId === me)?.blockedDeck ?? null;
        const any = V12_DECK_IDS.some((d) => view.deckCounts[d] > 0 && d !== myBlocked);
        const picker = payPicker(view, `swap:${view.roundNo}:${view.events.length}`);
        if (picker !== null) panel.appendChild(picker);
        if (any) panel.appendChild(deckButtons(view, (d) => `参加: ${deckLabel(d)}から引く`, (d) => callbacks.onGuardSwap(d, picker !== null ? payPick : null)));
        const pass = el('button', 'secondary', '参加しない');
        pass.addEventListener('click', () => callbacks.onGuardSwap(null, null));
        panel.appendChild(pass);
      } else {
        const row = el('div', 'v11-pending');
        row.appendChild(cardEl(drawn, { size: 'big', note: g.mine?.paid ? `捨てた札: ${g.mine.paid.number}` : '' }));
        const opts = el('div', 'v11-place-options');
        const keep = el('button', '', `自分の場に置く(+★${drawn.stars}。手札か場に${drawn.number}があればアウト)`);
        keep.addEventListener('click', () => callbacks.onGuardSwapKeep(true));
        const drop = el('button', 'secondary', '伏せたまま捨てる');
        drop.addEventListener('click', () => callbacks.onGuardSwapKeep(false));
        opts.append(keep, drop);
        row.appendChild(opts);
        panel.appendChild(row);
      }
    } else {
      const picker = payPicker(view, `escape:${view.roundNo}:${view.events.length}`);
      if (picker !== null) panel.appendChild(picker);
      panel.appendChild(
        guessPicker(
          view,
          `escape:${view.roundNo}:${view.events.length}`,
          '🔓 罪の取引: 手札の数字を2つ',
          '選んだ場の札を1枚捨てて挑戦します。2つとも手札にあれば手錠が外れます。',
          (gs) => `「${gs.join('・') || '…'}」で挑戦する(選んだ札を捨てる)`,
          (gs) => callbacks.onGuardEscape(gs, payPick),
          () => callbacks.onGuardEscape(null, null),
          '参加しない',
        ),
      );
    }
  } else {
    panel.appendChild(el('div', 'v10-small', g.eligibleIds.includes(me) ? 'あなたは選び終わりました。' : 'あなたはこのイベントの対象ではありません。'));
  }
  if (waiting.length > 0) panel.appendChild(el('div', 'v10-small', `考え中: ${waiting.join('・')}`));
  return panel;
}

function actionPanel(view: V12View, ctx: V12Context, callbacks: V12Callbacks): HTMLElement | null {
  if (view.phase !== 'round_active' || view.challengerId !== null || view.turnPlayerId === null) return null;
  const mine = view.turnPlayerId === view.viewerPlayerId;
  const card = view.pendingCard;
  if (card === null && !mine) return null;
  const panel = el('div', `panel v11-action${mine ? ' v10-challenge' : ''}`);
  if (card === null) {
    panel.appendChild(el('div', 'v9-section-title', '👉 あなたの手番: 好きな山から1枚引くか、止める'));
    panel.appendChild(deckButtons(view, (d) => `🂠 ${deckLabel(d)}から引く`, (d) => callbacks.onDraw(d)));
    const meView = view.players.find((p) => p.playerId === view.viewerPlayerId);
    if (V12_DECK_IDS.every((d) => view.deckCounts[d] === 0 || meView?.blockedDeck === d)) {
      panel.appendChild(el('div', 'lobby-note', '引ける山がないので、止めるしかありません。'));
    }
    const stop = el('button', 'secondary', '✋ 止める(★を確定)');
    stop.addEventListener('click', callbacks.onStop);
    panel.appendChild(stop);
    return panel;
  }
  panel.appendChild(el('div', 'v9-section-title', mine ? '引いた札をどうする?' : `${who(view, ctx, view.turnPlayerId)}が引いた札(考え中…)`));
  const body = el('div', 'v11-pending');
  body.appendChild(cardEl(card, { size: 'big' }));
  if (mine) {
    const opts = el('div', 'v11-place-options');
    const self = el('button', '', `自分の場に置く(+★${card.stars}。手札か場(横の札も)に${card.number}があればアウト)`);
    self.addEventListener('click', () => callbacks.onPlace(null));
    opts.appendChild(self);
    for (const p of view.players) {
      if (p.playerId === view.viewerPlayerId || p.status !== 'active') continue;
      const balanced = view.balanceTargets.includes(p.playerId);
      const ok = view.giveTargets.includes(p.playerId);
      const label = ok
        ? `${who(view, ctx, p.playerId)}に山分け(お互い★${V12_SHARE})`
        : balanced
          ? `${who(view, ctx, p.playerId)}には渡せない(手札か場に${card.number}がある)`
          : `${who(view, ctx, p.playerId)}には渡せない(渡された枚数の差は1枚まで)`;
      const b = el('button', 'secondary', label);
      b.disabled = !ok;
      b.addEventListener('click', () => callbacks.onPlace(p.playerId));
      opts.appendChild(b);
    }
    if (view.giveTargets.length === 0) opts.appendChild(el('div', 'lobby-note', '渡せる相手がいないので、自分の場に置くしかありません(捨てることはできません)。'));
    body.appendChild(opts);
  }
  panel.appendChild(body);
  return panel;
}

function chatPanel(view: V12View, ctx: V12Context, callbacks: V12Callbacks): HTMLElement {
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
  for (let n = V12_MIN_NUMBER; n <= V12_MAX_NUMBER; n++) {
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

function syncOverlay(view: V12View, ctx: V12Context, callbacks: V12Callbacks): void {
  if (view.phase !== 'round_end' && view.phase !== 'game_end') {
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
    const last = summary.roundNo === V12_TOTAL_ROUNDS;
    modal.appendChild(el('h2', '', `第${summary.roundNo}回戦の結果${last ? '(縦に置いた札1枚ごとに★+1)' : ''}`));
    for (const row of summary.players) {
      const line = el('div', 'v10-result-row');
      const head =
        row.status === 'out'
          ? `${who(view, ctx, row.playerId)}: 💥アウト → ★0`
          : `${who(view, ctx, row.playerId)}: ${breakdown(row.field, row.tokens)} ${row.uprightBonus > 0 ? ` + 3回戦 縦の札 +★${row.uprightBonus}` : ''} → ★${row.years}`;
      line.appendChild(el('div', '', `${head}(合計 ★${row.total})${row.handcuffed ? '' : ` 🔓最後に＋★${V12_UNCUFFED_BONUS}`}`));
      const hand = el('div', 'v10-card-row');
      hand.appendChild(el('span', 'v10-small', '手札:'));
      for (const c of row.hand) hand.appendChild(cardEl(c));
      line.appendChild(hand);
      modal.appendChild(line);
    }
    modal.appendChild(
      buildReadyPanel({
        playerIds: view.playerOrder,
        readyIds: view.roundResultReadyIds,
        disconnectedIds: ctx.disconnectedIds,
        selfPlayerId: view.viewerPlayerId,
        names: ctx.names,
        buttonLabel: '読んだ',
        whenAllReady: summary.roundNo >= V12_TOTAL_ROUNDS ? '全員がそろうと結果発表へ進みます' : '全員がそろうと次の回戦へ進みます',
        onReady: callbacks.onRead,
      }),
    );
  } else if (view.phase === 'game_end') {
    modal.appendChild(
      el('h2', '', `🏁 結果発表(1回戦＋2回戦＋3回戦(縦の札1枚ごとに★+1)。最後に、手錠が外れていれば＋★${V12_UNCUFFED_BONUS}、みのがし札が残っていれば＋★${V12_PARDON_BONUS})`),
    );
    const list = el('ol', 'v9-ranking');
    const sorted = [...view.players].sort((a, b) => b.finalScore - a.finalScore);
    for (const p of sorted) {
      const rank = 1 + sorted.filter((q) => q.finalScore > p.finalScore).length;
      const win = view.winnerIds?.includes(p.playerId) === true;
      const extras = [...(p.handcuffed ? [] : [`手錠${V12_UNCUFFED_BONUS}`]), ...(p.pardonUsed ? [] : [`みのがし札 未使用${V12_PARDON_BONUS}`])];
      const upright = p.uprightBonusTotal > 0 ? `(3回戦 縦の札 +★${p.uprightBonusTotal} 込み)` : '';
      const calc = extras.length === 0 ? `${p.finalScore}${upright}` : `${p.total}${upright}+${extras.join('+')}=${p.finalScore}`;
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

function seatEl(view: V12View, ctx: V12Context, p: V12PlayerView): HTMLElement {
  const isMe = p.playerId === view.viewerPlayerId;
  const turnClass = view.turnPlayerId === p.playerId ? ' v10-seat--turn' : '';
  const seat = el('div', `panel v10-seat${isMe ? ' v9-seat--you' : ''}${p.status !== 'active' ? ' v10-seat--done' : ''}${turnClass}`);
  const name = el('div', 'v9-seat-name', `${who(view, ctx, p.playerId)}${ctx.disconnectedIds.has(p.playerId) ? '(切断中)' : ''}`);
  name.dataset.meepleFor = p.playerId;
  seat.appendChild(name);
  const status = p.status === 'active' ? '残っている' : p.status === 'stopped' ? '止めた' : '💥アウト';
  seat.appendChild(el('div', 'v9-seat-line', `${status} ・ 合計 ★${p.total}`));
  seat.appendChild(
    el(
      'div',
      p.pardonUsed ? 'v12-pardon v12-pardon--used' : 'v12-pardon',
      p.pardonUsed
        ? `🙈 みのがし札 No.${p.prisonerNo}: 使用済み${p.blockedDeck !== null ? `(${deckLabel(p.blockedDeck)}の前。この回戦は引けない)` : ''}`
        : `🙈 みのがし札 No.${p.prisonerNo}: 未使用(使わず終われば最後に＋★${V12_PARDON_BONUS})`,
    ),
  );
  seat.appendChild(el('div', p.handcuffed ? 'v12-cuff' : 'v12-cuff v12-cuff--off', p.handcuffed ? '🔗 手錠' : `🔓 手錠が外れた: 最後に＋★${V12_UNCUFFED_BONUS}`));
  seat.appendChild(
    el(
      'div',
      'v11-estimate',
      p.status === 'out'
        ? `この回の★見込み: ★${p.roundYears}(アウト${p.outBonus > 0 ? '。罪の上乗せの★だけ残る' : ''})`
        : `この回の★見込み: ★${p.roundYears}(${breakdown(p.field, p.tokens)}${p.uprightBonus > 0 ? ` + 3回戦 縦の札 +★${p.uprightBonus}` : ''})`,
    ),
  );
  const hand = el('div', 'v10-card-row');
  hand.appendChild(el('span', 'v10-small', '手札:'));
  if (p.hand === null) {
    V12_DECK_IDS.forEach((d) => hand.appendChild(cardEl(null, { size: 'mid', backDeck: d })));
  } else {
    for (const c of p.hand) hand.appendChild(cardEl(c, { size: 'mid' }));
  }
  seat.appendChild(hand);
  if (p.hand === null) seat.appendChild(el('div', 'v10-small', 'あなたの手札(見えない。左から軽い・ふつう・重いの山の札)'));
  seat.appendChild(fieldRow(view, ctx, p.field));
  seat.appendChild(el('div', 'v10-small', `渡された枚数 ${p.received}${p.tokens > 0 ? ` ・ 🪙山分けトークン ★${p.tokens}` : ''}${p.outBonus > 0 ? ` ・ アウト中の上乗せ ★${p.outBonus}` : ''}`));
  return seat;
}

export function renderV12GameView(container: HTMLElement, view: V12View, ctx: V12Context, callbacks: V12Callbacks): void {
  rerender = () => renderV12GameView(container, view, ctx, callbacks);
  container.innerHTML = '';
  const root = el('div', 'v10-game');
  const myTurn = view.turnPlayerId === view.viewerPlayerId;

  const header = el('div', 'panel v9-header');
  header.appendChild(el('div', 'v9-title', `ver12 3つの山札 第${view.roundNo}/${V12_TOTAL_ROUNDS}回戦`));
  const status =
    view.phase === 'guard'
        ? '👮 看守のイベント中'
        : view.challengerId !== null
          ? view.challengerId === view.viewerPlayerId
            ? '🔗 あなたの言い当てのチャンス'
            : `🔗 ${who(view, ctx, view.challengerId)}が言い当てを考え中…`
          : myTurn
            ? '👉 あなたの手番'
            : view.turnPlayerId !== null
              ? `⏳ ${who(view, ctx, view.turnPlayerId)}の手番`
              : '';
  if (status !== '') header.appendChild(el('div', myTurn || view.challengerId === view.viewerPlayerId ? 'v10-your-turn' : '', status));
  root.appendChild(header);
  if (view.uprightBonusPerCard > 0 && view.phase !== 'round_end' && view.phase !== 'game_end') {
    root.appendChild(el('div', 'panel v11-double-banner', `🔥 最終回戦: 自分の場に縦に置いた札1枚ごとに★+${view.uprightBonusPerCard}(横向きの札には付かない)`));
  }
  root.appendChild(deckStrip(view));

  for (const part of [
    pardonPanel(view, ctx, callbacks),
    guardPanel(view, ctx, callbacks),
    view.challengerId === view.viewerPlayerId
      ? guessPicker(
          view,
          `challenge:${view.roundNo}:${view.events.length}`,
          '🔗 アウトしたので、言い当てのチャンス(1回だけ・外れても罰なし。答えたら手札をオープン)',
          '自分の手札の数字を2つ選んでください。2つとも当たれば手錠が外れ、ゲーム終了時に★7。アウトの原因が手札の数字なら、その1枚はもう分かっています。',
          (gs) => `「${gs.join('・') || '…'}」で言い当てる`,
          (gs) => callbacks.onChallenge(gs),
          () => callbacks.onChallenge(null),
          'パス',
        )
      : null,
    actionPanel(view, ctx, callbacks),
  ]) {
    if (part !== null) root.appendChild(part);
  }

  const seats = el('div', 'v10-seats');
  for (const p of view.players) seats.appendChild(seatEl(view, ctx, p));
  root.appendChild(seats);

  if (view.discard.length > 0) {
    const discard = el('div', 'panel');
    discard.appendChild(el('div', 'v9-section-title', '捨て札(表向き)'));
    const row = el('div', 'v10-card-row');
    for (const c of [...view.discard].sort((a, b) => a.number - b.number)) row.appendChild(cardEl(c));
    discard.appendChild(row);
    root.appendChild(discard);
  }

  const log = el('div', 'panel v10-log');
  log.appendChild(el('div', 'v9-section-title', 'この回戦のできごと(新しい順)'));
  if (view.events.length === 0) log.appendChild(el('div', 'lobby-note', 'まだ何も起きていません'));
  for (const e of [...view.events].reverse()) {
    const mine = e.kind === 'place' ? e.playerId === view.viewerPlayerId || e.toId === view.viewerPlayerId : e.kind === 'guard' ? e.record.drawerId === view.viewerPlayerId : e.playerId === view.viewerPlayerId;
    const big = (e.kind === 'place' && e.result === 'out') || e.kind === 'guard' || (e.kind === 'challenge' && e.success);
    log.appendChild(el('div', `v9-last-line${mine ? ' v10-log--mine' : ''}${big ? ' v10-log--big' : ''}`, eventText(view, ctx, e)));
  }
  root.appendChild(log);

  if (view.phase !== 'round_end' && view.phase !== 'game_end') root.appendChild(chatPanel(view, ctx, callbacks));

  const scores = el('div', 'panel');
  scores.appendChild(el('div', 'v9-section-title', '★の表'));
  scores.appendChild(scoreTable(view, ctx));
  root.appendChild(scores);

  container.appendChild(root);
  syncPopup(view, ctx);
  syncOverlay(view, ctx, callbacks);
}
