import { calendarTime, calendarSessionNames } from './race-calendar.js';
import { createLiveTimeline } from './race-week-live-timeline.js';
import { createRetentionStore, readRaceEnds, retainedWeekends, retentionDeadline, saveRaceEnd } from './race-week-retention.js';
import { OPENF1_DELAY } from './race-week-openf1.js';
import { serverRecordsUrl } from './race-week-server.js';

const historyStart = history => Math.min(history.first, history.historical ? historyStart(history.historical) : Infinity);

// Asks the site's recorder for the session as it was captured on the server.
export function loadServerHistory(session, before) {
  return new Promise(resolve => {
    let worker;
    const done = history => { clearTimeout(timer); worker?.terminate(); resolve(history); };
    const timer = setTimeout(() => done(undefined), 90000);
    try {
      worker = new Worker(new URL('./race-week-server-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => done(data?.history);
      worker.onerror = () => done(undefined);
      worker.postMessage({ url: serverRecordsUrl(location.origin, session.id, before), before,
        session: { id: session.id, type: session.type, start: session.start, end: session.end } });
    } catch { done(undefined); }
  });
}

export const retainedMarkup = `<div class="replay-controls retained-sessions">
  <label>그랑프리 <select data-retained-weekend aria-label="라이브 타이밍 그랑프리"></select></label>
  <label>세션 <select data-retained-session aria-label="라이브 타이밍 세션"></select></label>
  <p data-retained-until></p><p data-retained-status role="status"></p>
  <p>사이트 서버가 세션을 자동으로 기록하므로, 페이지를 열기 전의 기록도 처음부터 볼 수 있습니다. 세션 종료 30분 후에는 OpenF1 무료 기록으로 빈 구간을 보완합니다.</p>
  <button type="button" data-retained-retry hidden>세션 기록 다시 불러오기</button>
</div>`;

export function createRetainedView({ live, view, repaint }) {
  const ends = readRaceEnds(), store = createRetentionStore(), timelines = new Map();
  const unsaved = new Set();
  const saved = new Map(), cached = new Map(), nextChecks = new Map(), statuses = new Map(), sessionEnds = new Map(ends);
  let panel, weekendId = '', sessionId = '', selected, selectedWeekend, worker, deadline, loadingId, generation = 0;
  let optionsKey = '', allowedKey = '';
  const currentTimeline = id => live()?.session.id === id ? live() : timelines.get(id);
  const allowedSession = id => retainedWeekends(Date.now(), ends).some(w => w.sessions.some(s => s.id === id));
  function stop() { worker?.terminate(); worker = undefined; clearTimeout(deadline); loadingId = undefined; generation++; }
  function recordEnd(session, at) {
    if (Number.isFinite(at) && at >= session.start && at <= session.start + 7 * 86400000) {
      sessionEnds.set(session.id, Math.min(sessionEnds.get(session.id) ?? Infinity, at));
      saveRaceEnd(ends, session, at);
    }
  }
  function remember(timeline, force = false) {
    if (!timeline?.hasData || !allowedSession(timeline.session.id)) return;
    const now = Date.now();
    timelines.set(timeline.session.id, timeline);
    if (force || now - (saved.get(timeline.session.id) ?? 0) >= 15000) {
      const id = timeline.session.id;
      saved.set(id, now);
      void store.save(timeline).then(ok => {
        if (saved.get(id) !== now) return;
        if (ok) unsaved.delete(id);
        else unsaved.add(id);
      });
    }
  }
  async function useServer(session) {
    if (live()?.session.id === session.id || !allowedSession(session.id)) return;
    const history = await loadServerHistory(session);
    const local = currentTimeline(session.id);
    if (!history || live()?.session.id === session.id || !allowedSession(session.id)) return;
    const range = local?.hasData ? local.sample(Date.now()) : undefined;
    // Prefer the server copy when this browser has nothing, or its copy starts later or stops earlier.
    if (range && !(history.first < range.start - 60000 || history.end > range.end + 60000)) return;
    const timeline = createLiveTimeline(session);
    if (!timeline.restoreHistory(history)) return;
    timelines.set(session.id, timeline);
    remember(timeline, true);
    // A session that may still be running is fetched again on a later refresh.
    if (Date.now() < (sessionEnds.get(session.id) ?? session.end) + 3600000) setTimeout(() => cached.delete(session.id), 60000);
  }
  async function ensureCached(session) {
    if (!cached.has(session.id)) cached.set(session.id, (async () => {
      const history = await store.get(session.id);
      if (history && allowedSession(session.id) && !currentTimeline(session.id)?.hasData) {
        const timeline = createLiveTimeline(session);
        if (timeline.restoreHistory(history)) timelines.set(session.id, timeline);
      }
      if (Date.now() >= session.opens) await useServer(session);
      const metadata = currentTimeline(session.id)?.openF1Metadata;
      if (metadata) {
        recordEnd(session, metadata.sessionEnd);
        if (!metadata.missing.length) nextChecks.set(session.id, Infinity);
      }
    })());
    await cached.get(session.id);
  }
  async function load(session, retry = false) {
    if (!session || loadingId || !allowedSession(session.id)) return;
    const now = Date.now(), eligibleAt = (sessionEnds.get(session.id) ?? session.end) + OPENF1_DELAY;
    if (now < eligibleAt || !retry && now < (nextChecks.get(session.id) ?? 0)) return;
    // A known running/interrupted session must not be treated as finished by its timetable.
    const current = view();
    if (current.session?.id === session.id && ['running', 'paused', 'waiting'].includes(current.liveStatus)) return;
    loadingId = session.id;
    const owner = ++generation;
    await ensureCached(session);
    if (generation !== owner) return;
    if (!retry && currentTimeline(session.id)?.openF1Metadata?.missing.length === 0) { stop(); return; }
    statuses.set(session.id, { state: 'loading', message: 'OpenF1 빈 구간 보완 중입니다.' });
    repaint();
    const finish = (status, next = Date.now() + 5 * 60000) => {
      if (generation !== owner) return;
      statuses.set(session.id, status); nextChecks.set(session.id, next);
      stop(); repaint();
    };
    try {
      worker = new Worker(new URL('./race-week-openf1-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (generation !== owner) return;
        if (data.history) {
          if (!allowedSession(session.id)) return finish({ state: 'expired', message: '보존 기간이 만료된 세션입니다.' }, Infinity);
          const timeline = currentTimeline(session.id) ?? createLiveTimeline(session);
          if (!timeline.attachSupplement(data.history)) return finish({ state: 'error', message: '보완 기록 검증 실패입니다.' });
          recordEnd(session, data.history.openf1.sessionEnd);
          remember(timeline, true);
          const missing = data.history.openf1.missing.length;
          finish({ state: 'ready', message: missing ? 'OpenF1 부분 보완 완료 · 미제공 항목은 자동 재확인합니다.' : 'OpenF1 보완 완료 · 기존 수신 기록은 유지합니다.' },
            missing ? Date.now() + 5 * 60000 : Infinity);
        } else if (data.status?.state === 'loading') {
          statuses.set(session.id, { state: 'loading', message: 'OpenF1 빈 구간 보완 중입니다. ' + data.status.completed + '/' + data.status.total });
          repaint();
        } else {
          const status = data.status ?? { state: 'error', message: 'OpenF1 연결 실패입니다.' };
          finish(status, Math.max(Date.now() + 60000, status.retryAt ?? Date.now() + 5 * 60000));
        }
      };
      worker.onerror = () => finish({ state: 'error', message: 'OpenF1 연결 실패 · 기존 기록을 유지하며 자동 재시도합니다.' });
      deadline = setTimeout(() => finish({ state: 'error', message: 'OpenF1 연결 시간 초과 · 자동 재시도 대기입니다.' }), 100000);
      worker.postMessage({ session: { id: session.id, type: session.type, start: session.start, end: session.end },
        now, endedAt: sessionEnds.get(session.id) });
    } catch { finish({ state: 'error', message: 'OpenF1 연결 실패 · 자동 재시도 대기입니다.' }); }
  }
  function refresh(now = Date.now()) {
    const weekends = retainedWeekends(now, ends);
    const sessions = weekends.flatMap(w => w.sessions);
    const allowed = new Set(sessions.map(s => s.id)), key = [...allowed].join('|');
    if (key !== allowedKey) {
      allowedKey = key;
      if (loadingId && !allowed.has(loadingId)) stop();
      for (const map of [timelines, saved, cached, statuses, nextChecks, unsaved]) for (const id of map.keys()) if (!allowed.has(id)) map.delete(id);
      void store.prune(allowed);
    }
    if (weekendId && !weekends.some(w => w.race.id === weekendId)) { weekendId = ''; sessionId = ''; }
    selectedWeekend = weekends.find(w => w.race.id === weekendId) ?? weekends.at(-1);
    const current = view(), choices = selectedWeekend?.sessions.filter(s => now >= s.opens) ?? [];
    selected = choices.find(s => s.id === sessionId) ?? choices.find(s => s.id === current.session?.id) ?? choices.at(-1);
    if (panel) {
      const optionKey = weekends.map(w => w.race.id).join('|') + '/' + choices.map(s => s.id).join('|');
      const gp = panel.querySelector('[data-retained-weekend]'), select = panel.querySelector('[data-retained-session]');
      if (optionKey !== optionsKey) {
        optionsKey = optionKey;
        gp.replaceChildren(...weekends.map(w => new Option(w.event.start.slice(0, 4) + ' · ' + w.event.name, w.race.id)));
        select.replaceChildren(...choices.map(s => new Option(calendarSessionNames[s.type], s.id)));
      }
      gp.value = selectedWeekend?.race.id ?? ''; select.value = selected?.id ?? '';
      gp.disabled = !weekends.length; select.disabled = !choices.length;
      if (selected) void ensureCached(selected).then(repaint);
    }
    const jobs = [selected, ...sessions].filter(Boolean);
    const job = jobs.find(s => now >= (sessionEnds.get(s.id) ?? s.end) + OPENF1_DELAY && now >= (nextChecks.get(s.id) ?? 0) &&
      !(current.session?.id === s.id && ['running', 'paused', 'waiting'].includes(current.liveStatus)));
    if (job && !loadingId) void load(job);
    return weekends;
  }
  return {
    ends, remember, recordEnd, refresh,
    async restorePrior(timeline) {
      const prior = await store.get(timeline.session.id);
      if (prior && timeline.sample(Date.now()).historyStatus.state !== 'ready' && timeline.attachHistory(prior)) remember(timeline, true);
      // The server may hold the session from its start, before this browser joined.
      const server = await loadServerHistory(timeline.session, timeline.joinedAt);
      const current = timeline.sample(Date.now()).start;
      if (server && live() === timeline && historyStart(server) < current - 60000 && timeline.attachHistory(server)) remember(timeline, true);
    },
    retry() { return load(selected, true); },
    get expiresAt() {
      const now = Date.now();
      return Math.min(...retainedWeekends(now, ends).flatMap(w => [retentionDeadline(ends.get(w.race.id) ?? w.race.end),
        ...w.sessions.map(s => (sessionEnds.get(s.id) ?? s.end) + OPENF1_DELAY)]).filter(at => at > now));
    },
    get session() { return selected; }, get weekend() { return selectedWeekend; },
    timeline() { return currentTimeline(selected?.id); },
    mount(element) {
      panel = element; optionsKey = '';
      panel.querySelector('[data-retained-weekend]').onchange = event => { weekendId = event.target.value; sessionId = ''; refresh(); repaint(); };
      panel.querySelector('[data-retained-session]').onchange = event => { sessionId = event.target.value; refresh(); repaint(); };
      panel.querySelector('[data-retained-retry]').onclick = () => void load(selected, true);
      refresh();
    },
    paint() {
      if (!panel) return;
      const end = selectedWeekend && ends.get(selectedWeekend.race.id);
      const until = selectedWeekend && calendarTime(retentionDeadline(end ?? selectedWeekend.race.end) - 1);
      panel.querySelector('[data-retained-until]').textContent = until
        ? (end == null ? '종료 시각 확인 전 임시 기한 · ' : '전체 세션 보존 기한 · ') + until.date + ' 23:59 KST' : '보존 기간 내 세션이 없는 상태입니다.';
      const metadata = currentTimeline(selected?.id)?.openF1Metadata;
      const status = statuses.get(selected?.id);
      const eligible = selected && Date.now() >= (sessionEnds.get(selected.id) ?? selected.end) + OPENF1_DELAY;
      panel.querySelector('[data-retained-status]').textContent = unsaved.has(selected?.id)
        ? '기기에 저장하지 못했습니다. 이 탭을 닫으면 최근 기록이 사라질 수 있습니다.' : status?.message ?? (metadata ? 'OpenF1 보완 기록을 표시합니다.'
        : eligible ? 'OpenF1 보완 순서 대기입니다.' : '세션 종료 30분 후 보완 대기입니다.');
      panel.querySelector('[data-retained-retry]').hidden = !eligible || Boolean(loadingId) || !['pending', 'error'].includes(status?.state);
    },
    unmount() { remember(live(), true); panel = undefined; },
    dispose() { panel = undefined; stop(); },
  };
}
