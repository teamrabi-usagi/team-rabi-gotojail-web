/**
 * ver7 の画面に出す文言のうち、ビューから作れる純粋な部分(テストしやすいようにDOMから分けておく)。
 */

import { V7_BASE_OUTS, V7_OUT_TYPE_NAMES, type V7Card } from './engine.js';

export function outTypeName(art: number): string {
  return V7_OUT_TYPE_NAMES[art] ?? '?';
}

/** めくったアウトの種類(めくった順)。まだ裏の札(null)は数えない。 */
export function flippedOutNames(cards: readonly (V7Card | null)[], flipOrder: readonly number[]): string[] {
  return flipOrder.flatMap((i) => {
    const c = cards[i];
    return c !== undefined && c !== null && c.kind === 'out' ? [outTypeName(c.art)] : [];
  });
}

/** 「めくったアウト：番犬・警報」。1枚もなければ「なし」。 */
export function flippedOutsText(cards: readonly (V7Card | null)[], flipOrder: readonly number[]): string {
  return `めくったアウト：${flippedOutNames(cards, flipOrder).join('・') || 'なし'}`;
}

/** 手札のアウト枚数を、基本の4枚ともらった分に分けて書く(山が足りず配りきれなかったときは基本から減る)。 */
export function outsBreakdownText(outs: number): string {
  const base = Math.min(outs, V7_BASE_OUTS);
  return `アウト${outs}枚(基本${base}＋もらった${outs - base})`;
}
