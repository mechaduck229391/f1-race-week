const HUB = 'wss://livetiming.formula1.com/signalrcore';
const RECORD_SEPARATOR = String.fromCharCode(30); // kept out of the source text: a raw control character makes the file binary
const SUBSCRIPTION = 'timing';

export const sessionTopics = ['SessionInfo', 'SessionStatus'];
export const timingTopics = [
  'DriverList', 'TimingData', 'TimingDataF1', 'TimingStats',
  'TimingAppData', 'TyreStintSeries', 'CurrentTyres', 'RaceControlMessages', 'TrackStatus', 'LapCount', 'ExtrapolatedClock',
];

export function connectLiveFeed(topics, { onTopics, onState }) {
  let stopped = false;
  let cancelAttempt;
  let retryTimer;
  let retryDelay = 5_000;

  function attempt() {
    if (stopped) return;
    let closed = false;
    const socket = new WebSocket(HUB);
    let timeout;
    let handshake = false;
    let subscribed = false;

    function dispose() {
      clearTimeout(timeout);
      closed = true;
      if (socket.readyState < WebSocket.CLOSING) socket.close();
    }

    function unavailable() {
      if (closed) return;
      dispose();
      onState('unavailable');
      if (stopped) return;
      retryTimer = setTimeout(attempt, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60_000);
    }

    function armTimeout(ms) {
      clearTimeout(timeout);
      timeout = setTimeout(unavailable, ms);
    }

    function send(frame) {
      socket.send(JSON.stringify(frame) + RECORD_SEPARATOR);
    }

    function receive(event) {
      if (closed || typeof event.data !== 'string') return;
      try {
        for (const record of event.data.split(RECORD_SEPARATOR).filter(Boolean)) {
          const frame = JSON.parse(record);
          if (!handshake) {
            if (frame.error || frame.type != null) return unavailable();
            handshake = true;
            send({ type: 1, invocationId: SUBSCRIPTION, target: 'Subscribe', arguments: [topics] });
          } else if (frame.type === 3 && frame.invocationId === SUBSCRIPTION) {
            if (frame.error) return unavailable();
            onTopics(frame.result ?? {});
            if (closed) return;
            subscribed = true;
            retryDelay = 5_000;
            onState('connected');
          } else if (frame.type === 1 && frame.target?.toLowerCase() === 'feed') {
            const [topic, payload, timestamp] = frame.arguments ?? [];
            if (topics.includes(topic)) onTopics({ [topic]: payload }, timestamp);
            if (closed) return;
          } else if (frame.type === 6) {
            send({ type: 6 });
          } else if (frame.type === 7) {
            return unavailable();
          }
        }
      } catch {
        return unavailable();
      }
      if (subscribed) armTimeout(35_000);
    }

    cancelAttempt = dispose;
    onState('connecting');
    armTimeout(12_000);
    // Direct WebSockets are supported by the hub. Its HTTP negotiation endpoint
    // does not expose CORS headers for the site's origin.
    socket.addEventListener('open', () => send({ protocol: 'json', version: 1 }));
    socket.addEventListener('message', receive);
    socket.addEventListener('close', unavailable);
    socket.addEventListener('error', unavailable);
  }

  attempt();
  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    cancelAttempt?.();
  };
}
