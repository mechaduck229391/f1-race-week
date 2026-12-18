import { createLiveTimeline } from './race-week-live-timeline.js';
import { sessionPhase, matchFeedSession } from './race-week-state.js';

const origin = 'https://livetiming.formula1.com/static/';
const topics = ['DriverList', 'TimingData', 'TimingDataF1', 'TimingStats', 'TimingAppData',
  'TyreStintSeries', 'CurrentTyres', 'RaceControlMessages', 'TrackStatus', 'LapCount', 'ExtrapolatedClock', 'SessionStatus'];
const maxFileBytes = 8 * 1024 * 1024;
const maxRecords = 150000;
export class HistoryUnavailable extends Error {}
export class HistoryAccessDenied extends HistoryUnavailable {
  constructor(status) {
    super(status === 401 ? 'Official timing archive requires authentication.' : 'Official timing archive access was denied.');
    this.status = status;
  }
}

export function historyFailure(error) {
  if (error instanceof HistoryAccessDenied) return {
    state: error.status === 401 ? 'authentication-required' : 'access-denied', status: error.status,
  };
  return { state: error instanceof HistoryUnavailable ? 'unavailable' : 'error' };
}

export function archiveBase(info) {
  // Only use paths supplied by the subscribed session or the official yearly index.
  const path = info?.Path;
  if (typeof path !== 'string' || !/^20\d{2}\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/$/.test(path)) {
    throw new HistoryUnavailable('The subscribed session has no archive path.');
  }
  return origin + path;
}

export async function resolveSessionInfo(session, { fetcher = fetch, signal } = {}) {
  const year = new Date(session.start).getUTCFullYear();
  const index = JSON.parse(await requestText(origin + year + '/Index.json', fetcher,
    signal ?? AbortSignal.timeout(15000)));
  const matches = (index.Meetings ?? []).flatMap(meeting => meeting.Sessions ?? [])
    .filter(info => matchFeedSession(info)?.id === session.id);
  if (matches.length !== 1 || matches[0].Key == null) throw new HistoryUnavailable('No unique official session archive.');
  archiveBase(matches[0]);
  return matches[0];
}

export function raceFinishedAt(session, records, zero) {
  if (session.type !== 'race') return undefined;
  const finished = records.find(record => zero + record.offset >= session.start &&
    sessionPhase('race', record.value.Status) === 'finished');
  return finished ? zero + finished.offset : undefined;
}

export async function loadRaceFinish(session, { fetcher = fetch, signal } = {}) {
  const info = await resolveSessionInfo(session, { fetcher, signal });
  const base = archiveBase(info);
  const requestSignal = signal ?? AbortSignal.timeout(30000);
  const [heartbeatText, statusText] = await Promise.all([
    requestText(base + 'Heartbeat.jsonStream', fetcher, requestSignal),
    requestText(base + 'SessionStatus.jsonStream', fetcher, requestSignal),
  ]);
  const heartbeat = parseArchiveStream(heartbeatText).find(record => Number.isFinite(Date.parse(record.value.Utc)));
  if (!heartbeat) throw new HistoryUnavailable('No official clock anchor.');
  const zero = Date.parse(heartbeat.value.Utc) - heartbeat.offset;
  if (Math.abs(zero - session.start) > 86400000) throw new HistoryUnavailable('Wrong archive clock.');
  return raceFinishedAt(session, parseArchiveStream(statusText), zero);
}

export function parseArchiveStream(text) {
  const records = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line) continue;
    const match = /^(\d{2}):(\d{2}):(\d{2})\.(\d{3})(.*)$/.exec(line);
    if (!match || Number(match[2]) >= 60 || Number(match[3]) >= 60) throw new Error('Invalid archive timestamp.');
    let value;
    try { value = JSON.parse(match[5]); }
    catch (error) {
      // A growing file may end with one incomplete message. Never skip corruption inside the stream.
      if (index === lines.length - 1 && !text.endsWith('\n')) break;
      throw error;
    }
    if (!value || typeof value !== 'object') throw new Error('Invalid archive payload.');
    records.push({ offset: Number(match[1]) * 3600000 + Number(match[2]) * 60000 + Number(match[3]) * 1000 + Number(match[4]), value });
    if (records.length > maxRecords) throw new Error('Archive record limit exceeded.');
  }
  return records;
}

