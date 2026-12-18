import { createLiveTimeline } from './race-week-live-timeline.js';
import { matchFeedSession } from './race-week-state.js';

export const OPENF1_DELAY = 30 * 60000;
export class OpenF1Pending extends Error {
  constructor(message, retryAt) { super(message); this.retryAt = retryAt; }
}
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const lapTime = seconds => {
  const ms = Math.round(seconds * 1000);
  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
};
const gap = value => finite(value) ? (value ? '+' + value.toFixed(3) : '0.000') : typeof value === 'string' ? value : undefined;

export function matchOpenF1Session(session, records) {
  const matches = records.filter(row => matchFeedSession({ Name: row.session_name, StartDate: row.date_start })?.id === session.id);
  if (matches.length !== 1 || !Number.isInteger(matches[0].session_key)) throw new OpenF1Pending('정확히 일치하는 세션 자료 대기입니다.');
  return matches[0];
}

export async function loadOpenF1History({ session, now, endedAt }, {
  fetcher = fetch, signal, onProgress = () => {},
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const earliest = (Number.isFinite(endedAt) ? endedAt : session.end) + OPENF1_DELAY;
  if (!Number.isFinite(earliest) || now < earliest) throw new OpenF1Pending('세션 종료 30분 후 보완 대기입니다.', earliest);
  const requestSignal = signal ?? AbortSignal.timeout(90000);
  async function request(endpoint, query) {
    // One worker at a time, including the first request: below the free 30 requests/minute limit.
    await wait(2200);
    requestSignal.throwIfAborted();
    const url = new URL('https://api.openf1.org/v1/' + endpoint);
    url.search = Object.entries(query).map(([key, value]) => {
      const comparison = /^(.*?)(>=|<=|>|<)$/.exec(key);
      return encodeURIComponent(comparison?.[1] ?? key) + (comparison?.[2] ?? '=') + encodeURIComponent(String(value));
    }).join('&');
    const response = await fetcher(url.href, { signal: requestSignal, credentials: 'omit' });
    if ([401, 403, 429].includes(response.status)) {
      const retry = Number(response.headers?.get('retry-after'));
      throw new OpenF1Pending(response.status === 429 ? 'OpenF1 요청 한도 대기입니다.' : 'OpenF1 무료 공개 대기입니다.',
        now + Math.max(5 * 60000, Number.isFinite(retry) ? retry * 1000 : 0));
    }
    if (response.status === 404 || response.status === 204) return [];
    if (!response.ok) throw new Error('OpenF1 연결 실패입니다.');
    const text = await response.text();
    if (text.length > 32 * 1024 * 1024) throw new Error('OpenF1 응답 크기 초과입니다.');
    const records = JSON.parse(text);
    if (!Array.isArray(records) || records.length > 200000) throw new Error('OpenF1 응답 형식 오류입니다.');
    return records;
  }
  const metadata = matchOpenF1Session(session, await request('sessions', {
    year: new Date(session.start).getUTCFullYear(),
    'date_start>=': new Date(session.start - 3600000).toISOString(),
    'date_start<=': new Date(session.start + 3600000).toISOString(),
  }));
  const end = Date.parse(metadata.date_end);
  if (!Number.isFinite(end) || end < session.start || end > session.start + 7 * 86400000) throw new OpenF1Pending('세션 종료 시각 확인 대기입니다.');
  if (now < Math.max(end, endedAt ?? 0) + OPENF1_DELAY) throw new OpenF1Pending('세션 종료 30분 후 보완 대기입니다.', Math.max(end, endedAt ?? 0) + OPENF1_DELAY);
  const names = ['drivers', 'laps', 'position', 'stints', 'race_control', 'session_result'];
  if (session.type === 'race' || session.type === 'sprint') names.push('intervals');
  const data = {}, missing = [];
  for (const [index, name] of names.entries()) {
    const rows = await request(name, { session_key: metadata.session_key });
    if (rows.some(row => row.session_key !== metadata.session_key || row.meeting_key !== metadata.meeting_key)) throw new Error('다른 세션의 기록이 포함된 응답입니다.');
    data[name] = rows;
    if (!rows.length) missing.push(name);
    onProgress({ state: 'loading', completed: index + 1, total: names.length });
  }
  if (!data.drivers.length || !data.laps.length) throw new OpenF1Pending('랩 기록 공개 대기입니다.');
  return buildOpenF1History(session, metadata, data, missing);
}

export function buildOpenF1History(session, metadata, data, missing = []) {
  const start = Date.parse(metadata.date_start), end = Date.parse(metadata.date_end), events = [];
  const add = (at, updates) => { if (Number.isFinite(at) && at >= start && at <= end) events.push({ at, updates }); };
  const line = (at, number, patch) => { if (/^\d{1,3}$/.test(number)) add(at, { TimingData: { Lines: { [number]: patch } } }); };
  const drivers = Object.fromEntries(data.drivers.map(row => [row.driver_number, { Tla: row.name_acronym, TeamColour: row.team_colour,
    FullName: row.full_name, TeamName: row.team_name }]));
  add(start, { DriverList: drivers });
  for (const row of data.position ?? []) line(Date.parse(row.date), row.driver_number, { Position: String(row.position) });
  for (const row of data.intervals ?? []) {
    const patch = {};
    if (gap(row.gap_to_leader) != null) patch.GapToLeader = gap(row.gap_to_leader);
    if (gap(row.interval) != null) patch.IntervalToPositionAhead = { Value: gap(row.interval) };
    line(Date.parse(row.date), row.driver_number, patch);
  }
  const laps = [...data.laps].sort((a, b) => Date.parse(a.date_start) - Date.parse(b.date_start) || a.lap_number - b.lap_number);
  for (const row of laps) {
    // OpenF1 lap start is approximate. Publish all confirmed splits only at lap completion;
    // never invent the original mini-sector update times or reveal a future complete lap.
    if (!positive(row.lap_duration) || !Number.isInteger(row.lap_number) || row.lap_number < 1) continue;
    const at = Date.parse(row.date_start) + Math.round(row.lap_duration * 1000);
    const sectors = {};
    for (let index = 0; index < 3; index++) {
      const seconds = row['duration_sector_' + (index + 1)];
      if (positive(seconds)) sectors[index] = { Value: seconds.toFixed(3) };
    }
    line(at, row.driver_number, { NumberOfLaps: row.lap_number, LastLapTime: { Value: lapTime(row.lap_duration) }, Sectors: sectors });
    const stint = (data.stints ?? []).find(s => s.driver_number === row.driver_number && s.lap_start <= row.lap_number && s.lap_end >= row.lap_number);
    if (stint && Number.isInteger(stint.stint_number) && finite(stint.tyre_age_at_start)) {
      const tyre = { Compound: stint.compound, New: stint.tyre_age_at_start === 0,
        StartLaps: stint.tyre_age_at_start, TotalLaps: stint.tyre_age_at_start + row.lap_number - stint.lap_start + 1 };
      add(at, { TyreStintSeries: { Stints: { [row.driver_number]: { [stint.stint_number - 1]: tyre } } },
        CurrentTyres: { Tyres: { [row.driver_number]: { Compound: tyre.Compound, New: tyre.New } } } });
    }
  }
  for (const [index, row] of [...(data.race_control ?? [])].sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).entries()) {
    const updates = { RaceControlMessages: { Messages: { [index]: { Utc: row.date, Message: row.message,
      Category: row.category, Flag: row.flag, Scope: row.scope, RacingNumber: row.driver_number, Lap: row.lap_number } } } };
    if (row.qualifying_phase) updates.TimingData = { SessionPart: row.qualifying_phase };
    if (row.scope === 'Track' && row.flag === 'RED') updates.TrackStatus = { Status: '5' };
    if (row.scope === 'Track' && row.flag === 'GREEN') updates.TrackStatus = { Status: '1' };
    add(Date.parse(row.date), updates);
  }
  // Final classifications are not shown at earlier replay positions. Final best times come
  // from results, not an unvalidated minimum that could include a deleted lap.
  for (const row of data.session_result ?? []) {
    const patch = {};
    if (positive(row.position)) patch.Position = String(row.position);
    if (row.dnf === true) patch.Retired = true;
    if (row.dns === true) patch.DidNotStart = true;
    if (row.dsq === true) patch.Disqualified = true;
    if (!['race', 'sprint'].includes(session.type)) {
      const times = (Array.isArray(row.duration) ? row.duration : [row.duration]).filter(positive);
      if (times.length) patch.BestLapTime = { Value: lapTime(Math.min(...times)) };
    }
    line(end, row.driver_number, patch);
  }
  events.sort((a, b) => a.at - b.at);
  const timeline = createLiveTimeline(session, { maxEvents: 250000, maxAge: 7 * 86400000, checkpointEvery: 1000 });
  for (const event of events) timeline.record({ ...event.updates, HistorySource: 'openf1' }, undefined, event.at);
  timeline.record({ HistorySource: 'openf1' }, 'finished', end);
  const history = timeline.exportHistory();
  // Countdown and mini-sector transitions are absent, rather than guessed from the timetable.
  for (const checkpoint of history.checkpoints) checkpoint.state.clock = {};
  history.openf1 = { version: 1, sessionKey: metadata.session_key, sessionEnd: end, missing,
    partial: true, precision: 'lap-completion' };
  history.missingTopics = ['mini-sector-transitions', 'session-clock', ...missing];
  return history;
}
