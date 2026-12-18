import { loadSessionHistory, resolveSessionInfo, historyFailure } from './race-week-history.js';

self.onmessage = async ({ data }) => {
  try {
    const info = data.info ?? await resolveSessionInfo(data.session);
    const history = await loadSessionHistory({ ...data, info }, { onProgress: status => self.postMessage({ status }) });
    self.postMessage({ history });
  } catch (error) {
    self.postMessage({ status: historyFailure(error) });
  }
};
