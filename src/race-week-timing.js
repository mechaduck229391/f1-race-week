import { createRaceControl, updateRaceControl } from './race-week-control.js';
import { updateNotices } from './race-week-notices.js';
import { recordSector, raceSectorReadings, nextSectorClear } from './race-week-sector-display.js';
import { recordPersonalLap, personalLapSectors } from './race-week-personal-best.js';

const sectorIndexes = [0, 1, 2];
const timingTopics = ['TimingData', 'TimingDataF1'];
const segmentTones = { 2048: 'yellow', 2049: 'green', 2051: 'purple' };
const timingFields = [
  'Position', 'Line', 'LastLapTime', 'BestLapTime', 'GapToLeader', 'IntervalToPositionAhead',
  'TimeDiffToFastest', 'TimeDifftoPositionAhead', 'TimeDiffToPositionAhead', 'Stats',
  'Status', 'Retired', 'DidNotStart', 'Disqualified', 'InPit', 'PitOut', 'KnockedOut', 'BestLapTimes',
];
const nonFinish = {
  DNF: 'DNF', RET: 'DNF', RETIRED: 'DNF', DIDNOTFINISH: 'DNF',
  DNS: 'DNS', DIDNOTSTART: 'DNS', DSQ: 'DSQ', DQ: 'DSQ', DISQUALIFIED: 'DSQ', EXCLUDED: 'DSQ',
};
const reasonPatterns = {
  DNF: /\b(?:retired|withdrawn|retirement)\b.*\b(?:due to|because of|with)\b/i,
  DNS: /\b(?:will not start|did not start|non-starter|dns)\b.*\b(?:due to|because of|with)\b/i,
  DSQ: /\b(?:disqualified|excluded|dsq)\b.*\b(?:for|due to|because of|following)\b/i,
};
const compounds = new Set(['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET']);
const isNumber = value => /^\d{1,3}$/.test(value ?? '');
const positive = value => isNumber(value) && Number(value) > 0 ? Number(value) : undefined;
const whole = value => /^\d+$/.test(value ?? '') ? Number(value) : undefined;
const valueOf = value => typeof value === 'object' ? value?.Value : value;
const isTrue = value => ['true', '1'].includes(String(value).toLowerCase());
const isFalse = value => ['false', '0'].includes(String(value).toLowerCase());
const tyreMarker = value => isTrue(value) ? 'NEW' : isFalse(value) ? 'USED' : '';
const driverColour = driver => /^[a-f\d]{6}$/i.test(driver?.TeamColour ?? '') ? driver.TeamColour : undefined;

export function createTiming() {
  return { drivers: {}, lines: {}, app: {}, stats: {}, stints: {}, tyres: {}, observed: {}, reasons: {},
    segmentCounts: [0, 0, 0], part: 0, entries: {}, control: createRaceControl(), clock: {}, notices: {} };
}

export function showsPositionChange(type) {
  return type === 'race' || type === 'sprint';
}

function mergePatch(base, patch) {
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const previous = base[key];
    base[key] = value && typeof value === 'object'
      ? mergePatch(!Array.isArray(value) && previous && typeof previous === 'object' ? previous : {}, value)
      : value;
  }
  return base;
}

function readTime(value) {
  const match = /^(?:(\d+):)?(\d+)\.(\d{3})$/.exec(value ?? '');
  if (!match) return undefined;
  const ms = Number(match[1] ?? 0) * 60_000 + Number(match[2]) * 1_000 + Number(match[3]);
  return ms > 0 ? { value, ms } : undefined;
}

