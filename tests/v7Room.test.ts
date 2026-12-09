import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientToServerEvents, ServerToClientEvents } from '../src/shared/types.js';
import type { V7View } from '../src/shared/v7/view.js';
import { RoomStore } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { registerSocketHandlers } from '../src/server/socket/handlers.js';
import { startCpuDriver } from '../src/server/game/cpuDriver.js';
import { MemoryRoomRepository } from '../src/server/persistence/memoryRoomRepository.js';
import { buildRoomSnapshot } from '../src/server/persistence/roomSnapshot.js';
import { seededRng } from './rng.js';

describe('server: a ver7 game with 1 human + 2 CPUs over sockets', () => {
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  it('plays to the result screen; CPUs flip, roll and read by themselves; next game starts as ver7', async () => {
    const store = new RoomStore();
    const gameManager = new GameManager(seededRng(7));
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
    let view: V7View | null = null;
    const act = (): void => {
      if (view === null) return;
      const self = view.players.find((p) => p.playerId === me)!;
      if (view.phase === 'round_active' && self.status === 'playing') {
        const hidden = self.cards.findIndex((c) => c.hidden);
        if (self.forcedFlip || self.pending === 0) client.emit('v7:flip', { index: hidden });
        else client.emit('v7:stop');
      } else if (view.phase === 'buy' && view.buyTurnId === me) {
        if (self.keysBought === 0) client.emit('v7:buyKey');
        else client.emit('v7:passBuy');
      } else if (view.phase === 'dice' && self.cuffed && !self.rolled) {
        client.emit('v7:roll');
      } else if (view.phase === 'round_end' && !view.roundResultReadyIds.includes(me)) {
        client.emit('game:roundResult:read');
      }
    };
    const ended = new Promise<V7View>((resolve) => {
      client.on('v7:view', (v) => {
        view = v;
        // 他人の未めくり札は見えるが、自分の未めくり札は見えない。
        const self = v.players.find((p) => p.playerId === me)!;
        expect(self.cards.every((c) => c.hidden || c.flipped)).toBe(true);
        expect(v.players.filter((p) => p.playerId !== me).every((p) => p.cards.every((c) => !c.hidden))).toBe(true);
        if (v.phase === 'game_end') resolve(v);
        act();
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
        if (r.players.length === 3 && r.rulesVersion === 7) resolve();
      });
    });
    client.emit('room:setRules', { version: 7 });
    client.emit('room:addCpu', { level: 'hard' });
    client.emit('room:addCpu', { level: 'easy' });
    await ready;

    client.emit('game:start');
    const final = await ended;
    expect(final.winnerIds!.length).toBeGreaterThan(0);
    expect(gameManager.getGame(code)).toBeUndefined();

    const saved = await repository.load(code);
    expect(saved?.v7Game?.phase).toBe('game_end');
    expect(saved?.room.rulesVersion).toBe(7);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view!.nextGameReadyIds.length).toBe(2);
    const next = new Promise<void>((resolve) => {
      client.on('v7:view', (v) => {
        if (v.phase === 'round_active' && v.roundNo === 1) resolve();
      });
    });
    client.emit('game:nextGame:ready');
    await next;
    expect(buildRoomSnapshot(store.getRoom(code)!, null, 0).room.rulesVersion).toBe(7);
  }, 20000);
});
