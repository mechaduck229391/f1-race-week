import { createLiveTimeline } from './race-week-live-timeline.js';
import { sessionPhase } from './race-week-state.js';

// Records kept by the site's own Cloudflare Worker (see worker/recorder.js).
export const SERVER_API = '/api/race-week/';
const maxBytes = 64 * 1024 * 1024;
const maxEntries = 250000;

export function serverRecordsUrl(origin, sessionId, before) {
  const url = new URL(SERVER_API + 'records', origin);
  url.searchParams.set('session', sessionId);
  if (Number.isFinite(before)) url.searchParams.set('before', String(Math.floor(before)));
  return url.href;
}

export async function fetchServerRecords(url, { fetcher = fetch, signal } = {}) {
  const response = await fetcher(url, { signal: signal ?? AbortSignal.timeout(60000), credentials: 'omit' });
  if (response.status === 404) return undefined;
  if (!response.ok || !/json/.test(response.headers.get('content-type') ?? '')) throw new Error('Server records unavailable.');
  const text = await response.text();
  if (text.length > maxBytes) throw new Error('Server records too large.');
  return JSON.parse(text);
}

// Replays the recorder's raw feed messages into the same history format the browser keeps.
export function buildServerHistory(session, payload, before = Infinity) {
  if (payload?.sessionId !== session.id || !Array.isArray(payload.entries)) return undefined;
  const entries = payload.entries.filter(entry => Array.isArray(entry) && Number.isFinite(entry[0]) && entry[0] < before);
  if (!entries.length || entries.length > maxEntries) return undefined;
  entries.sort((a, b) => a[0] - b[0]);
  const timeline = createLiveTimeline(session, { maxEvents: maxEntries, maxAge: 7 * 86400000, checkpointEvery: 1000 });
  let phase, online = false, last;
  for (const [at, updates, marker] of entries) {
    if (marker === 'disconnected') {
      if (online) timeline.connected(false, at);
      online = false;
      continue;
    }
    if (!updates || typeof updates !== 'object') continue;
    const status = updates.SessionStatus?.Status ?? updates.SessionInfo?.SessionStatus;
    phase = sessionPhase(session.type, status) ?? phase;
    timeline.record(updates, phase, at);
    if (!online) { timeline.connected(true, at); online = true; }
    last = at;
  }
  if (last == null) return undefined;
  if (online) timeline.connected(false, last);
  const history = timeline.exportHistory();
  history.source = 'server';
  history.missingTopics = [];
  return history;
}
