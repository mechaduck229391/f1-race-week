import { createTiming, consumeTiming } from './race-week-timing.js';
import { updateSessionClock } from './race-week-clock.js';

const copy = value => structuredClone(value);
const historyStart = history => history.historical ? Math.min(history.first, historyStart(history.historical)) : history.first;
function historyCovers(history, at) {
  if (!history) return false;
  return at >= history.first && at <= history.end && !(history.gaps ?? []).some(g => at > g.start && at < g.end) || historyCovers(history.historical, at);
}
function fillMissing(primary, secondary) {
  const result = copy(primary);
  for (const [key, value] of Object.entries(secondary ?? {})) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
    if (!Object.hasOwn(result, key) || result[key] === undefined) result[key] = copy(value);
    else if (value && result[key] && typeof value === 'object' && typeof result[key] === 'object' && !Array.isArray(value)) {
      result[key] = fillMissing(result[key], value);
    }
  }
  return result;
}
function apply(state, event, session) {
  consumeTiming(state, event.updates, event.at, session.type);
  if (event.updates.HistorySource !== 'openf1') updateSessionClock(state.clock, event.updates.ExtrapolatedClock, {
    type: session.type, part: state.part, phase: event.phase, now: event.at, start: session.start,
  });
}

// Receipt-time journal: the first subscription snapshot is the earliest known
// state, not a fabricated history from before this browser joined the feed.
export function createLiveTimeline(session, { maxEvents = 20000, maxAge = 4 * 3600000, checkpointEvery = 250 } = {}) {
  let live = createTiming(), events = [], checkpoints = [], serial = 0;
  let first, edge, phase, online = false, mode = 'live', speed = 1, base, anchor;
  let playback, playbackIndex, playbackAt, truncated = false;
  let disconnectedAt, gaps = [];
  let historical, historicalPlayback;
  let openf1, supplement, supplementTimeline, merged;
  let historyStatus = { state: 'idle' };
  function invalidate() { playback = undefined; playbackIndex = undefined; playbackAt = undefined; }
  function bounds(now) {
    const end = edge == null ? undefined : online && phase !== 'finished' ? Math.max(edge, now) : edge;
    const primaryStart = historical ? Math.min(first, historyStart(historical)) : first;
    return { start: supplement ? Math.min(primaryStart, supplement.first) : primaryStart,
      end: supplement && !online ? Math.max(end, supplement.end) : end };
  }
  function cursor(now) {
    const { start, end } = bounds(now);
    if (start == null) return undefined;
    if (mode === 'live') return end;
    const at = Math.max(start, Math.min(end, base + (mode === 'play' ? Math.max(0, now - anchor) * speed : 0)));
    if (mode === 'play' && at >= end) {
      if (online && phase !== 'finished') { mode = 'live'; speed = 1; }
      else move('pause', end, now);
    }
    return at;
  }
  function move(nextMode, at, now) { base = at; anchor = now; mode = nextMode; }
  function snapshot() {
    const snapshots = edge != null && (checkpoints.at(-1)?.id !== serial || checkpoints.at(-1)?.at !== edge)
      ? [...checkpoints, { id: serial, at: edge, phase, state: live }] : checkpoints;
    return { sessionId: session.id, first, end: edge, events, checkpoints: snapshots, truncated, gaps, openf1 };
  }
  const api = {
    session,
    get hasData() { return first != null; },
    get joinedAt() { return first; },
    setHistoryStatus(value) { historyStatus = { ...value }; },
    get openF1Metadata() { return supplement?.openf1 ?? openf1; },
    exportRetained() { return copy({ ...snapshot(), historical, supplement }); },
    // IDBObjectStore.put clones its argument synchronously. Only build this view inside the transaction.
    putRetained(store) {
      store.put({ id:session.id, history:{ ...snapshot(), historical, supplement } });
    },
    attachSupplement(history) {
      if (history?.sessionId !== session.id || !history.openf1) return false;
      if (!this.hasData) return this.restoreHistory(history);
      const candidate = createLiveTimeline(session);
      if (!candidate.restoreHistory(history)) return false;
      supplement = copy(history); supplementTimeline = candidate; merged = undefined;
      historyStatus = { state: 'ready', source: 'openf1', missingTopics: history.missingTopics ?? [] };
      return true;
    },
    restoreHistory(history) {
      if (history?.sessionId !== session.id || !Number.isFinite(history.first) ||
        !Number.isFinite(history.end) || history.end < history.first || !history.checkpoints?.length ||
        history.checkpoints[0].at !== history.first || !Array.isArray(history.events) ||
        history.checkpoints.at(-1).at !== history.end) return false;
      const restored = copy(history);
      first = restored.first; edge = restored.end;
      events = restored.events; checkpoints = restored.checkpoints;
      const last = checkpoints.at(-1);
      live = copy(last.state); serial = last.id; phase = last.phase;
      historical = restored.historical; historicalPlayback = undefined;
      openf1 = restored.openf1;
      supplement = undefined; supplementTimeline = undefined; merged = undefined;
      truncated = Boolean(restored.truncated); gaps = restored.gaps ?? [];
      online = false; mode = 'live'; speed = 1; invalidate();
      historyStatus = { state: 'ready', source: openf1 ? 'openf1' : undefined, missingTopics: restored.missingTopics ?? [] };
      if (restored.supplement) this.attachSupplement(restored.supplement);
      return true;
    },
    exportHistory() { return copy(snapshot()); },
    attachHistory(history) {
      if (history.sessionId !== session.id || first == null || !Number.isFinite(history.first) ||
        !Number.isFinite(history.end) || history.first >= first || history.end >= first ||
        !history.checkpoints?.length || history.checkpoints[0].at !== history.first ||
        history.checkpoints.some(c => c.at > history.end) || history.events.some(e => e.at > history.end)) return false;
      historical = history;
      historicalPlayback = undefined;
      // Backfill only verified full-lap records; never overwrite the live order, clock or sectors.
      for (const [number, line] of Object.entries(history.checkpoints.at(-1).state.lines)) {
        if (line.personalLaps && live.lines[number]) {
          live.lines[number].personalLaps = { ...line.personalLaps, ...live.lines[number].personalLaps };
        }
      }
      historyStatus = { state: 'ready', missingTopics: history.missingTopics ?? [] };
      return true;
    },
    record(updates, nextPhase, now) {
      const at = Math.max(edge ?? now, now);
      phase = nextPhase ?? phase;
      const event = { id: ++serial, at, phase, updates: copy(updates) };
      apply(live, event, session);
      edge = at;
      if (first == null) {
        first = at;
        checkpoints.push({ id: serial, at, phase, state: copy(live) });
      } else {
        events.push(event);
        if (serial - checkpoints.at(-1).id >= checkpointEvery) checkpoints.push({ id: serial, at, phase, state: copy(live) });
      }
      const cutoff = Math.max(at - maxAge, events.length > maxEvents ? events[events.length - maxEvents].at : first);
      const keep = checkpoints.findLastIndex(c => c.at <= cutoff);
      if (keep > 0) {
        checkpoints = checkpoints.slice(keep);
        first = checkpoints[0].at;
        events = events.filter(e => e.id > checkpoints[0].id);
        truncated = true;
        gaps = gaps.filter(gap => gap.end >= first);
        invalidate();
      }
      return live;
    },
    connected(value, now) {
      if (online && !value && edge != null && phase !== 'finished') {
        edge = Math.max(edge, now);
        disconnectedAt = edge;
      }
      if (value && disconnectedAt != null) {
        gaps.push({ start: disconnectedAt, end: now });
        disconnectedAt = undefined;
      }
      online = value;
    },
    seek(at, now) {
      const { start, end } = bounds(now);
      if (start == null || !Number.isFinite(at)) return;
      move('pause', Math.max(start, Math.min(end, at)), now);
    },
    toggle(now) {
      const at = cursor(now);
      if (at != null) move(mode === 'pause' ? 'play' : 'pause', at, now);
    },
    setSpeed(value, now) {
      if (![1, 2, 5, 10].includes(value)) return;
      const at = cursor(now);
      if (at == null) return;
      const nextMode = mode === 'live' ? 'live' : mode;
      move(nextMode, at, now);
      speed = nextMode === 'live' ? 1 : value;
    },
    goLive() { mode = 'live'; speed = 1; },
    sample(now) {
      const at = cursor(now);
      const range = bounds(now);
      if (at == null) return { ...range, mode, speed, online, truncated, historyStatus };
      if (historical && at < first) {
        let history = historical;
        while (history.historical && at < history.first) history = history.historical;
        const dataAt = Math.min(at, history.end);
        if (!historicalPlayback || historicalPlayback.history !== history || dataAt < historicalPlayback.at) {
          const checkpoint = history.checkpoints.findLast(c => c.at <= dataAt) ?? history.checkpoints[0];
          historicalPlayback = { history, at: checkpoint.at, id: checkpoint.id, phase: checkpoint.phase, timing: copy(checkpoint.state) };
        }
        for (const event of history.events) {
          if (event.at > dataAt) break;
          if (event.id > historicalPlayback.id) {
            apply(historicalPlayback.timing, event, session);
            historicalPlayback.id = event.id;
            historicalPlayback.phase = event.phase;
          }
        }
        historicalPlayback.at = dataAt;
        const gap = history.gaps?.find(gap => dataAt > gap.start && dataAt < gap.end);
        return { ...range, at, dataAt: gap?.start ?? dataAt, missing: at > history.end || Boolean(gap),
          mode, speed, online, truncated: truncated || history.truncated, historyStatus,
          phase: historicalPlayback.phase, timing: historicalPlayback.timing };
      }
      let selectedPhase = phase;
      if (mode !== 'live') {
        if (!playback || at < playbackAt) {
          const checkpoint = checkpoints.findLast(c => c.at <= at) ?? checkpoints[0];
          playback = copy(checkpoint.state);
          playbackIndex = checkpoint.id;
          playbackAt = checkpoint.at;
        }
        selectedPhase = checkpoints.findLast(c => c.id <= playbackIndex)?.phase;
        for (const event of events) {
          if (event.id > playbackIndex && event.at <= at) {
            apply(playback, event, session);
            playbackIndex = event.id;
          }
          if (event.id <= playbackIndex) selectedPhase = event.phase;
          if (event.at > at) break;
        }
        playbackAt = at;
      }
      const gap = gaps.find(gap => at > gap.start && at < gap.end);
      return { ...range, at, dataAt: gap?.start ?? at, missing: Boolean(gap), mode, speed, online, truncated, historyStatus, phase: selectedPhase,
        timing: mode === 'live' ? live : playback };
    },
  };
  const primarySample = api.sample;
  api.sample = now => {
    const at = cursor(now);
    if (!supplementTimeline || at == null || at < supplement.first || at > supplement.end) return primarySample(now);
    supplementTimeline.seek(at, now);
    const extra = supplementTimeline.sample(now);
    const covered = at >= first && at <= edge && !gaps.some(g => at > g.start && at < g.end) || historyCovers(historical, at);
    if (!covered) return { ...extra, ...bounds(now), at, mode, speed, online, historyStatus, source: 'openf1' };
    const own = primarySample(now);
    if (!merged || merged.at !== at || merged.serial !== serial || merged.timing !== own.timing) {
      // Only append absent driver/field/lap records. Existing values, including null/false,
      // explicit deletions and original notice identities always take precedence.
      const combined = copy(own.timing);
      for (const key of ['drivers', 'lines', 'stats', 'stints', 'tyres', 'app', 'observed']) {
        combined[key] = fillMissing(own.timing[key] ?? {}, extra.timing[key]);
      }
      const notices = new Map();
      for (const value of [...Object.values(extra.timing.notices), ...Object.values(own.timing.notices)]) {
        notices.set((value.Utc ?? '') + '|' + value.Message, value);
      }
      combined.notices = Object.fromEntries([...notices.values()].sort((a, b) =>
        (Date.parse(a.Utc) || 0) - (Date.parse(b.Utc) || 0)).map((value, index) => [index, value]));
      merged = { at, serial, timing: own.timing, combined };
    }
    return { ...own, timing: merged.combined, source: 'mixed', historyStatus };
  };
  return api;
}

