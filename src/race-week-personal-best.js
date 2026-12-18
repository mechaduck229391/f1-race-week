const valueOf = value => typeof value === 'object' ? value?.Value : value;
const milliseconds = value => {
  const match = /^(?:(\d+):)?(\d+)\.(\d{3})$/.exec(valueOf(value) ?? '');
  return match ? Number(match[1] ?? 0) * 60000 + Number(match[2]) * 1000 + Number(match[3]) : undefined;
};

// Keep complete, observed laps separate from each driver's independent best sectors.
export function recordPersonalLap(line, patch, topic, laps) {
  const runs = line.personalLapRuns ??= {};
  let run = runs[topic] ??= { values: [] };
  const first = valueOf(patch.Sectors?.[0]);
  if (milliseconds(first) && (run.startLaps !== laps || run.values[0] !== first)) {
    run = runs[topic] = { values: [], startLaps: laps };
  }
  for (let index = 0; index < 3; index++) {
    const value = valueOf(patch.Sectors?.[index]);
    if (milliseconds(value)) run.values[index] = value;
  }
  if (![0, 1, 2].every(index => milliseconds(run.values[index]))) return;
  const sum = run.values.reduce((total, value) => total + milliseconds(value), 0);
  for (const candidate of [line.LastLapTime, line.BestLapTime]) {
    const value = valueOf(candidate);
    // Never present mixed laps or ideal sectors as the actual personal-best lap.
    if (Math.abs(sum - milliseconds(value)) <= 2) {
      (line.personalLaps ??= {})[value] = [...run.values];
    }
  }
}

export function personalLapSectors(line, best) {
  return line.personalLaps?.[best] ?? [undefined, undefined, undefined];
}
