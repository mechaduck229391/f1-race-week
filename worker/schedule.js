import { raceWeekends, matchFeedSession, sessionPhase } from '../src/race-week-state.js';
import { retainedWeekends } from '../src/race-week-retention.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
// Connect a little before the scheduled start so the pre-session snapshot is kept.
export const LEAD = 10 * MINUTE;
// Keep listening after the official end for results, penalties and late messages.
export const TAIL_AFTER_FINISH = 20 * MINUTE;

const sessions = raceWeekends.flatMap(weekend => weekend.sessions);

export function recordingWindow(session) {
  const scheduledEnd = session.type === 'race' ? Math.max(session.end, session.start + 4 * HOUR) : session.end + 45 * MINUTE;
  // A hard cap: red flags can extend a session, but never past this point.
  return { start: session.start - LEAD, end: scheduledEnd, cap: session.start + 6 * HOUR };
}

// The session the recorder should listen to now, if any.
// `finished` maps session id to the time the feed reported the session finished.
// `live` is true for a session whose feed still reports running or paused.
export function sessionToRecord(now, { finished = new Map(), live = new Set() } = {}) {
  return sessions.find(session => {
    const window = recordingWindow(session);
    if (now < window.start || now >= window.cap) return false;
    const done = finished.get(session.id);
    if (done != null) return now < done + TAIL_AFTER_FINISH;
    return now < window.end || live.has(session.id);
  });
}

export function nextWindowStart(now) {
  return sessions.map(session => recordingWindow(session).start).find(start => start > now);
}

// Same rule as the browser: every session of a weekend is kept until 23:59 KST on
// the 14th day after the race.
export function retainedSessionIds(now, raceEnds = new Map()) {
  return new Set(retainedWeekends(now, raceEnds).flatMap(weekend => weekend.sessions.map(session => session.id)));
}

export function findSession(id) {
  return sessions.find(session => session.id === id);
}

export { matchFeedSession, sessionPhase };
