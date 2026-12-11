export interface WatchdogState {
  lastTick: number;
  lastProbe: number;
  unanswered: number;
  serial: number;
}

const hostGapMs = 2000,
  minProbeIntervalMs = 750,
  maxUnanswered = 5;

export function createWatchdogState(now = Date.now()): WatchdogState {
  return { lastTick: now, lastProbe: now, unanswered: 0, serial: 0 };
}

export function watchdogPong(state: WatchdogState) {
  state.unanswered = 0;
}

export function watchdogTick(
  state: WatchdogState,
  now: number,
  sendPing: (serial: number) => void,
  fail: () => void,
) {
  const hostInactive = now - state.lastTick > hostGapMs;
  state.lastTick = now;
  if (now - state.lastProbe < minProbeIntervalMs) return;
  if (hostInactive) state.unanswered = 0;
  if (state.unanswered >= maxUnanswered) {
    fail();
    return;
  }
  state.lastProbe = now;
  state.unanswered++;
  sendPing(++state.serial);
}
