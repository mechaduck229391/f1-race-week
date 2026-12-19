export { LiveRecorder } from './recorder.js';

const API = '/api/race-week/';
const routes = new Set(['status', 'sessions', 'records']);

function recorder(env) {
  return env.RECORDER.get(env.RECORDER.idFromName('main'));
}

export default {
  // Only /api/* reaches this code (assets.run_worker_first); every other path is a static file.
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = url.pathname.startsWith(API) ? url.pathname.slice(API.length) : '';
    if (request.method !== 'GET' || !routes.has(route)) {
      return new Response('Not found', { status: 404 });
    }
    return recorder(env).fetch('https://recorder/' + route + url.search);
  },
  // Wakes the recorder every few minutes; it decides whether a session needs recording.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(recorder(env).fetch('https://recorder/tick'));
  },
};
