import { raceWeekends } from './race-week-state.js';

const DAY = 86400000, KST = 9 * 3600000;
// Exclusive boundary: the entire 23:59 minute on the 14th following KST day is included.
export function retentionDeadline(finishedAt) {
  return Math.floor((finishedAt + KST) / DAY) * DAY + 15 * DAY - KST;
}

export function retainedWeekends(now, ends = new Map()) {
  return raceWeekends.filter(weekend => now >= weekend.first.opens &&
    now < retentionDeadline(ends.get(weekend.race.id) ?? weekend.race.end));
}

export function readRaceEnds(storage) {
  try {
    storage ??= globalThis.localStorage;
    return new Map(JSON.parse(storage.getItem('race-week-ends-v1') ?? '[]')
      .filter(([id, at]) => Number.isFinite(at) && raceWeekends.some(w => w.race.id === id && at >= w.race.start && at <= w.race.start + 7 * DAY)));
  } catch { return new Map(); }
}

export function saveRaceEnd(ends, session, at, storage) {
  if (session.type !== 'race' || !Number.isFinite(at) || at < session.start || at > session.start + 7 * DAY) return;
  const previous = ends.get(session.id);
  ends.set(session.id, previous == null ? at : Math.min(previous, at));
  try { (storage ?? globalThis.localStorage).setItem('race-week-ends-v1', JSON.stringify([...ends])); } catch { /* Storage may be disabled. */ }
}

// A local durable cache complements the official archive, including browser reloads.
export function createRetentionStore(indexedDB = globalThis.indexedDB) {
  let database;
  const open = () => database ??= new Promise((resolve, reject) => {
    if (!indexedDB) return resolve(undefined);
    const request = indexedDB.open('f1-race-week-history', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sessions', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(() => undefined);
  async function transaction(mode, action) {
    const db = await open();
    if (!db) return;
    return new Promise(resolve => {
      const tx = db.transaction('sessions', mode);
      let result;
      action(tx.objectStore('sessions'), value => { result = value; });
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => resolve(undefined);
    });
  }
  return {
    get(id) { return transaction('readonly', (store, done) => { const r = store.get(id); r.onsuccess = () => done(r.result?.history); }); },
    put(id, history) { return transaction('readwrite', store => store.put({ id, history })); },
    save(timeline) {
      return transaction('readwrite', (store, done) => {
        timeline.putRetained(store);
        done(true);
      }).catch(() => false);
    },
    prune(allowed) { return transaction('readwrite', store => {
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        if (!allowed.has(item.key)) item.delete();
        item.continue();
      };
    }); },
  };
}
