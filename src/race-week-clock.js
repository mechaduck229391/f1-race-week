const minutesBySession = { fp1: [60], fp2: [60], fp3: [60], q: [18, 15, 13], sq: [12, 10, 8] };

export function sessionClockDuration(type, part = 1) {
  return minutesBySession[type]?.[(part || 1) - 1] * 60_000 || undefined;
}

function parseRemaining(value) {
  const match = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(value ?? '');
  if (!match) return;
  return (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000;
}

export function clockRemaining(clock, now) {
  if (clock.remaining == null) return;
  return Math.max(0, clock.remaining - (clock.running ? Math.max(0, now - clock.at) : 0));
}

export function updateSessionClock(clock, feed, { type, part, phase, now, start }) {
  const segment = part || 1;
  const duration = sessionClockDuration(type, segment);
  if (duration == null) return;

  const changedPart = clock.segment != null && clock.segment !== segment;
  if (changedPart) Object.assign(clock, { remaining: duration, at: now, running: false, sourceAt: undefined, official: false });
  clock.segment = segment;
  const remaining = parseRemaining(feed?.Remaining);
  const utc = Date.parse(feed?.Utc);
  const sourceAt = Number.isFinite(utc) ? utc : now;
  const running = typeof feed?.Extrapolating === 'boolean' ? feed.Extrapolating : undefined;
  if ((remaining != null || running != null) && !(sourceAt < clock.sourceAt)) {
    const value = remaining ?? clockRemaining(clock, sourceAt);
    if (value != null) {
      Object.assign(clock, { remaining: value, at: sourceAt, sourceAt, official: true,
        running: running ?? clock.running ?? phase === 'running' });
    }
  } else if (!clock.official && (changedPart || phase !== clock.phase)) {
    if (phase === 'waiting') Object.assign(clock, { remaining: duration, running: false, at: now });
    if (phase === 'running' && (clock.remaining != null || (segment === 1 && Math.abs(now - start) < 30_000))) {
      Object.assign(clock, { remaining: clockRemaining(clock, now) ?? duration, running: true, at: now });
    } else if (phase === 'paused' && clock.remaining != null) {
      Object.assign(clock, { remaining: clockRemaining(clock, now), running: false, at: now });
    }
  }
  clock.phase = phase;
}

export function formatSessionClock(remaining) {
  if (remaining == null) return '—:—';
  const seconds = Math.ceil(remaining / 1000);
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