export const liveTimelineMarkup = `<div class="replay-controls live-timeline" aria-label="실시간 세션 되돌려 보기">
  <div class="replay-buttons">
    <button type="button" data-live-toggle disabled>일시정지</button>
    <button type="button" data-live-edge disabled>LIVE</button>
    <label>재생 속도 <select data-live-speed disabled aria-label="실시간 기록 재생 속도"><option value="1">1×</option><option value="2">2×</option><option value="5">5×</option><option value="10">10×</option></select></label>
    <output data-live-offset aria-live="polite">기록 수신 대기</output>
  </div>
  <label class="replay-progress">저장 구간 <input type="range" min="0" max="1" value="0" step="1" data-live-seek disabled aria-label="실시간 세션 재생 시점"></label>
  <p class="live-timeline-range" data-live-range></p>
  <p class="replay-note" data-live-history role="status" aria-live="polite">라이브 연결 후 이전 기록을 확인합니다.</p>
  <button type="button" data-live-history-retry hidden>이전 기록 다시 불러오기</button>
  <p class="replay-note" data-live-note>라이브를 먼저 표시하고, 제공되는 이전 기록은 뒤에서 불러옵니다.</p>
</div>`;

const duration = ms => {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
};
const time = ms => new Date(ms).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
export function bindLiveTimeline(panel, getTimeline, paint, now = Date.now) {
  panel.querySelector('[data-live-toggle]').onclick = () => { getTimeline()?.toggle(now()); paint(); };
  panel.querySelector('[data-live-edge]').onclick = () => { getTimeline()?.goLive(); paint(); };
  panel.querySelector('[data-live-seek]').oninput = event => {
    const timeline = getTimeline(), at = now(), start = timeline?.sample(at).start;
    if (start != null) timeline.seek(start + Number(event.target.value), at);
    paint();
  };
  panel.querySelector('[data-live-speed]').onchange = event => { getTimeline()?.setSpeed(Number(event.target.value), now()); paint(); };
}
export function paintLiveTimeline(panel, sample = {}, stale = false) {
  const ready = sample.at != null;
  const find = key => panel.querySelector('[data-live-' + key + ']');
  for (const key of ['toggle', 'seek']) find(key).disabled = !ready;
  find('edge').disabled = !ready || sample.mode === 'live';
  find('speed').disabled = !ready || sample.mode === 'live';
  find('toggle').textContent = sample.mode === 'pause' ? '재생' : '일시정지';
  find('speed').value = String(sample.speed ?? 1);
  find('edge').setAttribute('aria-pressed', String(sample.mode === 'live'));
  find('offset').textContent = !ready ? '기록 수신 대기' : sample.mode === 'live'
    ? stale ? '새 기록 수신 대기' : sample.online && sample.phase !== 'finished' ? 'LIVE · 현재 시점' : '마지막 수신 시점'
    : (sample.mode === 'pause' ? '일시정지 · ' : sample.speed + '× 재생 · ') + duration(sample.end - sample.at) + ' 이전';
  if (ready) {
    find('seek').min = '0';
    find('seek').max = String(Math.max(1, sample.end - sample.start));
    find('seek').value = String(sample.at - sample.start);
    find('seek').setAttribute('aria-valuetext', time(sample.at) + ' KST');
    find('range').textContent = time(sample.start) + ' – ' + time(sample.end) + ' KST · 선택 ' + time(sample.at);
  } else find('range').textContent = '';
  const history = sample.historyStatus ?? { state: 'idle' };
  find('history').textContent = history.state === 'loading'
    ? '이전 기록 불러오는 중' + (history.total ? ' · ' + history.completed + '/' + history.total : '') + ' · 라이브는 계속 갱신됩니다.'
    : history.state === 'post-session' ? '이전 빈 구간은 세션 종료 30분 후 OpenF1 공개 기록으로 보완합니다.'
    : history.state === 'ready' && history.source === 'openf1' ? 'OpenF1 보완 기록 · 기존 수신 기록 우선 · 제공되지 않는 항목은 자료 대기입니다.'
    : history.state === 'ready' ? '이전 기록 불러오기 완료 · 저장 구간에서 선택할 수 있습니다.' +
      (history.missingTopics?.length ? ' 일부 항목은 자료 대기입니다.' : '')
    : history.state === 'authentication-required' ? '이전 기록 인증 필요 · 공식 과거 기록에 접근 가능한 F1 계정 연결이 필요합니다. 현재 확보한 기록은 계속 표시합니다.'
    : history.state === 'access-denied' ? '이전 기록 접근 거절 · 공식 기록 제공처에서 요청을 거절한 상태입니다. 현재 확보한 기록은 계속 표시합니다.'
    : history.state === 'unavailable' ? '이전 기록 자료 대기 · 제공되는 이전 기록이 없어 접속 후 기록부터 재생 가능합니다.'
    : history.state === 'error' ? '이전 기록 연결 실패 · 라이브는 계속 갱신됩니다.'
    : '라이브 연결 후 이전 기록을 확인합니다.';
  find('history-retry').hidden = !['unavailable', 'error'].includes(history.state);
  find('note').textContent = (history.state === 'ready' ? '불러온 이전 기록과 접속 후 기록을 재생할 수 있습니다. ' : '현재 확보된 구간부터 재생할 수 있습니다. ') +
    (history.source === 'openf1' ? 'OpenF1 랩 시작 시각은 근사값이며 섹터 기록은 랩 완료 시점에 보완됩니다. 미니섹터 변화·세션 시계는 복원하지 않습니다. ' : '') +
    (sample.truncated ? '저장 한도로 오래된 기록 일부가 제외된 상태입니다. ' : '') +
    (sample.missing ? '선택 시점의 기록이 없어 직전에 확인된 기록을 표시합니다.' : sample.phase === 'finished' ? '세션 종료 후에도 저장 구간을 재생할 수 있습니다.' :
      ready && !sample.online ? '연결이 끊긴 구간의 새 기록은 수신할 수 없습니다.' : '과거 기록을 보는 동안에도 최신 데이터는 계속 수집됩니다.');
}
