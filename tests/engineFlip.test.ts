import { describe, expect, it } from 'vitest';
import { advanceFromRoundEnd, createGameState, flipCard, respondToGuardEvent, stop, submitLuckyPlacement } from '../src/shared/game/engine.js';
import { forcedPosition } from '../src/shared/rules/luckyPlacement.js';
import { remainingSafeCount } from '../src/shared/rules/flip.js';
import { seededRng } from './rng.js';
import { card, chance } from './cardHelpers.js';
import type { Card } from '../src/shared/types.js';
import { STARTING_SENTENCE } from '../src/shared/game/state.js';

function makePlayerIds(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `p${i}`);
}

/**
 * ラッキーカードは(強制位置でない限り)末尾(position 7)に挿入する。こうすることで
 * hand[0]は常にmainSeven[0](自然な先頭の安全側カード)を反映し、テストで検証しやすくなる。
 */
function startActiveGame(n: number, seed: number) {
  const ids = makePlayerIds(n);
  const state = createGameState(ids, seededRng(seed));
  for (const id of ids) {
    const owner = state.players[id]!;
    const n2 = ids.length;
    const recipientSeat = (owner.seat + 1) % n2;
    const recipientId = state.playerOrder[recipientSeat] as string;
    const recipient = state.players[recipientId]!;
    const forced = forcedPosition(recipient.mainSeven);
    submitLuckyPlacement(state, id, forced ?? 7, 0);
  }
  expect(state.phase).toBe('round_active');
  return { ids, state };
}

/** 脱落するまで(または手札を使い切るまで)めくり続ける。 */
function flipUntilBustOrExhausted(state: ReturnType<typeof createGameState>, playerId: string, rng: ReturnType<typeof seededRng>) {
  for (let i = 0; i < 10; i++) {
    const result = flipCard(state, playerId, rng, i);
    if (!result.ok || result.outcome === 'bomb') {
      return result;
    }
  }
  throw new Error('flipUntilBustOrExhausted(): did not bust within 10 flips');
}

describe('flipCard', () => {
  it('rejects flipping outside round_active', () => {
    const ids = makePlayerIds(2);
    const state = createGameState(ids, seededRng(1));
    // still round_setup (nobody placed yet)
    const result = flipCard(state, ids[0] as string, seededRng(2), 0);
    expect(result.ok).toBe(false);
  });

  it('rejects flipping for a nonexistent player', () => {
    const { state } = startActiveGame(2, 3);
    const result = flipCard(state, 'ghost', seededRng(4), 0);
    expect(result.ok).toBe(false);
  });

  it('a safe flip returns outcome=safe and advances flippedCount', () => {
    const { ids, state } = startActiveGame(2, 5);
    const player = state.players[ids[0] as string]!;
    const kind = player.hand![0]!.kind;

    const result = flipCard(state, ids[0] as string, seededRng(6), 0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    if (kind === 'bomb') {
      expect(result.outcome).toBe('bomb');
      expect(player.progress?.busted).toBe(true);
    } else {
      expect(result.outcome).toBe('safe');
      expect(player.progress?.flippedCount).toBe(1);
    }
  });

  it('rejects flipping after bust', () => {
    const { ids, state } = startActiveGame(2, 5);
    const player = state.players[ids[0] as string]!;

    const busted = flipUntilBustOrExhausted(state, ids[0] as string, seededRng(999));
    expect(busted.ok).toBe(true);
    if (busted.ok) {
      expect(busted.outcome).toBe('bomb');
    }
    expect(player.progress?.busted).toBe(true);

    const second = flipCard(state, ids[0] as string, seededRng(1000), 10);
    expect(second.ok).toBe(false);
  });
});

describe('stop', () => {
  it('marks the player as stopped and rejects further flips', () => {
    const { ids, state } = startActiveGame(3, 10);
    const result = stop(state, ids[0] as string, 0);
    expect(result.ok).toBe(true);
    expect(state.players[ids[0] as string]?.progress?.stopped).toBe(true);

    const flipAfterStop = flipCard(state, ids[0] as string, seededRng(12), 0);
    expect(flipAfterStop.ok).toBe(false);
  });

  it('rejects stopping for a nonexistent player', () => {
    const { state } = startActiveGame(2, 13);
    const result = stop(state, 'ghost', 0);
    expect(result.ok).toBe(false);
  });
});

describe('round auto-resolution (all players done)', () => {
  it('resolves the round once every player has busted or stopped, waits on the result, then advances roundNo', () => {
    const { ids, state } = startActiveGame(2, 20);

    // stop both players immediately -> round should auto-resolve
    const r1 = stop(state, ids[0] as string, 1000);
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.roundSummary).toBeNull(); // not everyone done yet
    }

    const r2 = stop(state, ids[1] as string, 2000);
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.roundSummary).not.toBeNull();
      expect(r2.roundSummary?.roundNo).toBe(1);
      expect(r2.roundSummary?.timedOut).toBe(false);
    }

    // 結果の確認待ち: 次のラウンドはまだ配らず、砂時計も止まっている。
    expect(state.roundNo).toBe(1);
    expect(state.phase).toBe('round_end');
    expect(state.lastRoundSummary?.roundNo).toBe(1);
    expect(state.roundEndsAt).toBeNull();

    expect(advanceFromRoundEnd(state, seededRng(21)).ok).toBe(true);
    expect(state.roundNo).toBe(2);
    expect(state.phase).toBe('round_setup');
    expect(state.lastRoundSummary).toBeNull();
  });

  it('carries the remaining timer seconds forward when the round ends early (not by timeout)', () => {
    const { ids, state } = startActiveGame(2, 23);
    const roundStartedAt = state.roundEndsAt! - state.roundTimerSeconds * 1000;

    stop(state, ids[0] as string, roundStartedAt + 1000);
    const result = stop(state, ids[1] as string, roundStartedAt + 1000);
    expect(result.ok).toBe(true);
    if (result.ok) {
      // ended 1 second (1000ms) into a 300s round -> ~299s should carry over
      expect(result.roundSummary?.timerCarrySeconds).toBe(299);
    }
  });
});

