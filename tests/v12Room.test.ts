import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientToServerEvents, ServerToClientEvents } from '../src/shared/types.js';
import type { V12View } from '../src/shared/v12/view.js';
import { RoomStore } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { registerSocketHandlers } from '../src/server/socket/handlers.js';
import { startCpuDriver } from '../src/server/game/cpuDriver.js';
import { MemoryRoomRepository } from '../src/server/persistence/memoryRoomRepository.js';
import { seededRng } from './rng.js';

describe('server: a ver12 game with 1 human + 2 CPUs over sockets', () => {
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  it('can be chosen in the lobby; plays to the result screen, hides the own hand and saves the ver12 game', async () => {
    const store = new RoomStore();
    const gameManager = new GameManager(seededRng(12));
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
    const ended = new Promise<V12View>((resolve) => {
      client.on('v12:view', (v) => {
        const mine = v.players.find((p) => p.playerId === me)!;
        const inRound = v.phase === 'secret' || v.phase === 'round_active' || v.phase === 'guard';
        if (inRound && mine.status === 'active') {
          expect(mine.hand).toBeNull();
          expect(v.players.filter((p) => p.playerId !== me).every((p) => p.hand !== null && p.secret === null)).toBe(true);
        }
        const firstDeck = (['light', 'normal', 'heavy'] as const).find((d) => v.deckCounts[d] > 0) ?? null;
        if (v.phase === 'game_end') resolve(v);
        else if (v.phase === 'secret' && !mine.secretTaken) client.emit('v12:secret', { deck: 'light' });
        else if (v.phase === 'guard' && v.guard !== null && v.guard.eligibleIds.includes(me) && !v.guard.doneIds.includes(me)) {
          if (v.guard.kind === 'add') client.emit('v12:guardAdd', { deck: null });
          else if (v.guard.kind === 'swap') client.emit('v12:guardSwap', { deck: firstDeck });
          else client.emit('v12:guardEscape', { guess: null });
        } else if (v.challengerId === me) client.emit('v12:challenge', { guess: [1, 7] });
        else if (v.turnPlayerId === me) {
          if (v.pendingCard !== null) {
            const to = v.safeGiveTargets[0];
            if (to !== undefined) client.emit('v12:place', { toId: to });
            else client.emit('v12:discard');
          } else if (mine.field.length + mine.tokens < 2 && firstDeck !== null) client.emit('v12:draw', { deck: firstDeck });
          else client.emit('v12:stop');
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
        if (r.players.length === 3 && r.rulesVersion === 12) resolve();
      });
    });
    client.emit('room:setRules', { version: 12 });
    client.emit('room:addCpu', { level: 'hard' });
    client.emit('room:addCpu', { level: 'easy' });
    await ready;

    client.emit('game:start');
    const final = await ended;
    expect(final.winnerIds!.length).toBeGreaterThan(0);
    expect(final.players.every((p) => p.roundScores.length === 3)).toBe(true);
    const saved = await repository.load(code);
    expect(saved?.v12Game?.phase).toBe('game_end');
    expect(saved?.room.rulesVersion).toBe(12);
  }, 20000);
});
