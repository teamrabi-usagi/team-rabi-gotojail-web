/**
 * ver7 の画面に出す文言のうち、ビューから作れる純粋な部分(テストしやすいようにDOMから分けておく)。
 */

import { V7_GIFT_YEARS, V7_GUARD_BONUS, V7_OUTS_TO_BUST, type V7Composition, type V7GuardEventKind, type V7GuardEventRecord } from './engine.js';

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

/** 看守イベントの名前と短い説明(カード絵・ジャッジ・ルール説明で使う)。 */
export const GUARD_EVENT_LABELS: Readonly<Record<V7GuardEventKind, { readonly name: string; readonly description: string }>> = {
  patrol: { name: '見回り', description: `次の1枚を必ずめくる。減刑なら+${V7_GUARD_BONUS}年、アウトなら普通にアウト` },
  gift: { name: '差し入れ', description: `刑期をその場で${V7_GIFT_YEARS}年減らす(アウトになっても消えない)` },
  inspection: { name: '抜き打ち検査', description: 'ここまでの仮の減刑を確定(アウトになっても消えない)' },
  doze: { name: '居眠り', description: 'このラウンドで次にめくるアウトを1つ少なく数える' },
  lockdown: { name: '厳戒態勢', description: 'このラウンドで次にめくるアウトを1つ多く数える' },
  amnesty: { name: '恩赦のうわさ', description: 'セーフ出目カードを無料で1枚引く(手錠が外れていたら何もなし)' },
};

/** 今効いている看守イベントの効果(席に出す)。なければ空。 */
export function activeGuardEffectsText(p: {
  readonly status: string;
  readonly forcedFlip: boolean;
  readonly outModifier: number;
  readonly locked: number;
  readonly gift: number;
}): string[] {
  const effects: string[] = [];
  if (p.status === 'playing' && p.forcedFlip) effects.push('👮見回り中(次の1枚を必ずめくる)');
  if (p.outModifier < 0) effects.push(`😴居眠り中(次のアウトを${-p.outModifier}つ少なく数える)`);
  if (p.outModifier > 0) effects.push(`🚨厳戒態勢(次のアウトを${p.outModifier}つ多く数える)`);
  if (p.locked > 0) effects.push(`🔍確定済みの減刑 ${p.locked}年`);
  if (p.gift > 0) effects.push(`🍱差し入れで刑期 −${p.gift}年`);
  return effects;
}

/** 引いた看守イベントの結果の一言(全員に見せる)。 */
export function guardEventResultText(e: V7GuardEventRecord): string {
  switch (e.kind) {
    case 'patrol':
      return '次の1枚を必ずめくる!';
    case 'gift':
      return e.years > 0 ? `刑期 −${e.years}年(確定)` : '刑期はもう0年なので変わらない';
    case 'inspection':
      return e.years > 0 ? `仮の減刑${e.years}年が確定!` : '確定させる仮の減刑がなかった';
    case 'doze':
      return '次のアウトを1つ少なく数える';
    case 'lockdown':
      return '次のアウトを1つ多く数える';
    case 'amnesty': {
      const d = e.faceDraw;
      if (d === null) return '手錠が外れているか山札がないので、何も起きない';
      return d.got !== null ? `出目カード ${d.got} がOKの目に!(無料)` : `引いた ${d.drawn.join('・')} はもう持っていた(ムダ)`;
    }
  }
}
