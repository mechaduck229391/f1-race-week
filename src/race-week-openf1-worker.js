import { loadOpenF1History, OpenF1Pending } from './race-week-openf1.js';
self.onmessage = async ({ data }) => {
  try {
    const history = await loadOpenF1History(data, { onProgress: status => self.postMessage({ status }) });
    self.postMessage({ history });
  } catch (error) {
    self.postMessage({ status: { state: error instanceof OpenF1Pending ? 'pending' : 'error',
      retryAt: error.retryAt, message: error instanceof OpenF1Pending ? error.message : 'OpenF1 연결 실패입니다.' } });
  }
};
