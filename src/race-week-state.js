import { raceCalendars } from './race-calendar.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SESSION_LEAD = 15 * 60_000;
const statuses = {
  started: 'running', resumed: 'running', active: 'running',
  aborted: 'paused', suspended: 'paused', interrupted: 'paused',
  inactive: 'waiting', notstarted: 'waiting', pre: 'waiting',
  finalised: 'finished', finalized: 'finished', ends: 'finished', ended: 'finished',
  cancelled: 'finished', canceled: 'finished',
};

const calendarWeekends = Object.values(raceCalendars).flat()
  .filter(event => event.round)
  .map(event => {
    const midnight = Date.parse(event.start + 'T00:00:00+09:00');
    const day = new Date(event.start + 'T00:00:00Z').getUTCDay();
    const weekStart = midnight - ((day + 6) % 7) * DAY;
    const end = Date.parse(event.end + 'T00:00:00+09:00') + DAY;
    return { event, weekStart, weekEnd: Math.max(weekStart + 7 * DAY, end) };
  });

export const raceWeekends = calendarWeekends.flatMap(weekend => {
  const sessions = [...weekend.event.sessionsByDate.values()].flat().map(session => {
    const start = Date.parse(session.start.iso);
    const end = session.end ? Date.parse(session.end.iso) : start + 2 * HOUR;
    return { ...session, id: session.start.iso, opens: start - SESSION_LEAD, start, end };
  }).sort((a, b) => a.start - b.start);
  const first = sessions.find(session => session.type === 'fp1');
  const race = sessions.find(session => session.type === 'race');
  if (!first || !race) return [];
  // Allow for delays and interruptions when the race end has yet to arrive.
  return [{ ...weekend, sessions, first, race, cutoff: race.start + 4 * HOUR }];
}).sort((a, b) => a.first.start - b.first.start);

const scheduledSessions = raceWeekends.flatMap(weekend => weekend.sessions);

export function nextRaceSession(now, observations) {
  return scheduledSessions.find(session => session.start > now && observations.get(session.id) !== 'finished');
}

export function sessionCountdown(milliseconds) {
  const minutes = Math.max(0, Math.ceil(milliseconds / 60_000));
  return Math.floor(minutes / 1440) + '일 ' + Math.floor(minutes / 60) % 24 + '시간 ' + minutes % 60 + '분';
}

export function raceWeekAt(now, observations) {
  const weekend = raceWeekends.find(item => now >= item.first.opens && now < item.cutoff);
  if (!weekend) {
    const week = calendarWeekends.findLast(item => now >= item.weekStart && now < item.weekEnd);
    const next = raceWeekends.find(item => item.first.start > now);
    if (!week) return { visible: false, active: false, weekend: next, next: next?.first };
    const upcoming = next?.event === week.event ? next : undefined;
    const completed = raceWeekends.find(item => item.event === week.event && now >= item.cutoff);
    return {
      visible: true, active: false, weekend: completed ?? upcoming ?? week,
      next: upcoming?.first, finished: Boolean(completed),
    };
  }
  if (observations.get(weekend.race.id) === 'finished') {
    return { visible: true, active: false, weekend, finished: true };
  }

  const next = weekend.sessions.find(session => session.start > now && observations.get(session.id) !== 'finished');
  const recent = weekend.sessions.findLast(session => session.start <= now);
  const recentStatus = recent && observations.get(recent.id);
  const preSession = next && now >= next.opens && (!recent || recent.end <= now || recentStatus === 'finished');
  const recentEligible = recent && recentStatus !== 'finished' &&
    (now < recent.end || recent.type === 'race' || ['waiting', 'running', 'paused'].includes(recentStatus));
  const session = preSession ? next : recentEligible ? recent : undefined;
  const liveStatus = session && observations.get(session.id);
  return { visible: true, active: true, weekend, session, next, liveStatus, beforeStart: Boolean(preSession) };
}

function feedSessionType({ Name, Type }) {
  const name = String(Name ?? Type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(practice|freepractice|fp)[123]$/.test(name)) return 'fp' + name.at(-1);
  if (/^sprint(qualifying|shootout)$/.test(name)) return 'sq';
  if (/^(qualifying|qualification)$/.test(name)) return 'q';
  if (name === 'sprint') return 'sprint';
  if (['race', 'grandprix'].includes(name)) return 'race';
}

function feedStart({ StartDate, GmtOffset }) {
  if (typeof StartDate !== 'string') return NaN;
  if (/([+-]\d\d:?\d\d|z)$/i.test(StartDate)) return Date.parse(StartDate);
  if (typeof GmtOffset !== 'string' || !/^[+-]?\d\d:\d\d(?::\d\d)?$/.test(GmtOffset)) return NaN;
  const offset = GmtOffset.startsWith('-') ? GmtOffset : '+' + GmtOffset.replace(/^\+/, '');
  return Date.parse(StartDate + offset.slice(0, 6));
}

export function matchFeedSession(info) {
  const type = feedSessionType(info);
  const start = feedStart(info);
  if (!type || !Number.isFinite(start)) return;
  return scheduledSessions.find(session =>
    session.type === type && Math.abs(session.start - start) <= HOUR);
}

export function sessionPhase(type, value) {
  const status = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (status === 'finished') return type === 'q' || type === 'sq' ? 'paused' : 'finished';
  return Object.hasOwn(statuses, status) ? statuses[status] : undefined;
}
