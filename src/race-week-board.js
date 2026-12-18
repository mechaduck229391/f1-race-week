import { showsPositionChange } from './race-week-timing.js';

const columns = [
  ['position', '현재 포지션'], ['driver', '선수명'], ['gap', 'GAP'], ['interval', 'INTERVAL'],
  ['change', '순위 변화'], ['last', 'LAST LAPTIME'], ['s1', 'S1'], ['s2', 'S2'], ['s3', 'S3'],
  ['mini', 'MINI SECTOR TIME'], ['best', 'PERSONAL BEST LAPTIME'],
  ['tyre', 'CURRENT TYRE'], ['history', 'TYRE HISTORY'],
];
const segmentLabels = { purple: '세션 최고', green: '개인 최고', yellow: '기록 완료', idle: '대기' };
const officialTiming = 'https://www.formula1.com/en/timing/f1-live';
const empty = '—';
const sectorLabels = ['Sector 1', 'Sector 2', 'Sector 3'];
const riseNameShift = -12;

export const timingBoardMarkup = `
  <div class="race-week-table table-scroll" tabindex="0" role="region" aria-label="선수별 라이브 타이밍" hidden>
    <table aria-label="선수별 라이브 타이밍">
      <thead><tr>${columns.map(([key, title]) => {
        const labels = key === 'mini'
          ? `<span class="race-week-mini-track race-week-mini-labels">${sectorLabels.map(label => `<span>${label}</span>`).join('')}</span>`
          : key === 'history' ? '<span class="race-week-history-legend">단색 NEW · 사선 USED</span>' : '';
        return `<th scope="col" data-col="${key}">${title}${labels}</th>`;
      }).join('')}</tr></thead>
      <tbody></tbody>
    </table>
  </div>
  <div class="race-week-best" role="region" aria-label="세션 베스트 섹터와 FASTEST LAP" hidden>
    <div class="race-week-best-title"><strong data-best-session></strong><span>BEST SECTOR TIME</span></div>
    ${[...sectorLabels, 'FASTEST LAP'].map(label => `<div class="race-week-best-record">
      <div class="race-week-best-label"><span>${label}</span><span data-best-holder hidden><span class="race-week-best-driver" data-best-driver></span></span></div>
      <strong data-best-time>—</strong>
    </div>`).join('')}
  </div>`;

export { officialTiming };

export function writeText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function buildRow(number) {
  const row = document.createElement('tr');
  row.dataset.driver = number;
  for (const [key] of columns) {
    const cell = document.createElement(key === 'driver' ? 'th' : 'td');
    cell.dataset.col = key;
    row.append(cell);
  }
  row.cells[0].innerHTML = '<span class="race-week-position"></span><span class="race-status-item" hidden></span>';
  row.cells[1].scope = 'row';
  row.cells[1].innerHTML = '<span class="race-week-number"></span><strong></strong>';
  row.cells[1].firstElementChild.textContent = number;
  row.cells[2].innerHTML = '<span></span><span class="race-week-pit" aria-label="피트 진입" hidden>PIT</span>';
  row.cells[3].append(document.createElement('span'));
  return row;
}

function paintTeam(cell, team) {
  if (cell.dataset.team !== (team ?? '')) {
    cell.dataset.team = team ?? '';
    cell.style.backgroundColor = team ? '#' + team : '';
    if (team) {
      const rgb = team.match(/../g).map(hex => parseInt(hex, 16) / 255);
      const [r, g, b] = rgb.map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
      const luminance = .2126 * r + .7152 * g + .0722 * b;
      const [red, green, blue] = rgb;
      const redTeam = red > green * 1.4 && red > blue * 1.4 && blue >= green * .5;
      cell.style.color = redTeam || luminance <= .179 ? '#fff' : '#000';
    } else {
      cell.style.removeProperty('color');
    }
  }
}