function updateSectors(state, number, line, patches, useSegments, reset, laps, now) {
  for (const index of sectorIndexes) {
    const incoming = patches?.[index];
    if (!incoming) continue;
    const { Segments, ...patch } = incoming;
    const sectors = line.Sectors ??= {};
    const sector = sectors[index] ??= {};
    const freshS1 = index === 0 && useSegments && !reset && readTime(patch.Value) &&
      (laps == null ? patch.Value !== sector.Value : line.sectorOneLap !== laps);
    if (freshS1) {
      line.sectorOneCompletions = (line.sectorOneCompletions ?? 0) + 1;
      line.sectorOneLap = laps;
    }
    const previousSplitUpdated = index > 0 && line.sectorDisplay?.order?.[index - 1] > (line.sectorDisplay?.order?.[index] ?? 0);
    if (readTime(patch.Value) && (patch.Value !== sector.Value || freshS1 || previousSplitUpdated)) {
      recordSector(line.sectorDisplay ??= {}, index, now);
    }
    if (Object.hasOwn(patch, 'Value') && patch.Value !== sector.Value) {
      delete sector.OverallFastest;
      delete sector.PersonalFastest;
      const time = readTime(patch.Value);
      if (time) {
        const observed = state.observed[number] ??= {};
        const previous = observed[index];
        const personal = readTime(valueOf(state.stats[number]?.BestSectors?.[index]));
        const benchmark = Math.min(previous?.ms ?? Infinity, personal?.ms ?? Infinity);
        sector.improved = time.ms < benchmark || (!previous && time.ms === benchmark);
        if (!previous || time.ms < previous.ms) observed[index] = time;
      }
    }
    mergePatch(sector, patch);
    if (!useSegments || !Segments) continue;
    for (const key of Object.keys(Segments)) {
      if (/^\d{1,3}$/.test(key)) state.segmentCounts[index] = Math.max(state.segmentCounts[index], Number(key) + 1);
    }
    if (!reset) sector.Segments = mergePatch(Array.isArray(Segments) ? {} : (sector.Segments ?? {}), Segments);
  }
}