describe('game end after TOTAL_ROUNDS', () => {
  it('sets phase=game_end and winnerIds after the 4th round resolves', () => {
    const { ids, state } = startActiveGame(2, 30);

    for (let round = 1; round <= 4; round++) {
      // stop both players immediately each round to move things along quickly
      stop(state, ids[0] as string, round * 10000);
      const result = stop(state, ids[1] as string, round * 10000);
      expect(state.phase).toBe('round_end');
      expect(state.winnerIds).toBeNull();
      advanceFromRoundEnd(state, seededRng(200 + round));

      if (round < 4) {
        expect(state.phase).toBe('round_setup');
        // place lucky cards again for the next round
        for (const id of ids) {
          submitLuckyPlacement(state, id, 0, round * 10000 + 1);
        }
      } else {
        expect(result.ok).toBe(true);
        expect(state.phase).toBe('game_end');
        expect(state.winnerIds).not.toBeNull();
        expect(state.winnerIds?.length).toBeGreaterThan(0);
      }
    }
  });
});

/**
 * 各座席の7枚(安全側ソート済みのもの)を差し替え、受け取り手の座席ごとにチャンスの差し込み位置を指定して round_active にする。
 * positions[i] は座席iの手札に入る位置(入れるのは座席i-1の人)。
 */
function startWithHands(sevens: readonly Card[][], positions: readonly number[]) {
  const ids = makePlayerIds(sevens.length);
  const state = createGameState(ids, seededRng(1));
  ids.forEach((id, seat) => {
    state.players[id]!.mainSeven = sevens[seat]!;
  });
  ids.forEach((id, seat) => {
    const recipientSeat = (seat + 1) % ids.length;
    expect(submitLuckyPlacement(state, id, positions[recipientSeat]!, 0).ok).toBe(true);
  });
  expect(state.phase).toBe('round_active');
  return { ids, state };
}

const SAFE3: Card[] = [card('plain', 5), card('plain', 4), card('plain', 3), card('bomb'), card('bomb'), card('bomb'), card('bomb')];