function paintPosition(cell, { number, name, position, status, reason, reasonSource, reasonSourceLabel, finished }) {
  const [rank, flag] = cell.children;
  const statusLabel = status === 'DSQ' ? 'DQ' : status;
  const completed = Boolean(finished && !status);
  cell.dataset.finished = String(completed);
  if (completed) rank.setAttribute('aria-label', String(position ?? empty) + '위 · 완주');
  else rank.removeAttribute('aria-label');
  rank.hidden = ['DNF', 'DNS', 'DQ', 'DSQ'].includes(status) || (!position && Boolean(status));
  writeText(rank, rank.hidden ? '' : String(position ?? empty));
  if (flag.dataset.status !== status) {
    flag.dataset.status = status;
    flag.hidden = !status;
    if (!status) flag.replaceChildren();
    else {
      flag.innerHTML = '<button type="button" class="race-status" aria-expanded="false"></button>' +
        '<span class="race-popup" popover="manual"><span></span><a class="source-link" target="_blank" rel="noopener noreferrer" hidden>공식 F1 라이브 타이밍</a></span>';
      const [button, popup] = flag.children;
      popup.id = 'live-status-' + number;
      popup.lastElementChild.href = officialTiming;
      button.dataset.status = status;
      button.dataset.racePopup = popup.id;
      button.setAttribute('aria-controls', popup.id);
      button.textContent = statusLabel;
    }
  }
  if (status) {
    const [button, popup] = flag.children;
    button.setAttribute('aria-label', (name ?? number) + ' ' + statusLabel + ' 사유');
    writeText(popup.firstElementChild, reason ?? '사유 미확인');
    popup.lastElementChild.href = reasonSource ?? officialTiming;
    writeText(popup.lastElementChild, reasonSourceLabel ?? '공식 F1 라이브 타이밍');
    popup.lastElementChild.hidden = !reason;
  }
}

function paintSegments(cell, sectors) {
  const key = sectors.map(sector => sector.segments.join(',')).join('|');
  if (cell.dataset.segments === key) return;
  cell.dataset.segments = key;
  cell.replaceChildren();
  const track = document.createElement('span');
  track.className = 'race-week-mini-track';
  sectors.forEach(({ segments }, index) => {
    const group = document.createElement('span');
    group.className = 'race-week-segments';
    group.setAttribute('role', 'img');
    const description = segments.length ? segments.map(tone => segmentLabels[tone]).join(', ') : '기록 대기';
    const label = sectorLabels[index] + ' 미니섹터 ' + description;
    group.setAttribute('aria-label', label);
    if (!segments.length) group.textContent = empty;
    for (const tone of segments) {
      const block = document.createElement('i');
      block.dataset.tone = tone;
      block.setAttribute('aria-hidden', 'true');
      group.append(block);
    }
    track.append(group);
  });
  cell.append(track);
}

function tyreChip(compound) {
  const chip = document.createElement('span');
  chip.className = 'race-week-tyre';
  chip.dataset.compound = compound;
  chip.setAttribute('role', 'img');
  chip.setAttribute('aria-label', compound);
  chip.title = compound;
  return chip;
}

function paintTyres(current, history, entry, totalLaps, practice) {
  const { compound = '', marker = '' } = entry.currentTyre ?? {};
  const currentKey = compound + ':' + marker;
  if (current.dataset.tyre !== currentKey) {
    current.dataset.tyre = currentKey;
    const fitted = document.createElement('span');
    fitted.className = 'race-week-current-tyre';
    if (compound) fitted.append(marker, tyreChip(compound));
    current.replaceChildren(compound ? fitted : empty);
  }
  const key = practice + ':' + totalLaps + ':' + entry.history.map(({ marker, compound, laps }) => [marker, compound, laps].join(':')).join('/');
  if (history.dataset.stints === key) return;
  history.dataset.stints = key;
  history.replaceChildren();
  if (!entry.history.length) {
    history.textContent = empty;
    return;
  }
  const list = document.createElement('ol');
  list.className = 'race-week-stints';
  list.dataset.scale = practice ? 'laps' : 'relative';
  if (practice) list.style.width = Math.max(32, totalLaps) * 8 + 'px';
  list.setAttribute('aria-label', entry.name + ' 타이어 사용 이력 · ' +
    (practice ? '한 칸당 1랩 누적' : '전체 ' + totalLaps + '랩 기준'));
  let completed = 0;
  for (const stint of entry.history) {
    const item = document.createElement('li');
    const laps = Number.isFinite(stint.laps) ? Math.max(0, stint.laps) : 0;
    item.dataset.compound = stint.compound;
    item.dataset.condition = stint.marker === 'NEW' ? 'new' : stint.marker === 'USED' ? 'used' : 'unknown';
    item.style.setProperty('--stint-start', practice ? completed * 8 + 'px' : (completed / totalLaps * 100) + '%');
    item.style.setProperty('--stint-width', practice ? laps * 8 + 'px' : (laps / totalLaps * 100) + '%');
    const description = stint.compound + ' · ' + (stint.marker || '새것·사용 여부 미확인') + ' · ' +
      (stint.laps == null ? '주행 랩 미확인' : laps + '랩') + (laps ? ' (' + (completed + 1) + '–' + (completed + laps) + '랩)' : '');
    item.title = description;
    item.setAttribute('aria-label', description);
    const bar = document.createElement('span');
    bar.className = 'race-week-stint-fill';
    const label = document.createElement('span');
    label.className = 'race-week-stint-laps';
    label.textContent = laps + 'L';
    label.setAttribute('aria-hidden', 'true');
    item.append(bar, label);
    list.append(item);
    completed += laps;
  }
  const details = document.createElement('details');
  details.className = 'race-week-stint-details';
  const summary = document.createElement('summary');
  summary.setAttribute('aria-label', entry.name + ' 타이어 이력 상세');
  summary.append(list);
  const text = document.createElement('p');
  text.textContent = entry.history.map(stint => stint.compound + ' ' + (stint.marker || '상태 미확인') + ' ' +
    (stint.laps == null ? '랩 미확인' : stint.laps + 'L')).join(' / ');
  details.append(summary, text);
  history.append(details);
}

