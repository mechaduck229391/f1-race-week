export const sectorHoldMs = 7000;

export function recordSector(display, index, now) {
  display.sequence = (display.sequence ?? 0) + 1;
  (display.order ??= [0, 0, 0])[index] = display.sequence;
  if (index === 2) {
    display.completedAt = now;
    display.completedOrder = display.sequence;
  }
}

// Clear presentation only; sector records and personal/session bests remain intact.
export function raceSectorReadings(sectors, display, now) {
  if (!display?.order) return sectors;
  const expired = display.completedAt != null && now >= display.completedAt + sectorHoldMs;
  return sectors.map((sector, index) => {
    const oldSplit = index < 2 && expired && display.order[index] <= display.completedOrder;
    const previousS3 = index === 2 && display.order[0] > display.order[2];
    return oldSplit || previousS3 ? { ...sector, value: '', tone: '' } : sector;
  });
}

export function nextSectorClear(display, now) {
  const deadline = display?.completedAt == null ? undefined : display.completedAt + sectorHoldMs;
  return deadline > now ? deadline : undefined;
}