describe('ver6 settlement through the engine', () => {
  it('starts everyone at 4 sentence tokens', () => {
    const { ids, state } = startActiveGame(3, 40);
    for (const id of ids) {
      expect(state.players[id]!.sentence).toBe(STARTING_SENTENCE);
    }
    expect(STARTING_SENTENCE).toBe(4);
  });

  it('adds (rank-1) to survivors and (players-1) to the busted, and records it per round', () => {
    // 3人。差し込みは全員「ボムの直前」(position 3 = セーフ扱い)。
    const { ids, state } = startWithHands([SAFE3, SAFE3, SAFE3], [3, 3, 3]);
    const [a, b, c] = ids as [string, string, string];
    // a: 4枚(セーフ4枚)全部めくって残り0。b: 1枚めくってやめる(残り3)。c: 爆発するまでめくる。
    for (let i = 0; i < 4; i++) flipCard(state, a, seededRng(2), 10);
    flipCard(state, b, seededRng(3), 10);
    stop(state, b, 10);
    stop(state, a, 10);
    let last = flipCard(state, c, seededRng(6), 10);
    while (last.ok && last.roundSummary === null) last = flipCard(state, c, seededRng(6), 10);
    expect(last.ok).toBe(true);
    if (!last.ok) return;
    const summary = last.roundSummary!;
    expect(summary.multiplier).toBe(1);
    expect(summary.players.map((p) => [p.rank, p.remainingSafe, p.received, p.sentence])).toEqual([
      [1, 0, 0, 4],
      [2, 3, 1, 5],
      [null, 0, 2, 6],
    ]);
    expect(state.players[b]!.receivedByRound).toEqual([1]);
    expect(state.roundNo).toBe(1);
    expect(state.phase).toBe('round_end');
  });

  it('chance: the next safe flip returns 1 sentence token, never below 0', () => {
    // 座席0の手札の先頭にチャンス(position 0)。
    const { ids, state } = startWithHands([SAFE3, SAFE3], [0, 3]);
    const p0 = ids[0] as string;
    const first = flipCard(state, p0, seededRng(7), 10);
    expect(first.ok && first.chanceRole).toBe('chance');
    const second = flipCard(state, p0, seededRng(7), 10);
    expect(second.ok && second.chanceReturned).toBe(1);
    expect(state.players[p0]!.sentence).toBe(STARTING_SENTENCE - 1);

    const again = startWithHands([SAFE3, SAFE3], [0, 3]);
    const q0 = again.ids[0] as string;
    again.state.players[q0]!.sentence = 0;
    flipCard(again.state, q0, seededRng(8), 10);
    const rewarded = flipCard(again.state, q0, seededRng(8), 10);
    expect(rewarded.ok && rewarded.chanceReturned).toBe(0);
    expect(again.state.players[q0]!.sentence).toBe(0);
  });

  it('chance placed right before the bombs is just a safe card; placed among the bombs it explodes', () => {
    const { ids, state } = startWithHands([SAFE3, SAFE3], [3, 5]);
    const [p0, p1] = ids as [string, string];
    expect(state.players[p0]!.hand![3]).toEqual(chance('safe'));
    expect(state.players[p1]!.hand![5]).toEqual(chance('bomb'));
    expect(remainingSafeCount(state.players[p0]!.progress!)).toBe(4);
    expect(remainingSafeCount(state.players[p1]!.progress!)).toBe(3);

    for (let i = 0; i < 4; i++) {
      const r = flipCard(state, p0, seededRng(9), 10);
      expect(r.ok && r.outcome).toBe('safe');
      expect(r.ok && r.chanceReturned).toBe(0);
    }
  });

  it('returns 1 more token at settlement to whoever survives holding a chance placed among the bombs (floored at 0, not x3)', () => {
    // 座席1の手札のボムの中(position 5)にチャンス。座席0はボムの直前(セーフ扱い)。
    const { ids, state } = startWithHands([SAFE3, SAFE3], [3, 5]);
    const [p0, p1] = ids as [string, string];
    state.roundNo = 4;
    state.players[p1]!.sentence = 2;
    // p0: 4枚めくって残り0(1位)。p1: すぐやめる(残り3、2位で(2-1)*3=3枚受け取り、生還で1枚返す)。
    for (let i = 0; i < 4; i++) flipCard(state, p0, seededRng(1), 10);
    stop(state, p0, 10);
    const r = stop(state, p1, 10);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p1Row = r.roundSummary!.players.find((p) => p.playerId === p1)!;
    expect([p1Row.received, p1Row.bombChanceReturned, p1Row.sentence]).toEqual([3, 1, 4]);
    expect(state.players[p1]!.receivedByRound).toEqual([3]);

    // 0枚で1位(受け取り0)なら返せない。
    const again = startWithHands([SAFE3, SAFE3], [3, 5]);
    const [q0, q1] = again.ids as [string, string];
    again.state.players[q1]!.sentence = 0;
    stop(again.state, q0, 10);
    flipCard(again.state, q1, seededRng(2), 10);
    flipCard(again.state, q1, seededRng(2), 10);
    const r2 = stop(again.state, q1, 10);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    const q1Row = r2.roundSummary!.players.find((p) => p.playerId === q1)!;
    expect([q1Row.rank, q1Row.received, q1Row.bombChanceReturned, q1Row.sentence]).toEqual([1, 0, 0, 0]);
  });

  it('the final round is x3, and a sentence tie goes to the better final-round result', () => {
    const { ids, state } = startWithHands([SAFE3, SAFE3, SAFE3], [3, 3, 3]);
    const [a, b, c] = ids as [string, string, string];
    state.roundNo = 4;
    state.players[a]!.sentence = 2;
    state.players[b]!.sentence = 5;
    state.players[c]!.sentence = 1;

    // a: すぐやめる(残り4) -> 2位で(2-1)*3=3。b: 1枚めくってやめる(残り3) -> 1位で0。c: 爆発 -> (3-1)*3=6。
    stop(state, a, 10);
    flipCard(state, b, seededRng(1), 10);
    stop(state, b, 10);
    let r = flipCard(state, c, seededRng(1), 10);
    while (r.ok && r.roundSummary === null) r = flipCard(state, c, seededRng(1), 10);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.roundSummary!.multiplier).toBe(3);
    expect(r.roundSummary!.players.map((p) => [p.rank, p.received, p.sentence])).toEqual([
      [2, 3, 5],
      [1, 0, 5],
      [null, 6, 7],
    ]);
    // a と b は刑期5で並ぶが、最終ラウンドで受け取った枚数が少ない b の勝ち。結果を読んでから結果発表へ。
    expect(state.phase).toBe('round_end');
    expect(advanceFromRoundEnd(state, seededRng(1)).ok).toBe(true);
    expect(state.phase).toBe('game_end');
    expect(state.winnerIds).toEqual([b]);
  });
});

