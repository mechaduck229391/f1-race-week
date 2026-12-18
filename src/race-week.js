import { calendarTime } from './race-calendar.js';
import { connectLiveFeed, sessionTopics, timingTopics } from './f1-live-feed.js';
import { matchFeedSession, nextRaceSession, raceWeekAt, sessionCountdown, sessionPhase } from './race-week-state.js';
import { createTiming, showsPositionChange, timingBoard } from './race-week-timing.js';
import { raceHeader } from './race-week-control.js';
import { clockRemaining, formatSessionClock, sessionClockDuration } from './race-week-clock.js';
import { noticesMarkup, paintNotices, recentNotices } from './race-week-notices.js';

import { createLiveTimeline, liveTimelineMarkup, bindLiveTimeline, paintLiveTimeline } from './race-week-live-timeline.js';
import { createRetainedView, retainedMarkup } from './race-week-retained-view.js';

const names = { fp1: 'FP1', fp2: 'FP2', fp3: 'FP3', q: 'QUALIFYING', sq: 'SPRINT QUALIFYING', sprint: 'SPRINT', race: 'RACE' };
const sessionName = (type, part) => type === 'q' && part ? names.q + ' · Q' + part :
  type === 'sq' && part ? names.sq + ' · SQ' + part : names[type] ?? '';
const emptyBoard = { rows: [], fastest: [] };
const writeText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
const receiptTime = new Intl.DateTimeFormat('ko-KR', { timeZone:'Asia/Seoul', timeStyle:'medium', hour12:false });

function hasRecord(updates) {
  return Number(updates.LapCount?.CurrentLap) > 0 ||
    [updates.TimingData, updates.TimingDataF1, updates.TimingStats, updates.TimingAppData].some(data =>
      Object.entries(data?.Lines ?? {}).some(([number, line]) => /^\d+$/.test(number) &&
        line && typeof line === 'object' && Object.keys(line).some(key =>
          ['Position','NumberOfLaps','Sectors','LastLapTime','BestLapTime','GapToLeader','IntervalToPositionAhead',
            'PersonalBestLapTime','Stints','InPit','PitOut','Retired','DidNotStart','Disqualified'].includes(key) && line[key] != null)));
}

function describe(view, connection, hasRows, redFlag) {
  if (!view.active) {
    if (view.next) return ['주말 대기', 'FP1 예정 시작 15분 전부터 RACE WEEK 탭이 활성화됩니다.'];
    if (view.finished) return ['레이스 종료', '이번 그랑프리 주말이 종료되었습니다.'];
    return ['일정 대기', '예정된 세션 시간이 캘린더에 등록되면 여기에 표시됩니다.'];
  }
  if (!view.session) return ['다음 세션 대기', ''];
  if (redFlag) return ['세션 중단', '세션 재개를 기다리고 있습니다.'];
  if (view.liveStatus === 'paused') return ['세션 중단 또는 휴식', '세션 재개를 기다리고 있습니다.'];
  if (view.liveStatus === 'running' && connection === 'connected') {
    if (hasRows) return ['라이브', ''];
    return ['타이밍 수신 대기', '공식 피드에서 선수별 기록을 기다리고 있습니다.'];
  }
  if (view.session.type === 'race' && Date.now() >= view.session.end) {
    return ['레이스 종료 확인 대기', '실제 종료 상태는 공식 F1 Live Timing에서 확인할 수 있습니다.'];
  }
  if (connection === 'unavailable') return ['라이브 피드 연결 불가', '공식 F1 Live Timing에서 세션 상태를 확인할 수 있습니다.'];
  if (view.beforeStart || view.liveStatus === 'waiting') {
    return ['세션 시작 대기', '공식 피드의 세션 시작 신호를 기다리고 있습니다.'];
  }
  if (connection === 'connected') return ['세션 신호 대기', '공식 피드에서 현재 세션의 상태를 기다리고 있습니다.'];
  return ['공식 피드 확인 중', '세션 상태를 불러오고 있습니다.'];
}

