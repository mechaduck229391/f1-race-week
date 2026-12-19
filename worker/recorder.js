import { DurableObject } from 'cloudflare:workers';
import { sessionTopics, timingTopics } from '../src/f1-live-feed.js';
import { findSession, matchFeedSession, nextWindowStart, retainedSessionIds, sessionPhase, sessionToRecord } from './schedule.js';

const HUB = 'https://livetiming.formula1.com/signalrcore';
const RECORD_SEPARATOR = String.fromCharCode(30);
const TOPICS = [...sessionTopics, ...timingTopics];
const FLUSH_MS = 10_000;
const FLUSH_BYTES = 256 * 1024;
const SILENCE_MS = 35_000;
const TICK_MS = 30_000;
const PROBE_GAP_MS = 60_000;
const LOG_ROWS = 40;

// One instance records the official live timing feed during scheduled sessions,
// so visitors can replay a session from its start even if no browser was open.
export class LiveRecorder extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.hub = env.LIVE_HUB || HUB;
    this.forced = env.RECORDER_FORCE_SESSION || '';
    this.socket = undefined;
    this.target = undefined;
    this.matched = false;
    this.feedInfo = undefined;
    this.buffer = [];
    this.bufferBytes = 0;
    this.flushTimer = undefined;
    this.lastMessageAt = 0;
    this.lastProbeAt = 0;
    this.connecting = undefined;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL,
      first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, body TEXT NOT NULL)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS chunks_session ON chunks(session_id, id)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY, type TEXT, first_at INTEGER, last_at INTEGER,
      finished_at INTEGER, phase TEXT, bytes INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, message TEXT NOT NULL)');
  }

  log(message) {
    this.sql.exec('INSERT INTO log (at, message) VALUES (?, ?)', Date.now(), message);
    this.sql.exec('DELETE FROM log WHERE id <= (SELECT MAX(id) FROM log) - ?', LOG_ROWS);
  }

  sessionRows() {
    return this.sql.exec('SELECT session_id, type, first_at, last_at, finished_at, phase, bytes FROM sessions ORDER BY first_at').toArray();
  }

  finishedMap() {
    return new Map(this.sessionRows().filter(row => row.finished_at != null).map(row => [row.session_id, row.finished_at]));
  }

  liveSet() {
    return new Set(this.sessionRows().filter(row => ['running', 'paused'].includes(row.phase)).map(row => row.session_id));
  }

  // Called by the cron trigger and by the recorder's own alarm.
  async tick() {
    const now = Date.now();
    const target = this.forced ? findSession(this.forced) : sessionToRecord(now, { finished: this.finishedMap(), live: this.liveSet() });
    if (target?.id !== this.target?.id) {
      if (this.target) this.disconnect('일정 종료');
      this.target = target;
      if (target) this.log('녹화 시작 · ' + target.type + ' ' + target.id);
    }
    if (this.target && !this.connecting && (!this.socket || now - this.lastMessageAt > SILENCE_MS)) {
      if (this.socket) this.disconnect('수신 없음 · 재연결');
      this.connecting = this.connect().finally(() => { this.connecting = undefined; });
      await this.connecting;
    }
    if (!this.target) this.prune(now);
    const next = this.target ? now + TICK_MS : nextWindowStart(now);
    if (next) await this.ctx.storage.setAlarm(next);
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    await this.tick();
  }

  prune(now) {
    const rows = this.sessionRows();
    const raceEnds = new Map(rows.filter(row => row.type === 'race' && row.finished_at != null).map(row => [row.session_id, row.finished_at]));
    const keep = retainedSessionIds(now, raceEnds);
    for (const row of rows) {
      if (keep.has(row.session_id)) continue;
      this.sql.exec('DELETE FROM chunks WHERE session_id = ?', row.session_id);
      this.sql.exec('DELETE FROM sessions WHERE session_id = ?', row.session_id);
      this.log('보존 기간 만료 삭제 · ' + row.session_id);
    }
  }

  async openSocket() {
    const response = await fetch(this.hub, { headers: { Upgrade: 'websocket' } });
    const socket = response.webSocket;
    if (!socket) throw new Error('WebSocket 연결 거부 (HTTP ' + response.status + ')');
    socket.accept();
    return socket;
  }

  async connect() {
    let socket;
    try {
      socket = await this.openSocket();
    } catch (error) {
      this.log('연결 실패 · ' + error.message);
      return;
    }
    this.socket = socket;
    this.matched = false;
    this.feedInfo = undefined;
    this.lastMessageAt = Date.now();
    let handshake = false;
    const send = frame => socket.send(JSON.stringify(frame) + RECORD_SEPARATOR);
    socket.addEventListener('message', event => {
      if (this.socket !== socket || typeof event.data !== 'string') return;
      this.lastMessageAt = Date.now();
      try {
        for (const record of event.data.split(RECORD_SEPARATOR).filter(Boolean)) {
          const frame = JSON.parse(record);
          if (!handshake) {
            if (frame.error || frame.type != null) return this.disconnect('핸드셰이크 거부');
            handshake = true;
            send({ type: 1, invocationId: 'timing', target: 'Subscribe', arguments: [TOPICS] });
          } else if (frame.type === 3 && frame.invocationId === 'timing') {
            if (frame.error) return this.disconnect('구독 거부');
            this.receive(frame.result ?? {}, true);
          } else if (frame.type === 1 && frame.target?.toLowerCase() === 'feed') {
            const [topic, payload] = frame.arguments ?? [];
            if (TOPICS.includes(topic)) this.receive({ [topic]: payload }, false);
          } else if (frame.type === 6) {
            send({ type: 6 });
          } else if (frame.type === 7) {
            return this.disconnect('서버가 연결 종료');
          }
        }
      } catch (error) {
        this.disconnect('수신 오류 · ' + error.message);
      }
    });
    socket.addEventListener('close', () => { if (this.socket === socket) this.disconnect('연결 끊김'); });
    socket.addEventListener('error', () => { if (this.socket === socket) this.disconnect('연결 오류'); });
    send({ protocol: 'json', version: 1 });
  }

  receive(updates, snapshot) {
    const now = Date.now();
    if (updates.SessionInfo) {
      const patch = updates.SessionInfo;
      const changedKey = patch.Key != null && patch.Key !== this.feedInfo?.Key;
      this.feedInfo = { ...(changedKey ? {} : this.feedInfo), ...patch };
      const matches = matchFeedSession(this.feedInfo)?.id === this.target?.id;
      if (matches && !this.matched && !snapshot) {
        // The hub switched to our session mid-connection: start again from a full snapshot.
        this.disconnect('세션 전환 · 새 스냅샷 요청');
        if (!this.connecting) this.connecting = this.connect().finally(() => { this.connecting = undefined; });
        return;
      }
      if (!matches && this.matched) this.log('피드가 다른 세션으로 전환됨');
      this.matched = matches;
    }
    if (!this.matched || !this.target) return;
    const id = this.target.id;
    const status = updates.SessionStatus?.Status ?? updates.SessionInfo?.SessionStatus;
    const phase = sessionPhase(this.target.type, status);
    this.append(id, now, snapshot ? [now, updates, 'snapshot'] : [now, updates]);
    if (phase) {
      this.flush();
      this.sql.exec('UPDATE sessions SET phase = ?, finished_at = CASE WHEN ? = \'finished\' THEN COALESCE(finished_at, ?) ELSE finished_at END WHERE session_id = ?',
        phase, phase, now, id);
      if (phase === 'finished') this.log('세션 종료 신호 · ' + id);
    }
  }

  append(sessionId, at, entry) {
    const text = JSON.stringify(entry);
    if (this.buffer.length && this.buffer[0].sessionId !== sessionId) this.flush();
    this.buffer.push({ sessionId, at, text });
    this.bufferBytes += text.length;
    if (this.bufferBytes >= FLUSH_BYTES) this.flush();
    else this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (!this.buffer.length) return;
    const { sessionId } = this.buffer[0];
    const first = this.buffer[0].at, last = this.buffer.at(-1).at;
    const body = this.buffer.map(item => item.text).join(',');
    this.buffer = [];
    this.bufferBytes = 0;
    this.sql.exec('INSERT INTO chunks (session_id, first_at, last_at, body) VALUES (?, ?, ?, ?)', sessionId, first, last, body);
    this.sql.exec(`INSERT INTO sessions (session_id, type, first_at, last_at, bytes) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET last_at = excluded.last_at, bytes = bytes + excluded.bytes`,
    sessionId, findSession(sessionId)?.type ?? null, first, last, body.length);
  }

  disconnect(reason) {
    const socket = this.socket;
    if (!socket) return;
    this.socket = undefined;
    if (this.matched && this.target) this.append(this.target.id, Date.now(), [Date.now(), null, 'disconnected']);
    this.matched = false;
    this.flush();
    try { socket.close(1000, 'bye'); } catch { /* Already closed. */ }
    this.log('연결 해제 · ' + reason);
  }

  async probe() {
    const now = Date.now();
    if (this.socket) return { skipped: '녹화 중이라 점검을 건너뜁니다.' };
    if (now - this.lastProbeAt < PROBE_GAP_MS) return { skipped: '1분에 한 번만 점검할 수 있습니다.' };
    this.lastProbeAt = now;
    let socket;
    try { socket = await this.openSocket(); } catch (error) { return { ok: false, error: error.message }; }
    return new Promise(resolve => {
      let handshake = false;
      const done = result => { clearTimeout(timer); try { socket.close(1000, 'probe'); } catch { /* closed */ } resolve(result); };
      const timer = setTimeout(() => done({ ok: false, error: '10초 안에 응답이 없습니다.' }), 10_000);
      socket.addEventListener('message', event => {
        for (const record of String(event.data).split(RECORD_SEPARATOR).filter(Boolean)) {
          const frame = JSON.parse(record);
          if (!handshake) {
            if (frame.error || frame.type != null) return done({ ok: false, error: '핸드셰이크 거부' });
            handshake = true;
            socket.send(JSON.stringify({ type: 1, invocationId: 'probe', target: 'Subscribe', arguments: [sessionTopics] }) + RECORD_SEPARATOR);
          } else if (frame.type === 3 && frame.invocationId === 'probe') {
            if (frame.error) return done({ ok: false, error: '구독 거부' });
            const info = frame.result?.SessionInfo ?? {};
            return done({ ok: true, session: { name: info.Name, meeting: info.Meeting?.Name, start: info.StartDate,
              status: frame.result?.SessionStatus?.Status ?? info.SessionStatus } });
          }
        }
      });
      socket.addEventListener('close', () => done({ ok: false, error: '연결이 닫혔습니다.' }));
      socket.send(JSON.stringify({ protocol: 'json', version: 1 }) + RECORD_SEPARATOR);
    });
  }

  status() {
    return {
      now: Date.now(),
      recording: this.target ? { session: this.target.id, type: this.target.type, connected: Boolean(this.socket),
        matched: this.matched, lastMessageAt: this.lastMessageAt || null } : null,
      nextWindowStart: nextWindowStart(Date.now()) ?? null,
      sessions: this.sessionRows(),
      log: this.sql.exec('SELECT at, message FROM log ORDER BY id DESC LIMIT 20').toArray(),
    };
  }

  // Streams stored entries as {"sessionId":..., "entries":[...]} without building one big string.
  records(sessionId, before) {
    const session = this.sql.exec('SELECT * FROM sessions WHERE session_id = ?', sessionId).toArray()[0];
    const bodies = this.sql.exec('SELECT body FROM chunks WHERE session_id = ? AND first_at < ? ORDER BY id', sessionId, before)
      .toArray().map(row => row.body);
    const pending = this.buffer.filter(item => item.sessionId === sessionId && item.at < before).map(item => item.text);
    if (pending.length) bodies.push(pending.join(','));
    if (!session && !bodies.length) return undefined;
    const encoder = new TextEncoder();
    const head = JSON.stringify({ sessionId, finishedAt: session?.finished_at ?? null, phase: session?.phase ?? null }).slice(0, -1);
    let index = -1;
    return new ReadableStream({
      pull(controller) {
        if (index === -1) controller.enqueue(encoder.encode(head + ',"entries":['));
        else if (index < bodies.length) controller.enqueue(encoder.encode((index ? ',' : '') + bodies[index]));
        else { controller.enqueue(encoder.encode(']}')); controller.close(); }
        index++;
      },
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const json = (value, status = 200, cache = 'no-store') => new Response(JSON.stringify(value), {
      status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
    });
    if (url.pathname === '/tick') { await this.tick(); return json({ ok: true }); }
    if (url.pathname === '/status') return json(url.searchParams.has('probe') ? { ...this.status(), probe: await this.probe() } : this.status());
    if (url.pathname === '/sessions') {
      return json(this.sessionRows().map(row => ({ id: row.session_id, type: row.type, first: row.first_at, last: row.last_at,
        finishedAt: row.finished_at, phase: row.phase })));
    }
    if (url.pathname === '/records') {
      const id = url.searchParams.get('session') ?? '';
      const before = Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
      if (!findSession(id)) return json({ error: 'unknown session' }, 404);
      const stream = this.records(id, Number.isFinite(before) ? before : Number.MAX_SAFE_INTEGER);
      if (!stream) return json({ error: 'no records' }, 404);
      const finished = this.finishedMap().has(id) && !this.socket;
      return new Response(stream, { headers: { 'content-type': 'application/json; charset=utf-8',
        'cache-control': finished ? 'public, max-age=300' : 'no-store' } });
    }
    return json({ error: 'not found' }, 404);
  }
}