export function consumeTiming(state, updates, now = Date.now(), type) {
  const qualifying = type == null || type === 'q' || type === 'sq';
  const oldPart = state.part;
  const phaseOf = data => {
    const part = positive(data?.SessionPart);
    return part <= 3 ? part : undefined;
  };
  // Read the phase from both feeds before applying either feed's sector deltas.
  state.part = Math.max(oldPart, ...timingTopics.map(topic => phaseOf(updates[topic]) ?? 0));
  const partChanged = qualifying && oldPart > 0 && state.part > oldPart;
  if (partChanged) {
    rememberEarlierQualifyingTyres(state);
    for (const line of Object.values(state.lines)) {
      delete line.Sectors;
      delete line.sectorDisplay;
      delete line.sectorOneLap;
      delete line.personalLapRuns;
    }
  }
  updateNotices(state.notices, updates.RaceControlMessages?.Messages);
  mergePatch(state.drivers, updates.DriverList);
  mergePatch(state.app, updates.TimingAppData?.Lines);
  mergePatch(state.stats, updates.TimingStats?.Lines);
  mergePatch(state.stints, updates.TyreStintSeries?.Stints);
  for (const [number, patch] of Object.entries(updates.CurrentTyres?.Tyres ?? {})) {
    if (!isNumber(number) || !patch || typeof patch !== 'object') continue;
    const tyre = state.tyres[number] ??= {};
    if (Object.hasOwn(patch, 'Compound') && patch.Compound !== tyre.Compound) delete tyre.New;
    mergePatch(tyre, patch);
  }
  for (const topic of timingTopics) {
    const data = updates[topic];
    if (!data) continue;
    // Transition packets can still include the previous phase's final sector snapshot.
    const dataPart = phaseOf(data);
    const ignoreSectors = qualifying && (partChanged || (dataPart != null && dataPart < state.part));
    mergePatch(state.entries, data.NoEntries);
    for (const [number, patch] of Object.entries(data.Lines ?? {})) {
      if (!isNumber(number) || !patch || typeof patch !== 'object') continue;
      const line = state.lines[number] ??= {};
      const counters = line.counters ??= {};
      const counter = counters[topic] ??= {};
      const laps = whole(patch.NumberOfLaps);
      if (laps != null && laps < counter.laps) continue;
      const nextLap = laps != null && laps > counter.laps;
      const leavingPit = isTrue(patch.PitOut) && counter.pitOut === false;
      // PitOut can clear mid-lap. Keep CURRENT latched until the finish-line counter advances.
      const outLap = line.outLap ??= { active: false };
      const knownLaps = Object.values(counters).map(value => value.laps).filter(Number.isFinite);
      const completedLaps = Math.max(-1, ...knownLaps, laps ?? -1);
      if (isTrue(patch.InPit)) {
        outLap.active = false;
      } else if ((isTrue(patch.PitOut) && !isTrue(line.InPit) &&
        !isTrue(line.PitOut) && counter.pitOut !== true) ||
        (isFalse(patch.InPit) && isTrue(line.InPit) && isTrue(patch.PitOut))) {
        if (!outLap.active) {
          outLap.active = true;
          outLap.startLaps = completedLaps < 0 ? undefined : completedLaps;
        }
      } else if (outLap.active && completedLaps >= 0) {
        if (outLap.startLaps == null) outLap.startLaps = completedLaps;
        else if (completedLaps > outLap.startLaps) outLap.active = false;
      }
      if (laps != null) counter.laps = laps;
      if (Object.hasOwn(patch, 'PitOut')) counter.pitOut = isTrue(patch.PitOut);
      if (!ignoreSectors && topic === 'TimingDataF1' && sectorIndexes.some(index => patch.Sectors?.[index]?.Segments)) {
        line.hasModernSegments = true;
      }
      const useSegments = topic === 'TimingDataF1' || !line.hasModernSegments;
      const reset = useSegments && (nextLap || leavingPit);
      // A lap-counter patch can still carry the previous lap's final blocks.
      if (reset) {
        for (const sector of Object.values(line.Sectors ?? {})) delete sector.Segments;
      }
      if (state.part > 0 && state.part < 3 && isTrue(patch.KnockedOut) &&
        (state.part === 1 || isFalse(line.KnockedOut))) line.eliminatedPart ??= state.part;
      for (const key of timingFields) {
        if (Object.hasOwn(patch, key)) mergePatch(line, { [key]: patch[key] });
      }
      if (!ignoreSectors) {
        updateSectors(state, number, line, patch.Sectors, useSegments, reset, counter.laps, now);
        recordPersonalLap(line, patch, topic, counter.laps);
      }
    }
  }
  for (const message of Object.values(updates.RaceControlMessages?.Messages ?? {})) {
    const text = message?.Message;
    if (typeof text !== 'string') continue;
    const cars = [...text.matchAll(/\bCAR\s+(\d{1,3})\b/gi)];
    const number = message.RacingNumber ?? (cars.length === 1 ? cars[0][1] : undefined);
    if (!isNumber(number)) continue;
    for (const [status, pattern] of Object.entries(reasonPatterns)) {
      if (pattern.test(text)) (state.reasons[number] ??= {})[status] = text;
    }
  }
  updateRaceControl(state.control, updates, state.lines);
}

function fastestSectors(state) {
  const numbers = new Set([...Object.keys(state.stats), ...Object.keys(state.observed)]);
  return sectorIndexes.map(index => {
    let fastest;
    for (const number of numbers) {
      if (!isNumber(number)) continue;
      const official = state.stats[number]?.BestSectors?.[index];
      const recorded = readTime(valueOf(official));
      const observed = state.observed[number]?.[index];
      const time = !recorded || observed?.ms < recorded.ms ? observed : recorded;
      if (!time) continue;
      const preferred = time.ms === fastest?.ms && Number(official?.Position) === 1;
      if (!fastest || time.ms < fastest.ms || preferred) {
        const driver = state.drivers[number];
        fastest = { ...time, name: driver?.Tla, number, team: driverColour(driver) };
      }
    }
    return fastest;
  });
}

function sectorReading(sector, fastest, count, pitLaneEdge) {
  const time = readTime(sector?.Value);
  let tone = '';
  if (time) {
    const overall = time.ms === fastest?.ms && !isFalse(sector.OverallFastest);
    const personal = isTrue(sector.PersonalFastest) || isTrue(sector.OverallFastest) ||
      (!isFalse(sector.PersonalFastest) && sector.improved);
    tone = overall ? 'purple' : personal ? 'green' : 'yellow';
  }
  const segments = Array.from({ length: count }, (_, index) => segmentTones[sector?.Segments?.[index]?.Status] ?? 'idle');
  if (pitLaneEdge) {
    const blocks = count >= 8 ? 3 : 2;
    if (pitLaneEdge === 'end') segments.fill('idle', -blocks);
    else segments.fill('idle', 0, blocks);
  }
  return { value: time?.value, tone, segments };
}