export function createRaceWeek(main, navLink, countdown) {
  const observedPhases = new Map();
  let stopFeed;
  let sessionId;
  let feedInfo;
  let feedSession;
  let timing;
  let connection = 'idle';
  let timer;
  let paintTimer;
  let clockTimer;
  let boardModule, boardState, lastRecordAt;
  let mountId = 0;
  let panel;
  let includeTiming;
  let mounted = false;
  let timeline;
  let timelineTimer;

  const retained = createRetainedView({ live: () => timeline, view: () => raceWeekAt(Date.now(), observedPhases), repaint: queuePaint });

  function startHistory(retry = false) {
    if (!panel || !timeline?.hasData) return;
    if (!timeline.openF1Metadata && timeline.sample(Date.now()).historyStatus.state !== 'ready') {
      timeline.setHistoryStatus({ state: 'post-session' });
    }
    if (retry) void retained.retry();
    retained.refresh();
    queuePaint();
  }

  function paintClock(element, clock, waitingDuration, now = Date.now(), animate = true) {
    clearTimeout(clockTimer);
    if (element.hidden) return;
    const remaining = clock ? clockRemaining(clock, now) ?? waitingDuration : waitingDuration;
    writeText(element, formatSessionClock(remaining));
    if (animate && clock?.running && remaining > 0) {
      clockTimer = setTimeout(() => paintClock(element, clock, waitingDuration), remaining % 1000 || 1000);
    }
  }

  function paint() {
    clearTimeout(paintTimer);
    paintTimer = undefined;
    if (!panel) return;
    const now = Date.now();
    const view = raceWeekAt(now, observedPhases);
    const selectedSession = retained.session;
    const selectedTimeline = retained.timeline();
    const type = selectedSession?.type;
    const sample = selectedTimeline?.sample(now);
    const receiving = Boolean(sample?.timing && selectedSession?.id === selectedTimeline.session.id);
    const displayed = receiving ? sample.timing : timing;
    const displayAt = receiving ? sample.dataAt : now;
    const reviewing = receiving && sample.mode !== 'live';
    // Replay mutates its cursor. Live rows only change on receipt or a sector expiry.
    const dirty = !boardState || boardState.timing !== displayed || boardState.type !== type ||
      reviewing || boardState.reviewing || displayAt >= boardState.board.nextUpdate;
    if (dirty) boardState = { timing:displayed, type, reviewing,
      board:receiving ? timingBoard(displayed, type, displayAt) : emptyBoard };
    const { board } = boardState;
    const race = receiving ? raceHeader(displayed.control) : {};
    const redFlag = race.flag === 'RED FLAG';
    let [label, detail] = describe(view, connection, board.rows.length > 0, redFlag);
    if (selectedSession && selectedSession.id !== view.session?.id && !receiving) {
      label = '세션 기록 · 자료 대기'; detail = '';
    }
    if (reviewing) {
      label = sample.mode === 'pause' ? '과거 기록 · 일시정지' : '과거 기록 재생';
      detail = sample.missing ? '선택 시점의 기록이 없어 직전에 확인된 기록을 표시합니다.'
        : '선수 기록·섹터·플래그·FIA 공지는 선택 시점 기준입니다.';
    } else if (receiving && !sample.online) {
      label = sample.phase === 'finished' ? '세션 종료 · 저장 기록' : '연결 대기 · 저장 기록';
      detail = 'LIVE 버튼은 마지막으로 수신한 기록으로 복귀합니다.';
    }
    const active = receiving && selectedTimeline === timeline && !reviewing && !redFlag &&
      sample.online && sample.phase === 'running' && view.liveStatus === 'running';
    const stale = active && (lastRecordAt == null || now - lastRecordAt >= 35000);
    if (stale) {
      label = '타이밍 수신 대기';
      detail = lastRecordAt == null ? '현재 세션의 기록을 기다리고 있습니다.' :
        '마지막 기록 수신 ' + receiptTime.format(lastRecordAt) + ' KST · 공식 타이밍을 확인하세요.';
    }
    paintLiveTimeline(panel, receiving ? sample : undefined, stale);
    retained.paint();
    const { event } = retained.weekend ?? view.weekend ?? {};
    writeText(panel.querySelector('h2'), event ? event.name + ' 그랑프리' : '그랑프리 일정');
    const session = sessionName(type, receiving ? displayed.part : undefined);
    writeText(panel.querySelector('[data-session]'), session);
    const status = panel.querySelector('[data-status]');
    writeText(status, label);
    status.dataset.live = String(Boolean(active && !stale && board.rows.length && connection === 'connected'));
    writeText(panel.querySelector('[data-detail]'), detail);
    const next = nextRaceSession(now, observedPhases);
    const upcoming = main.querySelector('[data-next]');
    upcoming.hidden = !next;
    if (next) {
      const start = calendarTime(next.start);
      const time = upcoming.querySelector('time');
      time.dateTime = next.id;
      writeText(upcoming.querySelector('strong'), sessionName(next.type));
      writeText(time, start.date + ' ' + start.time + ' KST');
    }
    const heading = panel.querySelector('.panel-heading');
    heading.dataset.flag = race.tone ?? '';
    const flag = heading.querySelector('[data-race-flag]');
    flag.hidden = !race.flag;
    writeText(flag, race.flag ?? '');
    const laps = heading.querySelector('[data-race-laps]');
    laps.hidden = !receiving || !showsPositionChange(type) || !(race.lap || race.total);
    writeText(laps, (race.lap ?? '—') + ' / ' + (race.total ?? '—'));
    const clock = heading.querySelector('[data-session-clock]');
    const duration = sessionClockDuration(type, receiving ? displayed.part : undefined);
    clock.hidden = duration == null;
    const waitingDuration = view.beforeStart || view.liveStatus === 'waiting' ? duration : undefined;
    paintClock(clock, receiving ? displayed.clock : undefined, waitingDuration, displayAt, !receiving);
    if (dirty) boardModule.paintTimingBoard(panel, board, type, session);
    paintNotices(panel, receiving ? recentNotices(displayed.notices) : []);
    const waitingForRecords = !view.beforeStart || ['running', 'paused'].includes(view.liveStatus);
    const showFallback = stale || connection === 'unavailable' ||
      (connection === 'connected' && waitingForRecords && !board.rows.length);
    panel.querySelector('[data-timing-fallback]').hidden = !view.session || reviewing || !showFallback;
  }

  function queuePaint() {
    if (!panel || paintTimer) return;
    paintTimer = setTimeout(() => {
      paintTimer = undefined;
      paint();
    }, 150);
  }

  function receive(updates, timestamp) {
    if (updates.SessionInfo) {
      const patch = updates.SessionInfo;
      const previous = feedSession;
      const changedKey = patch.Key != null && patch.Key !== feedInfo?.Key;
      feedInfo = { ...(changedKey ? {} : feedInfo), ...patch };
      feedSession = matchFeedSession(feedInfo);
      if ((changedKey && previous && feedSession?.id === previous.id) ||
        (feedSession && timeline && feedSession.id !== timeline.session.id)) {
        lastRecordAt = undefined;
        timing = createTiming();
        retained.remember(timeline, true);

        timeline = undefined;
      }
    }
    // The upstream hub can return the last session's snapshot before the current session has started.
    if (!feedSession || feedSession.id !== sessionId) return;
    const rawPhase = updates.SessionStatus?.Status ?? updates.SessionInfo?.SessionStatus;
    const phase = sessionPhase(feedSession.type, rawPhase);
    if (includeTiming) {
      const fresh = !timeline;
      timeline ??= createLiveTimeline(feedSession, { maxEvents: 150000, maxAge: 24 * 3600000, checkpointEvery: 1000 });
      const now = Date.now();
      if (hasRecord(updates)) lastRecordAt = now;
      boardState = undefined;
      timing = timeline.record(updates, phase ?? observedPhases.get(sessionId), now);
      timeline.connected(connection === 'connected', now);
      if (fresh) void retained.restorePrior(timeline);
      retained.remember(timeline, phase === 'finished');
    }
    if (phase === 'finished') retained.recordEnd(feedSession, Date.parse(timestamp));
    if (phase && phase !== observedPhases.get(sessionId)) {
      observedPhases.set(sessionId, phase);
      refresh();
    } else {
      queuePaint();
    }
    startHistory();
  }

  function refresh() {
    clearTimeout(timer);
    const now = Date.now();
    const view = raceWeekAt(now, observedPhases);
    const available = retained.refresh(now);
    const next = nextRaceSession(now, observedPhases);
    const remaining = next ? next.start - now : undefined;
    writeText(countdown.querySelector('[data-countdown-session]'), next ? sessionName(next.type) + '까지' : '다음 세션');
    writeText(countdown.querySelector('[data-countdown-time]'), next ? sessionCountdown(remaining) : '일정 대기');
    navLink.hidden = !view.visible && !available.length;
    if (view.active || available.length) {
      navLink.href = '#race-week';
      navLink.removeAttribute('aria-disabled');
    } else {
      navLink.removeAttribute('href');
      navLink.setAttribute('aria-disabled', 'true');
    }

    const nextId = view.session?.id;
    const wantsTiming = Boolean(panel || timeline?.hasData);
    if (nextId !== sessionId || wantsTiming !== includeTiming) {
      stopFeed?.();
      stopFeed = undefined;
      lastRecordAt = undefined;
      sessionId = nextId;
      includeTiming = wantsTiming;
      feedInfo = undefined;
      feedSession = undefined;
      if (nextId && timeline?.session.id !== nextId) {
        retained.remember(timeline, true);

        timeline = undefined;
      }
      timeline?.connected(false, now);
      retained.remember(timeline, true);
      timing = createTiming();
      connection = 'idle';
      if (sessionId) {
        const topics = includeTiming ? [...sessionTopics, ...timingTopics] : sessionTopics;
        stopFeed = connectLiveFeed(topics, {
          onTopics: receive,
          onState(state) {
            if (state === 'connecting' && connection === 'unavailable') return;
            connection = state;
            timeline?.connected(state === 'connected', Date.now());
            if (state !== 'connected') lastRecordAt = undefined;
            boardState = undefined;
            if (state === 'unavailable') {
              feedInfo = feedSession = undefined;
              timing = createTiming();
              if (!timeline?.hasData && ['waiting', 'running', 'paused'].includes(observedPhases.get(sessionId))) {
                observedPhases.delete(sessionId);
                setTimeout(refresh, 0);
              }
            }
            queuePaint();
          },
        });
      }
    }
    queuePaint();
    const minute = next ? now + (remaining % 60_000 || 60_000) : undefined;
    const boundary = [retained.expiresAt, minute, view.next?.opens, next?.start, view.session?.end, view.weekend?.cutoff, view.weekend?.weekStart, view.weekend?.weekEnd]
      .filter(time => time > now);
    timer = setTimeout(refresh, Math.min(15_000, ...boundary.map(time => time - now)));
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
    else retained.remember(timeline, true);
  });
  window.addEventListener('pageshow', refresh);
  refresh();

  return {
    async mount(retry = false) {
      const id = ++mountId;
      if (!boardModule) {
        main.innerHTML = '<h1>RACE WEEK</h1><div class="loading" role="status">기록표를 불러오는 중…</div>';
        try {
          boardModule = await import('./race-week-board.js');
        } catch {
          if (id !== mountId) return;
          main.innerHTML = '<h1>RACE WEEK</h1><div class="panel" role="alert">기록표를 불러오지 못했습니다. <button class="source-link">다시 시도</button></div>';
          main.querySelector('button').onclick = () => this.mount(true);
          return;
        }
      }
      if (id !== mountId) return;
      const { timingBoardMarkup, officialTiming } = boardModule;
      boardState = undefined;
      clearInterval(timelineTimer);
      panel = undefined;
      mounted = true;
      main.classList.add('race-week-shell');
      main.innerHTML = '<section class="intro race-week-intro"><div><h1>RACE WEEK</h1></div>' +
        '<p class="race-week-next" data-next hidden><span>NEXT SESSION</span> <strong></strong> <time></time></p></section>' +
        '<section class="panel results race-week" aria-label="그랑프리 라이브 타이밍">' +
        '<div class="panel-heading"><div><h2></h2><p class="panel-sub" data-session></p></div>' +
        '<div class="race-week-heading-status"><span class="race-week-status" data-status role="status"></span>' +
        '<span class="race-week-race-flag" data-race-flag role="status" hidden></span>' +
        '<span class="race-week-laps" data-session-clock role="timer" aria-label="세션 남은 시간" hidden></span>' +
        '<span class="race-week-laps" data-race-laps aria-label="선두 현재 랩 / 전체 랩" hidden></span></div></div>' +
        '<p class="race-week-detail" data-detail></p>' +
        retainedMarkup + liveTimelineMarkup + noticesMarkup + timingBoardMarkup +
        '<div class="links" data-timing-fallback hidden><a class="source-link" target="_blank" rel="noopener noreferrer" href="' + officialTiming +
        '">공식 F1 Live Timing</a></div></section>';
      panel = main.querySelector('.race-week');
      retained.mount(panel);
      bindLiveTimeline(panel, () => retained.timeline(), paint);
      panel.querySelector('[data-live-history-retry]').onclick = () => retained.session?.id === timeline?.session.id ? startHistory(true) : retained.retry();
      timelineTimer = setInterval(paint, 250);
      refresh();
      paint();
      startHistory();
    },
    unmount() {
      mountId++;
      if (!mounted) return;
      mounted = false;
      clearInterval(timelineTimer);
      clearTimeout(clockTimer);
      boardState = undefined;
      main.classList.remove('race-week-shell');
      retained.unmount();
      panel = undefined;
      refresh();
    },
  };
}