function paintPersonalBest(cell, entry) {
  if (!cell.firstElementChild) {
    cell.innerHTML = '<button type="button" class="race-week-personal-best" aria-expanded="false"></button>' +
      '<span class="race-popup race-week-personal-sectors" popover="manual" role="tooltip"><strong></strong>' +
      '<span data-best-split></span><span data-best-split></span><span data-best-split></span></span>';
    const [button, popup] = cell.children;
    popup.id = 'personal-best-' + entry.number;
    button.dataset.racePopup = popup.id;
    button.dataset.bestLapPopup = '';
    button.setAttribute('aria-controls', popup.id);
    button.setAttribute('aria-describedby', popup.id);
  }
  const [button, popup] = cell.children;
  writeText(button, String(entry.best || empty));
  button.disabled = !entry.best;
  button.setAttribute('aria-label', (entry.name ?? entry.number) + ' 개인 최고 랩타임 ' + (entry.best || empty) + ' 섹터 기록');
  writeText(popup.firstElementChild, (entry.name ?? entry.number) + ' · ' + (entry.best || empty));
  popup.querySelectorAll('[data-best-split]').forEach((node, index) => {
    const value = entry.bestSectors?.[index];
    writeText(node, 'S' + (index + 1) + '  ' + (value ? value + '초' : '자료 대기'));
  });
}

