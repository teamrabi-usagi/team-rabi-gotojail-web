import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientToServerEvents, ServerToClientEvents } from '../src/shared/types.js';
import type { V9View } from '../src/shared/v9/view.js';
import { RoomStore } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { registerSocketHandlers } from '../src/server/socket/handlers.js';
import { startCpuDriver } from '../src/server/game/cpuDriver.js';
import { MemoryRoomRepository } from '../src/server/persistence/memoryRoomRepository.js';
import { seededRng } from './rng.js';

describe('server: a ver9 game with 1 human + 2 CPUs over sockets', () => {
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  it('can be chosen in the lobby; plays to the result screen and saves the ver9 game', async () => {
    const store = new RoomStore();
    const gameManager = new GameManager(seededRng(9));
    const repository = new MemoryRoomRepository();
    const httpServer = createServer();
    const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer);
    registerSocketHandlers(io, store, gameManager, repository);
    const stopDriver = startCpuDriver(io, store, gameManager, repository, { tickMs: 5, delayMs: () => 0 });
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const { port } = httpServer.address() as AddressInfo;
    const client: ClientSocket<ServerToClientEvents, ClientToServerEvents> = ioClient(`http://localhost:${port}`);
    cleanup = async () => {
      stopDriver();
      client.disconnect();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    };

    let me = '';
    let code = '';
    let traps = 0;
    const ended = new Promise<V9View>((resolve) => {
      client.on('v9:view', (v) => {
        // 他人の手札は見えない。
        expect(v.myHand.length).toBeLessThanOrEqual(2);
        if (v.phase === 'game_end') resolve(v);
        else if (v.phase === 'round_active' && v.myChoice === null && v.myHand.length > 0) {
          const mode = v.canTrap && traps < 1 ? 'trap' : 'face';
          if (mode === 'trap') traps++;
          client.emit('v9:play', { index: 0, mode });
        } else if (v.phase === 'round_end' && !v.roundResultReadyIds.includes(me)) {
          traps = 0;
          client.emit('game:roundResult:read');
        }
      });
    });

    const joined = new Promise<void>((resolve) =>
      client.once('room:joined', (p) => {
        me = p.self.playerId;
        code = p.room.code;
        expect(p.room.rulesVersion).toBe(12); // 新しい部屋の既定は一番新しい版
        resolve();
      }),
    );
    client.emit('room:create', { name: 'Human' });
    await joined;
    const ready = new Promise<void>((resolve) => {
      client.on('room:state', (r) => {
        if (r.players.length === 3 && r.rulesVersion === 9) resolve();
      });
    });
    client.emit('room:setRules', { version: 9 });
    client.emit('room:addCpu', { level: 'hard' });
    client.emit('room:addCpu', { level: 'normal' });
    await ready;

    client.emit('game:start');
    const final = await ended;
    expect(final.winnerIds!.length).toBeGreaterThan(0);
    expect(final.players.every((p) => p.roundScores.length === 3)).toBe(true);
    const saved = await repository.load(code);
    expect(saved?.v9Game?.phase).toBe('game_end');
    expect(saved?.room.rulesVersion).toBe(9);
  }, 20000);

  it('refuses to start ver9 with 2 players', () => {
    const store = new RoomStore();
    const gameManager = new GameManager(seededRng(1));
    const created = store.createRoom('Host');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const room = created.value.room;
    room.rulesVersion = 9;
    store.addCpu(room, created.value.player.id, 'easy');
    const r = gameManager.startGame(room, created.value.player.id);
    expect(r.ok).toBe(false);
  });
});
