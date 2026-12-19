import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServerHistory } from '../src/race-week-server.js';
import { createLiveTimeline } from '../src/race-week-live-timeline.js';
import { raceWeekends } from '../src/race-week-state.js';
import { recordingWindow, sessionToRecord } from '../worker/schedule.js';

const session = raceWeekends.flatMap(w => w.sessions).find(s => s.type === 'race');
const snapshot = { SessionInfo: { Name: 'Race' }, SessionStatus: { Status: 'Started' },
  DriverList: { 1: { Tla: 'AAA' } }, TimingData: { Lines: { 1: { Position: '1', NumberOfLaps: 3 } } } };

test('records only inside a session window and stops after the finish tail', () => {
  const window = recordingWindow(session);
  assert.equal(sessionToRecord(window.start - 1)?.id, undefined);
  assert.equal(sessionToRecord(session.start).id, session.id);
  const finished = new Map([[session.id, session.start + 2 * 3600000]]);
  assert.equal(sessionToRecord(session.start + 2 * 3600000 + 5 * 60000, { finished }).id, session.id);
  assert.equal(sessionToRecord(session.start + 3 * 3600000, { finished })?.id, undefined);
  assert.equal(sessionToRecord(window.end + 1000, { live: new Set([session.id]) }).id, session.id);
  assert.equal(sessionToRecord(window.cap, { live: new Set([session.id]) })?.id, undefined);
});

test('server entries replay into a history with gaps that a later join can attach', () => {
  const t0 = session.start;
  const payload = { sessionId: session.id, entries: [
    [t0, snapshot, 'snapshot'],
    [t0 + 1000, { TimingData: { Lines: { 1: { NumberOfLaps: 4 } } } }],
    [t0 + 2000, null, 'disconnected'],
    [t0 + 9000, snapshot, 'snapshot'],
    [t0 + 10000, { TimingData: { Lines: { 1: { NumberOfLaps: 5 } } } }],
  ] };
  const history = buildServerHistory(session, payload);
  assert.equal(history.first, t0);
  assert.equal(history.end, t0 + 10000);
  assert.deepEqual(history.gaps, [{ start: t0 + 2000, end: t0 + 9000 }]);
  assert.ok(createLiveTimeline(session).restoreHistory(history));
  const live = createLiveTimeline(session);
  live.record(snapshot, 'running', t0 + 5000);
  assert.ok(live.attachHistory(buildServerHistory(session, payload, t0 + 5000)));
  assert.equal(buildServerHistory({ ...session, id: 'other' }, payload), undefined);
});
