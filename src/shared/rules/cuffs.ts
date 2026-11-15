/**
 * 手錠ルール(Notion ver5-draft「手錠解除カード案」)の純粋ロジック。
 * 典拠: docs/RULE_SPEC.md §14。
 *
 * - 基本ルール: 手錠4つ(右足・左足・右腕・左腕)、チャンスカードなし。
 * - オプションA: チャンスカードあり(挿入はクラシックと同じ。効果は「次の札がセーフなら手錠解除カードを1枚めくる」)。
 * - オプションB: 手錠5つ(首を追加し、解除カードにも首4枚を足す)。
 */

import type { Rng } from '../types.js';
import { shuffle } from './deck.js';

export type CuffLocation = 'neck' | 'rightLeg' | 'leftLeg' | 'rightArm' | 'leftArm';

export const CUFF_LOCATION_LABELS: Readonly<Record<CuffLocation, string>> = {
  neck: '首',
  rightLeg: '右足',
  leftLeg: '左足',
  rightArm: '右腕',
  leftArm: '左腕',
};

const BASE_LOCATIONS: readonly CuffLocation[] = ['rightLeg', 'leftLeg', 'rightArm', 'leftArm'];
const FIVE_LOCATIONS: readonly CuffLocation[] = ['neck', ...BASE_LOCATIONS];

/** 手錠解除カードの、1部位あたりの枚数。 */
export const RELEASE_CARDS_PER_LOCATION = 4;

/** ダブり札を何枚出せば好きな1箇所を外せるか。 */
export const DUPLICATE_EXCHANGE_COST = 2;

export function cuffLocationsFor(fiveCuffs: boolean): readonly CuffLocation[] {
  return fiveCuffs ? FIVE_LOCATIONS : BASE_LOCATIONS;
}

export interface PlayerCuffState {
  /** まだ手錠が掛かっている部位(cuffLocationsForの順)。 */
  readonly locked: readonly CuffLocation[];
  /** 既に外れている部位を引いて手元に残しているダブり札。 */
  readonly held: readonly CuffLocation[];
}

export function createInitialCuffs(fiveCuffs: boolean): PlayerCuffState {
  return { locked: [...cuffLocationsFor(fiveCuffs)], held: [] };
}

export function isFullyReleased(cuffs: PlayerCuffState): boolean {
  return cuffs.locked.length === 0;
}

export interface ReleaseDeckState {
  readonly drawPile: readonly CuffLocation[];
  readonly discardPile: readonly CuffLocation[];
}

export function buildReleaseDeck(fiveCuffs: boolean, rng: Rng): ReleaseDeckState {
  const cards: CuffLocation[] = [];
  for (const location of cuffLocationsFor(fiveCuffs)) {
    for (let i = 0; i < RELEASE_CARDS_PER_LOCATION; i++) {
      cards.push(location);
    }
  }
  return { drawPile: shuffle(cards, rng), discardPile: [] };
}

/** 山札が尽きていたら捨て札をシャッフルして戻してから1枚引く。山札・捨て札ともに空ならcardはnull。 */
export function drawReleaseCard(deck: ReleaseDeckState, rng: Rng): { card: CuffLocation | null; deck: ReleaseDeckState } {
  if (deck.drawPile.length === 0) {
    if (deck.discardPile.length === 0) {
      return { card: null, deck };
    }
    return drawReleaseCard({ drawPile: shuffle(deck.discardPile, rng), discardPile: [] }, rng);
  }
  const [card, ...rest] = deck.drawPile;
  return { card: card as CuffLocation, deck: { drawPile: rest, discardPile: deck.discardPile } };
}

/**
 * ダブり札2枚で外す部位。どこを外してもルール上の有利不利はほぼ無いため自動で選ぶ:
 * 山札にその部位の札が最も少なく残っている(=自然に引ける見込みが低い)部位を優先し、同数なら部位の並び順。
 */
