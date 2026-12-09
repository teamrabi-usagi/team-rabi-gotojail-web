/**
 * ver7 の画面に出す文言のうち、ビューから作れる純粋な部分(テストしやすいようにDOMから分けておく)。
 */

import { V7_OUTS_TO_BUST, type V7Composition } from './engine.js';

/** 「アウト 1/3」(めくったアウトの合計。2アウトは2つ)。 */
export function outsProgressText(outs: number): string {
  return `アウト ${outs}/${V7_OUTS_TO_BUST}`;
}

/** 手札のアウトの内訳。「アウト4枚」「アウト4枚(うち2アウト1枚)」。 */
export function outsBreakdownText(composition: Pick<V7Composition, 'outs' | 'doubleOuts'>): string {
  const { outs, doubleOuts } = composition;
  return doubleOuts > 0 ? `アウト${outs}枚(うち2アウト${doubleOuts}枚)` : `アウト${outs}枚`;
}

/** 手札の内訳。「減刑1・2・3年 / 看守1枚 / アウト4枚(うち2アウト1枚)」。 */
export function compositionText(composition: V7Composition): string {
  return `減刑${composition.reliefYears.join('・')}年 / 看守${composition.guards}枚 / ${outsBreakdownText(composition)}`;
}