export function paintTimingBoard(panel, { rows, fastest, fastestLap, totalLaps }, type, label) {
  const surface = panel.querySelector('.race-week-table');
  const body = surface.querySelector('tbody');
  const best = panel.querySelector('.race-week-best');
  surface.hidden = best.hidden = !rows.length;
  const showChange = showsPositionChange(type);
  const historyScale = Math.max(totalLaps || 0, 1, ...rows.map(row => row.history.reduce((sum, stint) => sum + Math.max(0, stint.laps || 0), 0)));
  surface.dataset.miniSectors = String(!showChange);
  surface.querySelector('thead [data-col="mini"]').hidden = showChange;
  surface.querySelector('[data-col="change"]').hidden = !showChange;
  writeText(surface.querySelector('thead [data-col="interval"]'), showChange ? 'INTERVAL' : 'CURRENT');
  const oldRows = [...body.rows];
  const previous = new Map(oldRows.map(row => [row.dataset.driver, row]));
  const orderChanged = rows.length && oldRows.some((row, index) => row.dataset.driver !== rows[index]?.number);
  const before = orderChanged && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? new Map(oldRows.map((row, index) => [row, {
      index, top: row.getBoundingClientRect().top, nameLeft: row.cells[1].getBoundingClientRect().left,
    }])) : undefined;
  rows.forEach((entry, index) => {
    const row = previous.get(entry.number) ?? buildRow(entry.number);
    previous.delete(entry.number);
    const [position, driver, gap, interval, change, last, s1, s2, s3, mini, personal, tyre, history] = row.cells;
    paintPosition(position, entry);
    paintTeam(driver, entry.team);
    writeText(driver.lastElementChild, entry.name ?? empty);
    const inPit = showChange && entry.current === 'PIT';
    const gapText = entry.position === 1 ? 'LEADER' : String(entry.gap || empty);
    writeText(gap.firstElementChild, inPit ? '' : gapText);
    gap.lastElementChild.hidden = !inPit;
    const intervalText = interval.firstElementChild;
    writeText(intervalText, inPit ? '' : String((showChange ? entry.interval : entry.current) || empty));
    intervalText.classList.toggle('race-week-knockout', !showChange && (entry.current === 'Q1 OUT' || entry.current === 'Q2 OUT'));
    change.hidden = !showChange;
    if (showChange) {
      change.dataset.direction = entry.change > 0 ? 'gained' : entry.change < 0 ? 'lost' : '';
      writeText(change, entry.change == null ? empty : (entry.change > 0 ? '+' : '') + entry.change);
    }
    writeText(last, String(entry.last || empty));
    paintPersonalBest(personal, entry);
    personal.dataset.tone = entry.number === fastestLap?.number ? 'purple' : '';
    [s1, s2, s3].forEach((cell, sector) => {
      const { tone, value } = entry.sectors[sector];
      cell.dataset.tone = tone;
      writeText(cell, value ?? empty);
    });
    mini.hidden = showChange;
    if (!showChange) paintSegments(mini, entry.sectors);
    paintTyres(tyre, history, entry, historyScale, /^fp[123]$/.test(type));
    if (body.rows[index] !== row) {
      const reference = body.rows[index] ?? null;
      if (row.parentElement === body && body.moveBefore) body.moveBefore(row, reference);
      else body.insertBefore(row, reference);
    }
  });
  for (const row of previous.values()) row.remove();
  if (before) {
    const survivingRows = [...body.rows].map((row, index) => ({ row, index }))
      .filter(({ row }) => before.has(row) && row.animate);
    // Read the new layout after clearing old transforms. The first positions include any movement still on screen.
    for (const { row } of survivingRows) {
      row.getAnimations().find(animation => animation.id === 'race-week-order')?.cancel();
      row.cells[1].getAnimations().find(animation => animation.id === 'race-week-name-shift')?.cancel();
    }
    const moves = survivingRows.map(({ row, index }) => {
      const initial = before.get(row);
      const nameCell = row.cells[1];
      const rankDirection = Math.sign(initial.index - index);
      return {
        row, nameCell,
        distance: initial.top - row.getBoundingClientRect().top,
        nameOffset: initial.nameLeft - nameCell.getBoundingClientRect().left,
        nameShift: rankDirection > 0 ? riseNameShift : rankDirection < 0 ? 10 : 0,
        rankDirection,
      };
    });
    // Start the rising rows in their new order, then move the rows they displaced.
    const rankMoves = moves.filter(move => move.rankDirection).sort((a, b) => b.rankDirection - a.rankDirection);
    const spacing = Math.min(60, 300 / Math.max(1, rankMoves.length - 1));
    const delays = new Map(rankMoves.map(({ row }, index) => [row, index * spacing]));
    for (const { row, nameCell, distance, nameOffset, nameShift, rankDirection } of moves) {
      const layer = 2 + rankDirection;
      const timing = { duration: 1000, easing: 'cubic-bezier(.22, .7, .28, 1)', fill: 'backwards', delay: delays.get(row) ?? 0 };
      if (nameShift || Math.abs(distance) >= 1) {
        const animation = row.animate(
          [
            { transform: `translateY(${distance}px)`, zIndex: layer },
            { transform: 'translateY(0)', zIndex: layer },
          ],
          timing,
        );
        animation.id = 'race-week-order';
      }
      if (nameShift || Math.abs(nameOffset) >= .05) {
        const animation = nameCell.animate([
          { transform: `translateX(${nameOffset}px)` },
          { transform: `translateX(${nameShift}px)`, offset: .24 },
          { transform: `translateX(${nameShift}px)`, offset: .58 },
          { transform: 'translateX(0)' },
        ], timing);
        animation.id = 'race-week-name-shift';
      }
    }
  }
  if (rows.length) {
    writeText(best.querySelector('[data-best-session]'), label);
    const records = [...fastest, fastestLap];
    best.querySelectorAll('.race-week-best-record').forEach((cell, index) => {
      const record = records[index];
      const holder = cell.querySelector('[data-best-holder]');
      const driver = holder.firstElementChild;
      holder.hidden = !record;
      writeText(driver, record?.name ?? record?.number ?? '');
      paintTeam(driver, record?.team);
      writeText(cell.querySelector('[data-best-time]'), record?.value ?? empty);
    });
  }
}
