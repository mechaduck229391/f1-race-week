export { LiveRecorder } from './recorder.js';
import { gate } from './gate.js';

const API = '/api/race-week/';
const routes = new Set(['status', 'sessions', 'records']);

function recorder(env) {
  return env.RECORDER.get(env.RECORDER.idFromName('main'));
}

function noindex(res) {
  const out = new Response(res.body, res);
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return out;
}

export default {
  // Every request reaches this code first (assets.run_worker_first) so the secret-link gate covers the whole site.
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } });
    }
    const access = gate(url, request.headers.get('Cookie'), env.ACCESS_KEY);
    if (access.kind === 'deny') {
      return noindex(new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } }));
    }
    if (access.kind === 'redirect') {
      return noindex(new Response(null, {
        status: 302,
        headers: { Location: access.location, 'Set-Cookie': access.cookie, 'Cache-Control': 'no-store' },
      }));
    }
    if (!url.pathname.startsWith('/api/')) return noindex(await env.ASSETS.fetch(request));
    const route = url.pathname.startsWith(API) ? url.pathname.slice(API.length) : '';
    if (request.method !== 'GET' || !routes.has(route)) {
      return noindex(new Response('Not found', { status: 404 }));
    }
    return noindex(await recorder(env).fetch('https://recorder/' + route + url.search));
  },
  // Wakes the recorder every few minutes; it decides whether a session needs recording.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(recorder(env).fetch('https://recorder/tick'));
  },
};