function tyreStints(appStints, seriesStints) {
  const indexes = new Set([...Object.keys(appStints ?? {}), ...Object.keys(seriesStints ?? {})]);
  return [...indexes].filter(key => /^\d+$/.test(key)).sort((a, b) => a - b)
    .map(index => [index, { ...appStints?.[index], ...seriesStints?.[index] }]);
}

function rememberEarlierQualifyingTyres(state) {
  const used = state.earlierQualifyingTyres ??= {};
  for (const number of new Set([...Object.keys(state.app), ...Object.keys(state.stints)])) {
    if (!isNumber(number)) continue;
    for (const [index, stint] of tyreStints(state.app[number]?.Stints, state.stints[number])) {
      const start = whole(stint.StartLaps) ?? (isTrue(stint.New) ? 0 : undefined);
      const wear = whole(stint.TotalLaps);
      if (compounds.has(stint.Compound) && wear > start) (used[number] ??= {})[index] = stint.Compound;
    }
  }
}

function tyreHistory(appStints, seriesStints, qualifying, earlier) {
  const history = [];
  for (const [index, stint] of tyreStints(appStints, seriesStints)) {
    if (!compounds.has(stint.Compound)) continue;
    const fresh = isTrue(stint.New);
    const start = whole(stint.StartLaps) ?? (fresh ? 0 : undefined);
    const wear = whole(stint.TotalLaps);
    const laps = wear >= start ? wear - start : undefined;
    // Starting wear or a stint carried across a qualifying phase trumps a stale New flag.
    const reused = qualifying && (start > 0 || earlier?.[index] === stint.Compound);
    const previous = history.at(-1);
    if (isTrue(stint.TyresNotChanged) && previous?.compound === stint.Compound) {
      if (wear >= previous.start) previous.laps = Math.max(previous.laps ?? 0, wear - previous.start);
      if (qualifying && (reused || isFalse(stint.New))) previous.marker = 'USED';
      continue;
    }
    history.push({ compound: stint.Compound, marker: reused ? 'USED' : tyreMarker(stint.New), start, laps });
  }
  return history;
}

function driverStatus(line, race) {
  if (isTrue(line.Disqualified)) return 'DSQ';
  if (isTrue(line.DidNotStart)) return 'DNS';
  for (const value of [line.Status, line.Position]) {
    const code = String(value ?? '').toUpperCase().replace(/[^A-Z]/g, '');
    if (Object.hasOwn(nonFinish, code)) return nonFinish[code];
  }
  return race && isTrue(line.Retired) ? 'DNF' : '';
}

function qualifyingExit(state, line, position) {
  if (!isTrue(line.KnockedOut) && !line.eliminatedPart) return '';
  if (positive(state.entries[1]) && position > Number(state.entries[1])) return 'Q1 OUT';
  if (positive(state.entries[2]) && position > Number(state.entries[2]) && state.part >= 2) return 'Q2 OUT';
  const lastRun = [2, 1, 0].find(index => readTime(valueOf(line.BestLapTimes?.[index])));
  const round = line.eliminatedPart ?? (lastRun == null ? (state.part === 1 ? 1 : undefined) : lastRun + 1);
  return round === 1 || round === 2 ? 'Q' + round + ' OUT' : '';
}

