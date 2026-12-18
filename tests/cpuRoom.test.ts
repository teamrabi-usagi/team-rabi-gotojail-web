import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientToServerEvents, PublicRoomState, ServerToClientEvents } from '../src/shared/types.js';
import type { PublicGameState } from '../src/shared/game/publicState.js';
import type { HandsView } from '../src/shared/game/handsView.js';
import { RoomStore } from '../src/server/rooms/roomStore.js';
import { GameManager } from '../src/server/game/gameManager.js';
import { registerSocketHandlers } from '../src/server/socket/handlers.js';
import { startCpuDriver } from '../src/server/game/cpuDriver.js';
import { MemoryRoomRepository } from '../src/server/persistence/memoryRoomRepository.js';
import { buildRoomSnapshot, hydrateRoomFromSnapshot } from '../src/server/persistence/roomSnapshot.js';
import { seededRng } from './rng.js';

describe('lobby: the host adds and removes CPUs', () => {
  it('only the host, only in the lobby, up to 6 players in total', () => {
    const store = new RoomStore();
    const created = store.createRoom('Host');
    if (!created.ok) throw new Error('create failed');
    const { room, player: host } = created.value;
    const joined = store.joinRoom(room.code, 'Guest');
    if (!joined.ok) throw new Error('join failed');

    expect(store.addCpu(room, joined.value.player.id, 'easy').ok).toBe(false);
    for (let i = 0; i < 4; i++) expect(store.addCpu(room, host.id, i % 2 === 0 ? 'hard' : 'normal').ok).toBe(true);
    const full = store.addCpu(room, host.id, 'easy');
    expect(full.ok ? null : full.code).toBe('ROOM_FULL');
    expect(store.joinRoom(room.code, 'Late').ok).toBe(false);

    const pub = store.toPublicRoomState(room);
    const cpus = pub.players.filter((p) => p.cpuLevel !== null);
    expect(cpus.map((p) => p.name)).toEqual(['CPU1(つよい)', 'CPU1(ふつう)', 'CPU2(つよい)', 'CPU2(ふつう)']);
    expect(cpus.every((p) => p.connected)).toBe(true);

    expect(store.removeCpu(room, joined.value.player.id, cpus[0]!.id).ok).toBe(false);
    expect(store.removeCpu(room, host.id, host.id).ok).toBe(false);
    expect(store.removeCpu(room, host.id, cpus[0]!.id).ok).toBe(true);
    expect(room.players.length).toBe(5);

    room.status = 'playing';
    expect(store.addCpu(room, host.id, 'easy').ok).toBe(false);
  });

  it('a human alone with one CPU can start; the host role never goes to a CPU; a room of only CPUs is removed', () => {
    const store = new RoomStore();
    const created = store.createRoom('Solo');
    if (!created.ok) throw new Error('create failed');
    const { room, player: host } = created.value;
    store.addCpu(room, host.id, 'normal');
    const guest = store.joinRoom(room.code, 'Guest');
    if (!guest.ok) throw new Error('join failed');

    store.leave(room, host);
    expect(room.players.find((p) => p.isHost)?.name).toBe('Guest');
    store.leave(room, guest.value.player);
    expect(store.getRoom(room.code)).toBeUndefined();

    const again = store.createRoom('Solo');
    if (!again.ok) throw new Error('create failed');
    store.addCpu(again.value.room, again.value.player.id, 'easy');
    // 既定の ver9 は3人から。2人で始められるのは ver6・ver7。
    again.value.room.rulesVersion = 7;
    const gm = new GameManager(seededRng(1));
    expect(gm.startGame(again.value.room, again.value.player.id).ok).toBe(true);
  });

  it('keeps the CPU level through a snapshot (and old snapshots without it are humans)', () => {
    const store = new RoomStore();
    const created = store.createRoom('Host');
    if (!created.ok) throw new Error('create failed');
    store.addCpu(created.value.room, created.value.player.id, 'hard');
    const snapshot = JSON.parse(JSON.stringify(buildRoomSnapshot(created.value.room, null, 0)));
    const restored = hydrateRoomFromSnapshot(snapshot.room);
    expect(restored.players.map((p) => p.cpuLevel)).toEqual([null, 'hard']);
    delete snapshot.room.players[1].cpuLevel;
    expect(hydrateRoomFromSnapshot(snapshot.room).players[1]!.cpuLevel).toBeNull();
  });
});

describe('server: CPUs play alongside a human over sockets', () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  it('1 human + 2 CPUs play a whole game; CPUs place chance cards, flip, answer the guard, and read results by themselves', async () => {
    const store = new RoomStore();
    const gameManager = new GameManager(seededRng(42));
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
    let room: PublicRoomState | null = null;
    let game: PublicGameState | null = null;
    let hands: HandsView | null = null;
    let roundsResolved = 0;

    const act = (): void => {
      if (game === null || hands === null) return;
      if (game.phase === 'round_setup' && game.pendingLuckyPlacementOwners.includes(me)) {
        client.emit('game:luckyPlacement:submit', { position: 0 });
      } else if (game.phase === 'round_active') {
        if (game.pendingGuardEvent?.targetPlayerId === me) {
          client.emit('game:guardEvent:respond', { count: 1 });
        } else if (game.pendingGuardEvent === null) {
          const own = hands.hands.find((h) => h.playerId === me);
          if (own !== undefined && own.handReady && !own.busted && !own.stopped && own.flippedCount < own.cardCount) {
            client.emit(own.flippedCount < 2 ? 'game:flip' : 'game:stop');
          }
        }
      } else if (game.phase === 'round_end' && !game.roundResultReadyIds.includes(me)) {
        client.emit('game:roundResult:read');
      }
    };

    const ended = new Promise<readonly string[]>((resolve) => {
      client.on('game:ended', (p) => resolve(p.winnerIds));
    });
    client.on('room:state', (r) => {
      room = r;
    });
    client.on('game:state', (s) => {
      game = s;
      act();
    });
    client.on('game:handsView', (h) => {
      hands = h;
      act();
    });
    client.on('game:round:resolved', () => {
      roundsResolved++;
    });

    const joined = new Promise<void>((resolve) => client.once('room:joined', (p) => {
      me = p.self.playerId;
      resolve();
    }));
    client.emit('room:create', { name: 'Human' });
    await joined;
    client.emit('room:setRules', { version: 6 });
    const twoCpus = new Promise<void>((resolve) => {
      client.on('room:state', (r) => {
        if (r.players.length === 3) resolve();
      });
    });
    client.emit('room:addCpu', { level: 'hard' });
    client.emit('room:addCpu', { level: 'easy' });
    await twoCpus;
    expect((room as PublicRoomState | null)?.players.filter((p) => p.cpuLevel !== null).length).toBe(2);

    client.emit('game:start');
    const winners = await ended;
    expect(winners.length).toBeGreaterThan(0);
    expect(roundsResolved).toBe(4);

    // 結果発表でCPUは自分で「次のゲームへ」を押している。人間が押せば次のゲームが始まる。
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(game!.nextGameReadyIds.length).toBe(2);
    const nextGame = new Promise<void>((resolve) => {
      client.on('game:state', (s) => {
        if (s.phase === 'round_setup' && s.roundNo === 1) resolve();
      });
    });
    client.emit('game:nextGame:ready');
    await nextGame;
  }, 20000);
});
