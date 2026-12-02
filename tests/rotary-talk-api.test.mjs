import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequest, onRequestGet, onRequestPost, onRequestOptions } from '../functions/api/rotary-talk.js';

// Test-only value. The production key is a Cloudflare Pages secret and is never in the repo.
const TEST_KEY = 'test-presenter-key-not-used-in-prod';
const URL_ = 'https://accoworks.dev/api/rotary-talk';

function fakeKv() {
  const map = new Map();
  return {
    map,
    async get(key) { return map.has(key) ? map.get(key) : null; },
    async put(key, value) { map.set(key, String(value)); },
  };
}

function env(overrides = {}) {
  return { REACTIONS: fakeKv(), ROTARY_PRESENTER_KEY: TEST_KEY, ...overrides };
}

function post(body, headers = {}) {
  return new Request(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const bearer = (k = TEST_KEY) => ({ authorization: `Bearer ${k}` });

async function getState(e) {
  const res = await onRequestGet({ request: new Request(URL_), env: e });
  return { res, body: await res.json() };
}

test('GET defaults to slide 1 when KV is empty, no-store, open CORS', async () => {
  const { res, body } = await getState(env());
  assert.equal(res.status, 200);
  assert.deepEqual(body, { slide: 1, mode: 'follow' });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal(res.headers.get('access-control-allow-credentials'), null);
});

test('GET defaults to slide 1 when the KV binding is missing or the value is garbage', async () => {
  assert.deepEqual((await getState(env({ REACTIONS: undefined }))).body, { slide: 1, mode: 'follow' });
  const e = env();
  await e.REACTIONS.put('rotary-talk:cursor', '{"slide":99,"mode":"follow"}');
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('GET returns 503 (not slide 1) when KV read throws', async () => {
  const e = env({ REACTIONS: { async get() { throw new Error('kv down'); }, async put() {} } });
  const { res } = await getState(e);
  assert.equal(res.status, 503);
});

test('POST without a key is 401 and does not move the cursor', async () => {
  const e = env();
  const res = await onRequestPost({ request: post({ slide: 5 }), env: e });
  assert.equal(res.status, 401);
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('POST with a wrong key is 401 with the same body as a missing key', async () => {
  const e = env();
  const wrong = await onRequestPost({ request: post({ slide: 5 }, bearer('nope')), env: e });
  const wrongHeader = await onRequestPost({ request: post({ slide: 5 }, { 'x-presenter-key': TEST_KEY + 'x' }), env: e });
  const missing = await onRequestPost({ request: post({ slide: 5 }), env: e });
  assert.equal(wrong.status, 401);
  assert.equal(wrongHeader.status, 401);
  assert.deepEqual(await wrong.json(), await missing.json());
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('POST with the key sets the slide and GET returns it (Bearer and X-Presenter-Key)', async () => {
  const e = env();
  let res = await onRequestPost({ request: post({ slide: 7 }, bearer()), env: e });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { slide: 7, mode: 'follow' });
  assert.deepEqual((await getState(e)).body, { slide: 7, mode: 'follow' });

  res = await onRequestPost({ request: post({ slide: 6 }, { 'x-presenter-key': TEST_KEY }), env: e });
  assert.equal(res.status, 200);
  assert.deepEqual((await getState(e)).body, { slide: 6, mode: 'follow' });
});

test('release-all opens every slide; lock returns to slide 1', async () => {
  const e = env();
  let res = await onRequestPost({ request: post({ action: 'release-all' }, bearer()), env: e });
  assert.equal(res.status, 200);
  assert.deepEqual((await getState(e)).body, { slide: 25, mode: 'released' });

  res = await onRequestPost({ request: post({ action: 'lock' }, bearer()), env: e });
  assert.equal(res.status, 200);
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('out-of-range, non-integer and malformed bodies are 400', async () => {
  const e = env();
  for (const body of [{ slide: 0 }, { slide: 26 }, { slide: 2.5 }, { slide: '3' }, { action: 'nuke' }, {}, 'not json']) {
    const res = await onRequestPost({ request: post(body, bearer()), env: e });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('missing env secret is 503 even with a key', async () => {
  const e = env({ ROTARY_PRESENTER_KEY: undefined });
  const res = await onRequestPost({ request: post({ slide: 3 }, bearer()), env: e });
  assert.equal(res.status, 503);
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('per-IP limiter returns 429; limiter KV errors fail open but never skip the key check', async () => {
  const e = env();
  e.REACTIONS.map.set('rotary-talk:ip:203.0.113.7', '300');
  assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer()), env: e })).status, 429);

  let cursor = null;
  const flaky = {
    async get(key) { if (key.startsWith('rotary-talk:ip:')) throw new Error('kv down'); return cursor; },
    async put(key, value) { if (key.startsWith('rotary-talk:ip:')) throw new Error('kv down'); cursor = value; },
  };
  const e2 = env({ REACTIONS: flaky });
  assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer('wrong')), env: e2 })).status, 401);
  assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer()), env: e2 })).status, 200);
  assert.deepEqual(JSON.parse(cursor), { slide: 3, mode: 'follow' });
});

test('cursor write failure is 503 so the presenter page retries', async () => {
  const e = env({ REACTIONS: { async get() { return null; }, async put(k) { if (k === 'rotary-talk:cursor') throw new Error('429'); } } });
  assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer()), env: e })).status, 503);
});

test('OPTIONS preflight and method dispatch', async () => {
  const pre = await onRequestOptions();
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /x-presenter-key/);
  assert.match(pre.headers.get('access-control-allow-methods'), /POST/);

  const e = env();
  assert.equal((await onRequest({ request: new Request(URL_, { method: 'DELETE' }), env: e })).status, 405);
  assert.equal((await onRequest({ request: new Request(URL_), env: e })).status, 200);
  assert.equal((await onRequest({ request: post({ slide: 4 }, bearer()), env: e })).status, 200);
  assert.equal((await onRequest({ request: new Request(URL_, { method: 'OPTIONS' }), env: e })).status, 204);
});