export function timingBoard(state, type, now = Date.now()) {
  const race = showsPositionChange(type);
  const qualifying = type === 'q' || type === 'sq';
  const fastest = fastestSectors(state);
  const numbers = new Set([...Object.keys(state.drivers), ...Object.keys(state.lines), ...Object.keys(state.app),
    ...Object.keys(state.stints), ...Object.keys(state.tyres), ...Object.keys(state.stats)]);
  let hasData = false;
  let nextUpdate;
  const rows = [...numbers].filter(isNumber).map(number => {
    const driver = state.drivers[number];
    const line = state.lines[number] ?? {};
    const app = state.app[number];
    const position = positive(line.Position);
    const grid = positive(app?.GridPos);
    const last = valueOf(line.LastLapTime);
    const best = valueOf(line.BestLapTime) || valueOf(state.stats[number]?.PersonalBestLapTime);
    const part = qualifying && state.part && line.Stats ? line.Stats[state.part - 1] ?? {} : undefined;
    const gap = part ? valueOf(part.TimeDiffToFastest) :
      (race ? undefined : valueOf(line.TimeDiffToFastest)) || valueOf(line.GapToLeader);
    const interval = part ? valueOf(part.TimeDifftoPositionAhead ?? part.TimeDiffToPositionAhead) :
      valueOf(line.IntervalToPositionAhead) || valueOf(line.TimeDifftoPositionAhead ?? line.TimeDiffToPositionAhead);
    const inPit = isTrue(line.InPit);
    const outLap = !inPit && (line.outLap?.active ?? isTrue(line.PitOut));
    let sectors = sectorIndexes.map(index => {
      const pitLaneEdge = inPit && index === 2 ? 'end' : !inPit && isTrue(line.PitOut) && index === 0 ? 'start' : undefined;
      return sectorReading(line.Sectors?.[index], fastest[index], state.segmentCounts[index], pitLaneEdge);
    });
    if (race) {
      sectors = raceSectorReadings(sectors, line.sectorDisplay, now);
      const deadline = nextSectorClear(line.sectorDisplay, now);
      if (deadline && (!nextUpdate || deadline < nextUpdate)) nextUpdate = deadline;
    }
    const history = tyreHistory(app?.Stints, state.stints[number], qualifying, state.earlierQualifyingTyres?.[number]);
    const fitted = state.tyres[number];
    const lastStint = history.at(-1);
    const compound = fitted && Object.hasOwn(fitted, 'Compound') ? fitted.Compound : lastStint?.compound;
    const stintMarker = lastStint && lastStint.compound === compound ? lastStint.marker : '';
    const currentMarker = tyreMarker(fitted?.New);
    const currentTyre = compounds.has(compound) ? {
      compound,
      marker: qualifying ? stintMarker || currentMarker : currentMarker || stintMarker,
    } : undefined;
    const status = driverStatus(line, race);
    const completed = line.counters?.TimingDataF1?.laps ?? line.counters?.TimingData?.laps;
    const finishBaseline = state.control.finishBaseline?.[number];
    const finished = race && !status && completed != null &&
      ((state.control.total && completed >= state.control.total) ||
        (finishBaseline != null && completed > finishBaseline));
    const eliminated = type === 'q' ? qualifyingExit(state, line, position) : '';
    const current = eliminated || (inPit ? 'PIT' : outLap ? 'OUT LAP' : '');
    const name = /^[A-Z]{3}$/.test(driver?.Tla ?? '') ? driver.Tla : undefined;
    const team = driverColour(driver);
    hasData ||= Boolean(position || last || best || gap || interval || current || currentTyre || history.length || status ||
      sectors.some(item => item.value || item.segments.some(tone => tone !== 'idle')));
    return {
      number, name, team, position, order: positive(line.Line), last, best,
      bestSectors: personalLapSectors(line, best), gap, interval, current, sectors, history, currentTyre,
      change: race && grid && position ? grid - position : undefined,
      status, finished: Boolean(finished), reason: state.reasons[number]?.[status],
    };
  });
  rows.sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) ||
    (a.order ?? Infinity) - (b.order ?? Infinity) || Number(a.number) - Number(b.number));
  let fastestLap;
  for (const { best, number, name, team } of rows) {
    const time = readTime(best);
    if (time && time.ms < (fastestLap?.ms ?? Infinity)) fastestLap = { ...time, number, name, team };
  }
  return { rows: hasData ? rows : [], fastest, fastestLap, nextUpdate, totalLaps: race ? state.control.total : undefined };
}
