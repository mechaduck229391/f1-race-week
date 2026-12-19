import { buildServerHistory, fetchServerRecords } from './race-week-server.js';

// Parsing and replaying a full session can take a moment; keep it off the page's main thread.
self.onmessage = async ({ data }) => {
  try {
    const payload = await fetchServerRecords(data.url);
    self.postMessage({ history: payload ? buildServerHistory(data.session, payload, data.before ?? Infinity) : undefined });
  } catch {
    self.postMessage({ history: undefined, failed: true });
  }
};
