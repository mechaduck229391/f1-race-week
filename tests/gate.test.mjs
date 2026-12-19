import test from 'node:test';
import assert from 'node:assert/strict';
import { gate, COOKIE } from '../worker/gate.js';

const KEY = 'secret-key-123';

test('gate stays open when no key is configured', () => {
  assert.deepEqual(gate(new URL('https://x.dev/'), null, undefined), { kind: 'pass' });
});

test('gate denies without link or cookie', () => {
  assert.equal(gate(new URL('https://x.dev/'), null, KEY).kind, 'deny');
  assert.equal(gate(new URL('https://x.dev/api/race-week/status'), null, KEY).kind, 'deny');
});

test('gate denies a wrong key', () => {
  assert.equal(gate(new URL('https://x.dev/?key=nope'), `${COOKIE}=nope`, KEY).kind, 'deny');
});

test('gate sets a cookie and strips the key from a valid link', () => {
  const r = gate(new URL(`https://x.dev/?key=${KEY}&s=1`), null, KEY);
  assert.equal(r.kind, 'redirect');
  assert.equal(r.location, '/?s=1');
  assert.match(r.cookie, new RegExp(`^${COOKIE}=${KEY};`));
});

test('gate passes a valid cookie', () => {
  assert.equal(gate(new URL('https://x.dev/api/race-week/records'), `a=1; ${COOKIE}=${KEY}`, KEY).kind, 'pass');
});
