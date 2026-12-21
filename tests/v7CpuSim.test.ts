import { describe, expect, it } from 'vitest';
import {
  advanceFromRoundEndV7,
  drawKeyV7,
  createGameStateV7,
  finishRoundIfReadyV7,
  flipCardV7,
  markRoundResultReadV7,
  passBuyV7,
  rollDieV7,
  stopV7,
  V7_TOTAL_ROUNDS,
  type GameStateV7,
  type V7PlayMode,
} from '../src/shared/v7/engine.js';
import { createV7CpuMemory, decideV7CpuAction, type V7CpuAction, type V7CpuMemory } from '../src/shared/v7/cpu.js';
import { toV7View } from '../src/shared/v7/view.js';
import type { CpuLevel } from '../src/shared/cpu/cpuPlayer.js';
import { LATEST_RULES_VERSION, type Rng } from '../src/shared/types.js';
import { RoomStore } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { seededRng } from './rng.js';

const MS_PER_ACTION = 1600;

function playV7CpuGame(levels: readonly CpuLevel[], rng: Rng, mode: V7PlayMode = 'turn'): GameStateV7 {
  const ids = levels.map((_, i) => `cpu${i}`);
  const memories = new Map<string, V7CpuMemory>(ids.map((id) => [id, createV7CpuMemory()]));
  let now = 0;
  const state = createGameStateV7(ids, rng, now, mode);
  for (let actions = 0; state.phase !== 'game_end'; actions++) {
    if (actions > 3000) throw new Error(`stalled: phase ${state.phase}, round ${state.roundNo}`);
    now += MS_PER_ACTION;
    if (state.phase === 'round_active' && state.roundEndsAt !== null && now >= state.roundEndsAt) {
      finishRoundIfReadyV7(state, now, true);
      continue;
    }
    const ready: { id: string; action: V7CpuAction }[] = [];
    ids.forEach((id, i) => {
      const action = decideV7CpuAction({ playerId: id, level: levels[i] as CpuLevel, view: toV7View(state, id), memory: memories.get(id)!, rng });
      if (action !== null) ready.push({ id, action });
    });
    if (ready.length === 0) {
      if (state.phase === 'round_end') {
        advanceFromRoundEndV7(state, rng, now);
        continue;
      }
      throw new Error(`nobody can act: phase ${state.phase}, round ${state.roundNo}`);
    }
    const { id, action } = ready[Math.floor(rng() * ready.length)]!;
    const ok = (() => {
      switch (action.type) {
        case 'flip':
          return flipCardV7(state, id, action.index, now, rng).ok;
        case 'stop':
          return stopV7(state, id, now).ok;
        case 'buyKey':
          return drawKeyV7(state, id).ok;
        case 'passBuy':
          return passBuyV7(state, id).ok;
        case 'roll':
          return rollDieV7(state, id, rng).ok;
        case 'readRoundResult':
          return markRoundResultReadV7(state, id).ok;
        case 'readyNextGame':
          return true;
      }
    })();
    if (!ok) throw new Error(`${id} tried an invalid ${action.type} in ${state.phase}`);
  }
  return state;
}

const LEVELS: readonly CpuLevel[] = ['easy', 'normal', 'hard'];

describe('ver7 CPU games run to the end', () => {
  for (const mode of ['turn', 'simultaneous'] as const) {
    for (let n = 2; n <= 6; n++) {
      it(`${n} players (${mode})`, () => {
        for (let seed = 1; seed <= 15; seed++) {
          const levels = Array.from({ length: n }, (_, i) => LEVELS[(i + seed) % 3] as CpuLevel);
          const state = playV7CpuGame(levels, seededRng(seed * 31 + n), mode);
          expect(state.phase).toBe('game_end');
          expect(state.winnerIds!.length).toBeGreaterThan(0);
          expect(state.roundNo).toBeLessThanOrEqual(V7_TOTAL_ROUNDS);
        }
      });
    }
  }

  it('normal draws one face card in the first buy phase; hard draws two', () => {
    const rng = seededRng(5);
    const state = createGameStateV7(['n', 'h', 'e'], rng, 0, 'turn');
    const levels: Record<string, CpuLevel> = { n: 'normal', h: 'hard', e: 'easy' };
    const memories = new Map<string, V7CpuMemory>(['n', 'h', 'e'].map((id) => [id, createV7CpuMemory()]));
    for (const id of ['n', 'h', 'e']) stopV7(state, id, 1);
    expect(state.phase).toBe('buy');
    while (state.phase === 'buy') {
      const id = state.buyTurnId!;
      const action = decideV7CpuAction({ playerId: id, level: levels[id]!, view: toV7View(state, id), memory: memories.get(id)!, rng });
      if (action?.type === 'buyKey') drawKeyV7(state, id);
      else if (action?.type === 'passBuy') passBuyV7(state, id);
      else throw new Error(`unexpected ${action?.type}`);
    }
    expect(state.players.n!.keysBought).toBe(1);
    expect(state.players.h!.keysBought).toBe(2);
    expect(state.players.e!.keysBought).toBeLessThanOrEqual(2);
    expect(state.players.h!.unpaid).toBe(2);
  });
});

describe('ver7 through the GameManager', () => {
  it('the host picks ver7 in the lobby and the game starts as ver7', () => {
    const store = new RoomStore();
    const created = store.createRoom('Host');
    if (!created.ok) throw new Error('create failed');
    const { room, player: host } = created.value;
    store.addCpu(room, host.id, 'normal');
    store.addCpu(room, host.id, 'hard');
    // 新しい部屋の既定は一番新しい版。
    expect(store.toPublicRoomState(room).rulesVersion).toBe(LATEST_RULES_VERSION);
    expect(LATEST_RULES_VERSION).toBe(10);
    expect(store.toPublicRoomState(room).v7Mode).toBe('turn');
    expect(store.setRulesVersion(room, host.id, 6).ok).toBe(true);
    expect(store.setRulesVersion(room, host.id, 7).ok).toBe(true);
    expect(store.setV7Mode(room, host.id, 'simultaneous').ok).toBe(true);
    expect(store.setV7Mode(room, host.id, 'turn').ok).toBe(true);

    const gm = new GameManager(seededRng(9));
    expect(gm.startGame(room, host.id).ok).toBe(true);
    expect(gm.getGame(room.code)).toBeUndefined();
    const v7 = gm.getV7Game(room.code)!;
    expect(v7.rulesVersion).toBe(7);
    expect(v7.playMode).toBe('turn');
    expect(gm.flipCardV7(room, v7.currentTurnId!, 0).ok).toBe(true);
    expect(store.setRulesVersion(room, host.id, 6).ok).toBe(false);
  });
});
