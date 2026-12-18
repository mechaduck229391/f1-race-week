// Labels describe each official announcement, not an inferred current verdict.
export function noticeLabel(message) {
  const text = String(message).toUpperCase();
  if (/NO FURTHER (?:ACTION|INVESTIGATION)/.test(text)) return '추가 조치·조사 없음';
  if (/PENALTY SERVED/.test(text)) return '이행 완료';
  if (/WILL BE INVESTIGATED AFTER/.test(text)) return '세션 후 조사 예정';
  if (/UNDER INVESTIGATION/.test(text)) return '조사 중';
  if (/\bPENALTY\b|\bDISQUALIFIED\b|\bREPRIMAND\b/.test(text)) return '페널티·결정';
  if (/\bNOTED\b/.test(text)) return '사건 인지';
  if (/\bSUMMONS\b|\bSUMMONED\b/.test(text)) return '소환';
  return '';
}

export function updateNotices(state, messages) {
  for (const [id, patch] of Object.entries(messages ?? {})) {
    if (!/^\d+$/.test(id) || !patch || typeof patch !== 'object') continue;
    state[id] = { ...state[id], ...patch };
  }
}

// Group official messages by incident; do not merge ambiguous cases.
function incidentInfo(message) {
  const text = String(message).toUpperCase().replace(/COLLISON/g, 'COLLISION');
  const cars = [...text.matchAll(/\b(?:CARS?\s+|AND\s+)(\d{1,3})\b/g)].map(m => m[1]).sort();
  return {
    cars,
    clock: text.match(/\((\d{2}:\d{2}:\d{2})\)\s*$/)?.[1],
    place: text.match(/\bTURN\s+\d+\b|\bPIT LANE\b/)?.[0],
    lap: text.match(/\bLAP\s+(\d+)\b/)?.[1],
    reason: text.split(/\s+-\s+/).at(-1).replace(/\s*\(\d{2}:\d{2}:\d{2}\)\s*$/, '').trim(),
    hasReason: /\s+-\s+/.test(text) && !/PENALTY SERVED\s*-\s*[^-]+$/.test(text),
    penalty: text.match(/\b\d+ SECOND(?: TIME)? PENALTY\b|\bDRIVE[ -]THROUGH PENALTY\b|\bSTOP[ -]GO PENALTY\b/)?.[0],
  };
}
function matchesIncident(group, info, label) {
  const old = group.info;
  if (!info.cars.length || !info.cars.every(n => old.cars.includes(n))) return false;
  if (info.clock && old.clock && info.clock !== old.clock) {
    if (!(label === '사건 인지' && group.label === label && info.place === old.place && info.hasReason && old.hasReason && info.reason === old.reason)) return false;
  }
  if (info.place && old.place && info.place !== old.place) return false;
  if (info.lap && old.lap && info.lap !== old.lap) return false;
  if (info.hasReason && old.hasReason && info.reason !== old.reason) return false;
  if (label === '이행 완료') {
    if (!group.stages.includes('페널티·결정')) return false;
    if (old.penalty && info.penalty && old.penalty !== info.penalty) return false;
  } else if (group.label === '이행 완료') return false;
  return Boolean((info.clock && info.clock === old.clock) ||
    (info.place && info.place === old.place) ||
    (info.hasReason && old.hasReason && info.reason === old.reason) ||
    (label === '이행 완료' && info.penalty && info.penalty === old.penalty));
}
export function recentNotices(state) {
  const groups = [];
  for (const [id, record] of Object.entries(state).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const label = noticeLabel(record.Message);
    if (!label) continue;
    const info = incidentInfo(record.Message);
    const candidates = groups.filter(group => matchesIncident(group, info, label));
    const group = candidates.length === 1 ? candidates[0] : { stages: [], info };
    if (candidates.length !== 1) groups.push(group);
    if (!group.stages.includes(label)) group.stages.push(label);
    Object.assign(group, { id, message: record.Message, utc: record.Utc, elapsed: record.elapsed, label });
    group.info = { ...group.info, ...Object.fromEntries(Object.entries(info).filter(([, value]) => value !== undefined)),
      cars: [...new Set([...group.info.cars, ...info.cars])],
      reason: info.hasReason ? info.reason : group.info.reason,
      hasReason: info.hasReason || group.info.hasReason };
  }
  return groups.sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 5)
    .map(({ info, ...record }) => record);
}

export const noticesMarkup = '<section class="race-week-notices" aria-label="FIA 조사·페널티 공지" hidden>' +
  '<h3>FIA 조사·페널티 <small>사건별 최신 상태 · 원문 기준</small></h3><ol aria-live="polite" aria-relevant="additions text"></ol></section>';

export function paintNotices(panel, notices, replay = false) {
  const region = panel.querySelector('.race-week-notices');
  if (!region) return;
  region.hidden = !notices.length;
  const key = JSON.stringify(notices);
  if (region.dataset.records === key) return;
  region.dataset.records = key;
  const list = region.querySelector('ol');
  list.replaceChildren(...notices.map(record => {
    const item = document.createElement('li');
    const label = document.createElement('strong');
    label.textContent = (record.stages ?? [record.label]).join(' → ');
    const time = document.createElement('span');
    if (replay && Number.isFinite(record.elapsed)) {
      const seconds = Math.floor(record.elapsed / 1000);
      time.textContent = '재생 ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    } else if (record.utc) {
      const utc = /(?:Z|[+-]\d\d:\d\d)$/.test(record.utc) ? record.utc : record.utc + 'Z';
      const date = new Date(utc);
      if (Number.isFinite(date.getTime())) time.textContent = date.toLocaleTimeString('ko-KR', {
        timeZone: 'Asia/Seoul', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
      }) + ' KST';
    }
    const message = document.createElement('p');
    message.textContent = record.message;
    item.append(label, time, message);
    return item;
  }));
}
