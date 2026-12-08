/**
 * CPUの強さ別の勝率を出す(npx tsx scripts/cpuWinRates.ts [ゲーム数])。
 * 各人数で「よわい・ふつう・つよい」をなるべく同じ数ずつ同じ卓に座らせ、座席はゲームごとにシャッフルする
 * (チャンスは右隣の人の手札に入れるので、誰の隣に座るかで有利不利が大きく変わるため)。同時優勝は等分して数える。
 */

import { CPU_LEVELS, type CpuLevel } from '../src/shared/cpu/cpuPlayer.js';
import { playCpuGame } from '../tests/cpuSim.js';
import { seededRng } from '../tests/rng.js';
import { shuffle } from '../src/shared/rules/deck.js';

const games = Number(process.argv[2] ?? 100);

for (const n of [2, 3, 4, 5, 6]) {
  const wins: Record<CpuLevel, number> = { easy: 0, normal: 0, hard: 0 };
  const seats: Record<CpuLevel, number> = { easy: 0, normal: 0, hard: 0 };
  for (let g = 0; g < games; g++) {
    const rng = seededRng(n * 100000 + g);
    const levels = shuffle(
      Array.from({ length: n }, (_, i) => CPU_LEVELS[(i + g) % 3] as CpuLevel),
      rng,
    );
    const result = playCpuGame(levels, rng);
    levels.forEach((level) => seats[level]++);
    for (const id of result.winnerIds) {
      const level = levels[result.playerIds.indexOf(id)] as CpuLevel;
      wins[level] += 1 / result.winnerIds.length;
    }
  }
  // 1席あたりの勝率(人数が違っても比べられるよう、その強さの席数で割る)。
  const perSeat = CPU_LEVELS.map((l) => `${l} ${((wins[l] / Math.max(1, seats[l])) * 100).toFixed(1)}%`).join(' / ');
  const share = CPU_LEVELS.map((l) => `${l} ${((wins[l] / games) * 100).toFixed(1)}%`).join(' / ');
  console.log(`${n}人 x${games}: 1席あたりの勝率 ${perSeat}  (全勝利に占める割合 ${share}, 均等なら ${(100 / n).toFixed(1)}%/席)`);
}

// 2つの強さだけの卓(半々、座席シャッフル)で、上の強さが勝つ割合。
for (const [a, b] of [['hard', 'normal'], ['normal', 'easy'], ['hard', 'easy']] as const) {
  const line: string[] = [];
  for (const n of [2, 4, 6]) {
    let winsA = 0;
    let winsB = 0;
    for (let g = 0; g < games; g++) {
      const rng = seededRng(7_000_000 + n * 1000 + g);
      const levels = shuffle(
        Array.from({ length: n }, (_, i) => ((i + g) % 2 === 0 ? a : b) as CpuLevel),
        rng,
      );
      const result = playCpuGame(levels, rng);
      for (const id of result.winnerIds) {
        if (levels[result.playerIds.indexOf(id)] === a) winsA += 1 / result.winnerIds.length;
        else winsB += 1 / result.winnerIds.length;
      }
    }
    line.push(`${n}人 ${((winsA / (winsA + winsB)) * 100).toFixed(1)}%`);
  }
  console.log(`${a} vs ${b}: ${a}側が勝つ割合 ${line.join(' / ')}`);
}
