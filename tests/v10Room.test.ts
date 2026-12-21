import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientToServerEvents, ServerToClientEvents } from '../src/shared/types.js';
import type { V10View } from '../src/shared/v10/view.js';
import { RoomStore } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { registerSocketHandlers } from '../src/server/socket/handlers.js';
import { startCpuDriver } from '../src/server/game/cpuDriver.js';
import { MemoryRoomRepository } from '../src/server/persistence/memoryRoomRepository.js';
import { seededRng } from './rng.js';

describe('server: a ver10 game with 1 human + 2 CPUs over sockets', () => {
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  it('can be chosen in the lobby; plays to the result screen, hides the own hand and saves the ver10 game', async () => {
    const store = new RoomStore();
    const gameManager = new GameManager(seededRng(10));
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
    const ended = new Promise<V10View>((resolve) => {
      client.on('v10:view', (v) => {
        const mine = v.players.find((p) => p.playerId === me)!;
        if (v.phase === 'round_active') {
          expect(mine.hand).toBeNull();
          expect(v.players.filter((p) => p.playerId !== me).every((p) => p.hand !== null)).toBe(true);
        }
        if (v.phase === 'game_end') resolve(v);
        else if (v.challengerId === me) client.emit('v10:challenge', { guess: [1, 2, 3] });
        else if (v.turnPlayerId === me) {
          const target = v.players.find((p) => p.playerId !== me && p.status === 'active');
          if (mine.kept.length < 1 && target !== undefined) client.emit('v10:draw', { targetId: target.playerId, index: 0 });
          else client.emit('v10:stop');
        } else if (v.phase === 'round_end' && !v.roundResultReadyIds.includes(me)) {
          client.emit('game:roundResult:read');
        }
      });
    });

    const joined = new Promise<void>((resolve) =>
      client.once('room:joined', (p) => {
        me = p.self.playerId;
        code = p.room.code;
        resolve();
      }),
    );
    client.emit('room:create', { name: 'Human' });
    await joined;
    const ready = new Promise<void>((resolve) => {
      client.on('room:state', (r) => {
        if (r.players.length === 3 && r.rulesVersion === 10) resolve();
      });
    });
    client.emit('room:setRules', { version: 10 });
    client.emit('room:addCpu', { level: 'hard' });
    client.emit('room:addCpu', { level: 'easy' });
    await ready;

    client.emit('game:start');
    const final = await ended;
    expect(final.winnerIds!.length).toBeGreaterThan(0);
    expect(final.players.every((p) => p.roundScores.length === 3)).toBe(true);
    const saved = await repository.load(code);
    expect(saved?.v10Game?.phase).toBe('game_end');
    expect(saved?.room.rulesVersion).toBe(10);
  }, 20000);
});
