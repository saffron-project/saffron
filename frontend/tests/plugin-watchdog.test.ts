import { expect, it } from 'vitest';
import {
  createWatchdogState,
  watchdogPong,
  watchdogTick,
} from '../src/plugin-host/watchdog';

function harness(now = 0) {
  const state = createWatchdogState(now),
    pings: number[] = [];
  let failures = 0;
  return {
    state,
    pings,
    failures: () => failures,
    tick: (time: number) =>
      watchdogTick(
        state,
        time,
        (n) => pings.push(n),
        () => failures++,
      ),
  };
}

it('fails a worker after five unanswered probes', () => {
  const w = harness();
  for (const time of [1000, 2000, 3000, 4000, 5000]) w.tick(time);
  expect(w.pings).toEqual([1, 2, 3, 4, 5]);
  expect(w.failures()).toBe(0);
  w.tick(6000);
  expect(w.failures()).toBe(1);
  expect(w.pings).toHaveLength(5);
});

it('treats a long watchdog gap as host inactivity and probes again', () => {
  const w = harness();
  for (const time of [1000, 2000, 3000, 4000, 5000]) w.tick(time);
  w.tick(10000);
  expect(w.failures()).toBe(0);
  expect(w.pings).toEqual([1, 2, 3, 4, 5, 6]);
  for (const time of [11000, 12000, 13000, 14000]) w.tick(time);
  expect(w.failures()).toBe(0);
  w.tick(15000);
  expect(w.failures()).toBe(1);
});

it('does not count coalesced catch-up ticks as response opportunities', () => {
  const w = harness();
  w.tick(1000);
  w.tick(10000);
  expect(w.pings).toEqual([1, 2]);
  w.tick(10050);
  w.tick(10100);
  expect(w.pings).toEqual([1, 2]);
  w.tick(11000);
  expect(w.pings).toEqual([1, 2, 3]);
});

it('does not renew the inactivity grace during continuous throttling', () => {
  const w = harness();
  for (const time of [2100, 4200, 6300, 8400, 10500]) w.tick(time);
  expect(w.failures()).toBe(0);
  expect(w.pings).toEqual([1, 2, 3, 4, 5]);
  w.tick(12600);
  expect(w.failures()).toBe(1);
  expect(w.pings).toHaveLength(5);
});

it('a pong resets unanswered probes', () => {
  const w = harness();
  for (const time of [1000, 2000, 3000, 4000, 5000]) w.tick(time);
  watchdogPong(w.state);
  w.tick(6000);
  expect(w.failures()).toBe(0);
  expect(w.pings).toEqual([1, 2, 3, 4, 5, 6]);
});
