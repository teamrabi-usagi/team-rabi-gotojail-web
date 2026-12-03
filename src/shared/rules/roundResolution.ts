/**
 * ラウンド終了時の順位付けと、受け取る刑期トークンの計算(純粋関数)。
 * 典拠: docs/RULE_SPEC.md §9。
 *
 * 生存者は「残りのセーフ枚数」が少ない順に順位を付ける(同数は同順位で次を飛ばす: 1,1,3)。
 * r位は (r−1)×倍率 枚、爆発した人は (人数−1)×倍率 枚を受け取る。倍率は最終ラウンドだけ3、それ以外は1。
 * ボムの中に差し込まれたチャンス(ボム扱い)を手札に持ったまま生き残った人は、さらに1枚返せる(倍率はかけない)。
 */

import { remainingSafeCount, type PlayerRoundProgress } from './flip.js';

/** ボム扱いのチャンスを抱えたまま生き残ったときに返せる枚数(最終ラウンドでも倍率はかけない)。 */
export const BOMB_CHANCE_SURVIVAL_RETURN = 1;

export const TOTAL_ROUNDS = 4;
export const FINAL_ROUND_MULTIPLIER = 3;

export function roundMultiplier(roundNo: number): number {
  return roundNo >= TOTAL_ROUNDS ? FINAL_ROUND_MULTIPLIER : 1;
}

export interface RoundPlayerInput {
  readonly playerId: string;
  readonly progress: PlayerRoundProgress;
}

export interface RoundPlayerResult {
  readonly playerId: string;
  readonly busted: boolean;
  /** 生存者の順位(1始まり、同数は同順位)。爆発した人はnull。 */
  readonly rank: number | null;
  /** 残りのセーフ枚数(爆発した人も参考値として数える)。 */
  readonly remainingSafe: number;
  /** このラウンドで受け取る刑期トークンの枚数。 */
  readonly received: number;
  /** ボム扱いのチャンスを抱えたまま生き残ったので返せる枚数(0か1)。手元の枚数による0floorは呼び出し側で行う。 */
  readonly bombChanceReturn: number;
}

/** 少ない順の競技順位(1,1,3)。valuesと同じ並びで返す。 */
export function competitionRanks(values: readonly number[]): number[] {
  return values.map((v) => 1 + values.filter((other) => other < v).length);
}

/** inputsは座席順。返り値も同じ並び。 */
export function resolveRound(inputs: readonly RoundPlayerInput[], roundNo: number): RoundPlayerResult[] {
  const n = inputs.length;
  const multiplier = roundMultiplier(roundNo);
  const survivors = inputs.filter((p) => !p.progress.busted);
  const ranks = competitionRanks(survivors.map((p) => remainingSafeCount(p.progress)));
  const rankById = new Map(survivors.map((p, i) => [p.playerId, ranks[i] as number]));

  return inputs.map((p) => {
    const rank = rankById.get(p.playerId) ?? null;
    return {
      playerId: p.playerId,
      busted: p.progress.busted,
      rank,
      remainingSafe: remainingSafeCount(p.progress),
      received: (rank === null ? n - 1 : rank - 1) * multiplier,
      bombChanceReturn: rank !== null && p.progress.hand.some((c) => c.kind === 'lucky' && c.chanceRole === 'bomb') ? BOMB_CHANCE_SURVIVAL_RETURN : 0,
    };
  });
}

export interface FinalStandingInput {
  readonly playerId: string;
  readonly sentence: number;
  /** 最終ラウンドで受け取った枚数(タイブレーク用)。 */
  readonly finalRoundReceived: number;
}

/** 刑期が少ない順、同じなら最終ラウンドで受け取った枚数が少ない順の順位(1,1,3)。 */
export function finalStandingRanks(inputs: readonly FinalStandingInput[]): number[] {
  return inputs.map(
    (p) =>
      1 +
      inputs.filter(
        (o) => o.sentence < p.sentence || (o.sentence === p.sentence && o.finalRoundReceived < p.finalRoundReceived),
      ).length,
  );
}

/** 勝者(同時優勝あり)。 */
export function decideWinners(inputs: readonly FinalStandingInput[]): string[] {
  const ranks = finalStandingRanks(inputs);
  return inputs.filter((_, i) => ranks[i] === 1).map((p) => p.playerId);
}