async function requestText(url, fetcher, signal) {
  const response = await fetcher(url, { signal, credentials: 'omit', cache: 'no-store' });
  if ([401, 403].includes(response.status)) throw new HistoryAccessDenied(response.status);
  if ([404, 204].includes(response.status)) throw new HistoryUnavailable('Archive is not available.');
  if (!response.ok) throw new Error('Archive request failed.');
  if (Number(response.headers?.get('content-length')) > maxFileBytes) throw new Error('Archive is too large.');
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).length > maxFileBytes) throw new Error('Archive is too large.');
    return text;
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let bytes = 0, text = '';
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) return text + decoder.decode();
      bytes += result.value.byteLength;
      if (bytes > maxFileBytes) throw new Error('Archive is too large.');
      text += decoder.decode(result.value, { stream: true });
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}

export async function loadSessionHistory({ session, info, before }, {
  fetcher = fetch, signal, onProgress = () => {},
} = {}) {
  if (!Number.isFinite(before) || !Number.isFinite(session.start)) throw new HistoryUnavailable('No live join point.');
  const base = archiveBase(info);
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000);
  const [metadataText, heartbeatText] = await Promise.all([
    requestText(base + 'SessionInfo.json', fetcher, requestSignal),
    requestText(base + 'Heartbeat.jsonStream', fetcher, requestSignal),
  ]);
  const metadata = JSON.parse(metadataText);
  if (info.Key == null || String(metadata.Key) !== String(info.Key) ||
    (metadata.Path != null && metadata.Path !== info.Path)) throw new HistoryUnavailable('Archive belongs to another session.');
  const heartbeats = parseArchiveStream(heartbeatText).map(record => ({
    ...record, utc: Date.parse(record.value.Utc),
  })).filter(record => Number.isFinite(record.utc));
  if (!heartbeats.length) throw new HistoryUnavailable('No archive clock anchor.');
  // Stream offsets start at the recording origin, which is not necessarily the scheduled start.
  const zero = heartbeats[0].utc - heartbeats[0].offset;
  if (Math.abs(zero - session.start) > 24 * 3600000 ||
    heartbeats.some(record => Math.abs(record.utc - record.offset - zero) > 2000)) {
    throw new HistoryUnavailable('Archive clock does not match this session.');
  }
  const through = Math.min(before - 1, heartbeats.reduce((latest, record) => Math.max(latest, record.utc), -Infinity));
  const results = new Map(), missingTopics = [];
  let next = 0, completed = 0;
  onProgress({ state: 'loading', completed, total: topics.length });
  // Keep requests bounded without blocking live rendering in the main thread.
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < topics.length) {
      const topic = topics[next++];
      try {
        const records = parseArchiveStream(await requestText(base + topic + '.jsonStream', fetcher, requestSignal));
        results.set(topic, records);
      } catch (error) {
        if (requestSignal.aborted) throw error;
        if (error instanceof HistoryAccessDenied) throw error;
        if (!(error instanceof HistoryUnavailable)) throw error;
        missingTopics.push(topic);
      }
      onProgress({ state: 'loading', completed: ++completed, total: topics.length });
    }
  }));
  if (!results.get('DriverList')?.length ||
    !(results.get('TimingData')?.length || results.get('TimingDataF1')?.length)) {
    throw new HistoryUnavailable('Historical timing data is not available.');
  }
  const events = [];
  for (const topic of topics) {
    for (const record of results.get(topic) ?? []) {
      const at = zero + record.offset;
      if (at < before && at <= through) events.push({ at, topic, value: record.value });
    }
  }
  if (!events.length || events.length > maxRecords) throw new HistoryUnavailable('No usable history before joining.');
  events.sort((a, b) => a.at - b.at);
  const historical = createLiveTimeline(session, { maxEvents: maxRecords, maxAge: 24 * 3600000, checkpointEvery: 1000 });
  let phase;
  for (const event of events) {
    if (event.topic === 'SessionStatus') phase = sessionPhase(session.type, event.value.Status) ?? phase;
    historical.record({ [event.topic]: event.value }, phase, event.at);
  }
  historical.record({}, phase, through);
  const history = historical.exportHistory();
  history.raceFinishedAt = raceFinishedAt(session, results.get('SessionStatus') ?? [], zero);
  history.missingTopics = missingTopics;
  return history;
}
