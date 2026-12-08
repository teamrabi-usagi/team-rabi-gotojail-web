/**
 * CPU同士で1ゲームを最後まで遊ばせる(テストと勝率スクリプト scripts/cpuWinRates.ts 用)。
 * サーバーのCPU駆動と同じく、各CPUには公開stateと本人視点の手札ビューだけを渡す。
 * 手番の順序はないので、行動できるCPUの中から毎回ランダムに1人を選んで動かす。
 */

import {
  advanceFromRoundEnd,
  createGameState,
  finishRoundIfReady,
  flipCard,
  markRoundResultRead,
  respondToGuardEvent,
  stop,
  submitLuckyPlacement,
} from '../src/shared/game/engine.js';
import { toPublicGameState } from '../src/shared/game/publicState.js';
import { toHandsView } from '../src/shared/game/handsView.js';
import type { GameState } from '../src/shared/game/state.js';
import { createCpuMemory, decideCpuAction, type CpuAction, type CpuLevel, type CpuMemory } from '../src/shared/cpu/cpuPlayer.js';
import type { Rng } from '../src/shared/types.js';

export interface CpuGameResult {
  readonly state: GameState;
  readonly playerIds: readonly string[];
  readonly winnerIds: readonly string[];
  readonly actions: number;
  readonly guardEvents: number;
}

const MAX_ACTIONS = 5000;
/** 1手ごとに進める時間(CPUのめくり間隔の平均くらい)。 */
const MS_PER_ACTION = 1600;

export function playCpuGame(levels: readonly CpuLevel[], rng: Rng): CpuGameResult {
  const playerIds = levels.map((_, i) => `cpu${i}`);
  const memories = new Map<string, CpuMemory>(playerIds.map((id) => [id, createCpuMemory()]));
  const levelOf = new Map<string, CpuLevel>(playerIds.map((id, i) => [id, levels[i] as CpuLevel]));
  const state = createGameState(playerIds, rng);
  let now = 0;
  let actions = 0;
  let guardEvents = 0;

  while (state.phase !== 'game_end') {
    if (actions++ > MAX_ACTIONS) {
      throw new Error(`playCpuGame(): no end after ${MAX_ACTIONS} actions (phase ${state.phase}, round ${state.roundNo})`);
    }
    now += MS_PER_ACTION;

    if (state.phase === 'round_active' && state.roundEndsAt !== null && now >= state.roundEndsAt) {
      finishRoundIfReady(state, now, true);
      continue;
    }

    const publicState = toPublicGameState(state);
    const ready: { id: string; action: CpuAction }[] = [];
    for (const id of playerIds) {
      const action = decideCpuAction({
        playerId: id,
        level: levelOf.get(id) as CpuLevel,
        publicState,
        handsView: toHandsView(state, id),
        memory: memories.get(id) as CpuMemory,
        rng,
      });
      if (action !== null) ready.push({ id, action });
    }

    if (ready.length === 0) {
      // 全員が「読んだ」を押したので次へ(サーバーではGameManagerがやること)。
      if (state.phase === 'round_end') {
        advanceFromRoundEnd(state, rng);
        continue;
      }
      throw new Error(`playCpuGame(): stalled (phase ${state.phase}, round ${state.roundNo})`);
    }

    const { id, action } = ready[Math.floor(rng() * ready.length)] as { id: string; action: CpuAction };
    const ok = apply(state, id, action, rng, now);
    if (!ok) {
      throw new Error(`playCpuGame(): ${id} tried an invalid ${action.type} (phase ${state.phase})`);
    }
    if (action.type === 'answerGuard') guardEvents++;
  }

  return { state, playerIds, winnerIds: state.winnerIds ?? [], actions, guardEvents };
}

function apply(state: GameState, id: string, action: CpuAction, rng: Rng, now: number): boolean {
  switch (action.type) {
    case 'placeLucky':
      return submitLuckyPlacement(state, id, action.position, now).ok;
    case 'flip':
      return flipCard(state, id, rng, now).ok;
    case 'stop':
      return stop(state, id, now).ok;
    case 'answerGuard':
      return respondToGuardEvent(state, id, action.count, now).ok;
    case 'readRoundResult':
      return markRoundResultRead(state, id).ok;
    case 'readyNextGame':
      return true;
  }
}