export function chooseExchangeLocation(locked: readonly CuffLocation[], deck: ReleaseDeckState): CuffLocation {
  let best = locked[0] as CuffLocation;
  let bestCount = Infinity;
  for (const location of locked) {
    const count = deck.drawPile.filter((c) => c === location).length;
    if (count < bestCount) {
      best = location;
      bestCount = count;
    }
  }
  return best;
}

function without(list: readonly CuffLocation[], location: CuffLocation): CuffLocation[] {
  const idx = list.indexOf(location);
  return idx === -1 ? [...list] : [...list.slice(0, idx), ...list.slice(idx + 1)];
}

export type ReleaseDrawOutcome =
  /** 引いた部位がまだロックされていたので外した。 */
  | 'unlocked'
  /** 既に外れていた部位なので手元に残した(ラウンド終了時のドロー)。 */
  | 'held'
  /** 既に外れていた部位なので捨て札にした(チャンスカード経由のドロー)。 */
  | 'discarded'
  /** 山札・捨て札ともに空だったため、引く代わりに好きな1箇所を外した。 */
  | 'deckEmpty';

export interface ReleaseDrawResult {
  readonly cuffs: PlayerCuffState;
  readonly deck: ReleaseDeckState;
  readonly drawn: CuffLocation | null;
  readonly outcome: ReleaseDrawOutcome;
  /** ダブり札2枚の交換で外した部位(交換が起きなければnull)。 */
  readonly exchangedFor: CuffLocation | null;
  /** 実際に外れた部位(引いて外した分・交換で外した分の両方)。 */
  readonly released: readonly CuffLocation[];
}

/**
 * 手錠解除カードを1枚引いて適用する。
 * `keepDuplicate`がtrue(ラウンド終了時のドロー)なら既に外れた部位の札は手元に残し、
 * 2枚たまった時点で自動的に交換して好きな1箇所を外す。false(チャンスカード経由)なら捨て札にする。
 */
export function applyReleaseDraw(cuffs: PlayerCuffState, deck: ReleaseDeckState, keepDuplicate: boolean, rng: Rng): ReleaseDrawResult {
  if (isFullyReleased(cuffs)) {
    return { cuffs, deck, drawn: null, outcome: 'unlocked', exchangedFor: null, released: [] };
  }

  const { card, deck: afterDraw } = drawReleaseCard(deck, rng);

  if (card === null) {
    const location = chooseExchangeLocation(cuffs.locked, afterDraw);
    return {
      cuffs: { ...cuffs, locked: without(cuffs.locked, location) },
      deck: afterDraw,
      drawn: null,
      outcome: 'deckEmpty',
      exchangedFor: null,
      released: [location],
    };
  }

  if (cuffs.locked.includes(card)) {
    // 外した札は囚人カードのその部位に置いておく(山札にも捨て札にも戻らない)。
    return {
      cuffs: { ...cuffs, locked: without(cuffs.locked, card) },
      deck: afterDraw,
      drawn: card,
      outcome: 'unlocked',
      exchangedFor: null,
      released: [card],
    };
  }

  if (!keepDuplicate) {
    return {
      cuffs,
      deck: { ...afterDraw, discardPile: [...afterDraw.discardPile, card] },
      drawn: card,
      outcome: 'discarded',
      exchangedFor: null,
      released: [],
    };
  }

  const held = [...cuffs.held, card];
  if (held.length < DUPLICATE_EXCHANGE_COST) {
    return { cuffs: { ...cuffs, held }, deck: afterDraw, drawn: card, outcome: 'held', exchangedFor: null, released: [] };
  }

  const spent = held.slice(0, DUPLICATE_EXCHANGE_COST);
  const location = chooseExchangeLocation(cuffs.locked, afterDraw);
  return {
    cuffs: { locked: without(cuffs.locked, location), held: held.slice(DUPLICATE_EXCHANGE_COST) },
    deck: { ...afterDraw, discardPile: [...afterDraw.discardPile, ...spent] },
    drawn: card,
    outcome: 'held',
    exchangedFor: location,
    released: [location],
  };
}
