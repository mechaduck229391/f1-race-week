const statusModes = { '4': 'sc', '5': 'red', '6': 'vsc', '7': 'vscEnding' };
const neutralised = new Set(['sc', 'scEnding', 'vsc', 'vscEnding']);
const flags = {
  sc: ['SAFETY CAR', 'yellow'],
  scEnding: ['SAFETY CAR ENDING', 'yellow'],
  vsc: ['VSC', 'yellow'],
  vscEnding: ['VSC ENDING', 'yellow'],
  red: ['RED FLAG', 'red'],
  chequered: ['CHEQUERED FLAG', 'chequered'],
  green: ['GREEN FLAG', 'green'],
};
const positiveLap = value => /^\d+$/.test(value ?? '') && Number(value) > 0 ? Number(value) : undefined;

export function createRaceControl() {
  return { mode: '', lastMessage: -1 };
}

function readTrack(state, status, lap, lines) {
  if (!status || status === state.track) return;
  const previousTrack = state.track;
  state.track = status;
  if (Object.hasOwn(statusModes, status)) {
    state.mode = statusModes[status];
    state.greenBaseline = undefined;
    state.deployedLap = status === '6' && previousTrack ? lap : undefined;
  } else if (status === '1') {
    if (neutralised.has(state.mode)) {
      state.mode = 'green';
      state.greenBaseline = Object.fromEntries(Object.entries(lines).map(([number, line]) =>
        [number, line.sectorOneCompletions ?? 0]));
    } else if (state.mode !== 'green') {
      state.mode = '';
    }
  }
}

function readMessages(state, messages, lap) {
  for (const [key, entry] of Object.entries(messages ?? {})) {
    if (!/^\d+$/.test(key) || Number(key) <= state.lastMessage || !entry) continue;
    state.lastMessage = Number(key);
    const text = String(entry.Message ?? '').toUpperCase();
    if (entry.Flag === 'CHEQUERED' || text === 'CHEQUERED FLAG') state.mode = 'chequered';
    const status = String(entry.Status ?? '').toUpperCase();
    const mode = String(entry.Mode ?? '').toUpperCase();
    const virtual = mode === 'VSC' || mode === 'VIRTUAL SAFETY CAR' || /^(VSC|VIRTUAL SAFETY CAR)\b/.test(text);
    const safety = !virtual && (mode === 'SAFETY CAR' || /^SAFETY CAR\b/.test(text));
    const deployed = status === 'DEPLOYED' || /\bDEPLOYED\b/.test(text);
    const ending = ['IN THIS LAP', 'ENDING'].includes(status) || /\b(?:IN THIS LAP|ENDING)\b/.test(text);
    if (safety && state.track === '4') {
      if (ending) state.mode = 'scEnding';
      else if (deployed) state.mode = 'sc';
    }
    if (virtual && state.track === '6') {
      if (deployed) {
        state.mode = 'vsc';
        state.deployedLap = positiveLap(entry.Lap) ?? state.deployedLap ?? lap;
      } else if (ending) {
        state.mode = 'vscEnding';
      }
    }
  }
}

export function updateRaceControl(state, updates, lines) {
  if (Object.hasOwn(updates.LapCount ?? {}, 'TotalLaps')) {
    state.total = positiveLap(updates.LapCount.TotalLaps);
  }
  if (Object.hasOwn(updates.LapCount ?? {}, 'CurrentLap')) {
    state.feedLap = positiveLap(updates.LapCount.CurrentLap);
  }
  const [number, leader] = Object.entries(lines).find(([, line]) => Number(line.Position) === 1) ?? [];
  const completed = leader?.counters?.TimingDataF1?.laps ?? leader?.counters?.TimingData?.laps;
  const lap = Math.max(state.feedLap ?? 0, completed == null ? 0 : completed + 1);
  state.lap = lap ? Math.min(lap, state.total ?? lap) : undefined;
  readTrack(state, String(updates.TrackStatus?.Status ?? ''), state.lap, lines);
  readMessages(state, updates.RaceControlMessages?.Messages, state.lap);
  if (state.mode === 'chequered' && !state.finishBaseline) {
    state.finishBaseline = Object.fromEntries(Object.entries(lines).map(([number, line]) =>
      [number, line.counters?.TimingDataF1?.laps ?? line.counters?.TimingData?.laps ?? 0]));
  }
  if (state.mode === 'green' && number && leader.sectorOneCompletions > (state.greenBaseline[number] ?? 0)) {
    state.mode = '';
    state.greenBaseline = undefined;
  }
}

export function raceHeader(state) {
  const flag = state.mode === 'vsc' && state.lap && state.lap === state.deployedLap
    ? ['VSC DEPLOY', 'yellow'] : flags[state.mode] ?? [];
  return { lap: state.lap, total: state.total, flag: flag[0], tone: flag[1] };
}