describe('guard-marked card events', () => {
  it('flipping a guard-marked card pauses the round (pendingGuardEvent set, roundEndsAt cleared) and blocks everyone from flipping/stopping', () => {
    // search for a seed (3 players, so guard cards exist) whose first-flipped card for p0 is a guard card.
    for (let seed = 0; seed < 300; seed++) {
      const { ids, state } = startActiveGame(3, seed);
      const player = state.players[ids[0] as string]!;
      if (player.hand![0]!.kind !== 'guard') {
        continue;
      }

      const result = flipCard(state, ids[0] as string, seededRng(seed + 5000), 1000);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.outcome).toBe('safe');
      expect(result.guardEvent).not.toBeNull();
      expect(state.pendingGuardEvent).not.toBeNull();
      expect(state.roundEndsAt).toBeNull();

      const targetId = result.guardEvent!.targetPlayerId;
      const nonTargetId = ids.find((id) => id !== targetId)!;

      // everyone (including the target) is blocked from flipping/stopping while pending.
      expect(flipCard(state, targetId, seededRng(1), 1001).ok).toBe(false);
      expect(stop(state, nonTargetId, 1001).ok).toBe(false);

      // only the target may respond; anyone else is rejected.
      expect(respondToGuardEvent(state, nonTargetId, 2, 1002).ok).toBe(false);

      const responded = respondToGuardEvent(state, targetId, 2, 1002);
      expect(responded.ok).toBe(true);
      if (responded.ok) {
        expect(responded.resolved.count).toBe(2);
      }
      expect(state.pendingGuardEvent).toBeNull();
      expect(state.roundEndsAt).not.toBeNull();
      return;
    }
    throw new Error('no seed produced a guard-first hand within 300 attempts; widen the search range');
  });

  it('never triggers for 2 players (no guard cards exist in the 2-player composition)', () => {
    for (let seed = 0; seed < 50; seed++) {
      const { state, ids } = startActiveGame(2, seed + 9000);
      for (const id of ids) {
        for (const c of state.players[id]!.hand!) {
          expect(c.kind).not.toBe('guard');
        }
      }
    }
  });
});
