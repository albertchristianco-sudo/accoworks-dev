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

test('GET defaults to slide 1 when KV is empty, short public cache, open CORS', async () => {
  const { res, body } = await getState(env());
  assert.equal(res.status, 200);
  assert.deepEqual(body, { slide: 1, mode: 'follow' });
  assert.equal(res.headers.get('cache-control'), 'public, max-age=2');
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
  assert.deepEqual((await getState(e)).body, { slide: 26, mode: 'released' });

  res = await onRequestPost({ request: post({ action: 'lock' }, bearer()), env: e });
  assert.equal(res.status, 200);
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('out-of-range, non-integer and malformed bodies are 400', async () => {
  const e = env();
  for (const body of [{ slide: 0 }, { slide: 27 }, { slide: 2.5 }, { slide: '3' }, { action: 'nuke' }, {}, 'not json']) {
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

// Fake Cache API installed on globalThis for one test.
function installCache(t, impl) {
  const store = new Map();
  const cache = impl ?? {
    store,
    async match(req) { return store.get(req.url)?.clone(); },
    async put(req, res) { store.set(req.url, res); },
  };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: cache } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'caches', descriptor);
    else delete globalThis.caches;
  });
  return cache;
}

function countingKv() {
  const kv = fakeKv();
  kv.puts = [];
  kv.gets = [];
  const innerPut = kv.put;
  const innerGet = kv.get;
  kv.put = async (k, v, o) => { kv.puts.push(k); return innerPut(k, v, o); };
  kv.get = async (k, o) => { kv.gets.push(k); return innerGet(k, o); };
  return kv;
}

const rlUrl = (ip = '203.0.113.7') => `https://accoworks.dev/api/rotary-talk/__rl/${ip}/${Math.floor(Date.now() / 1000 / 600)}`;

test('POST with no key header is 401 and touches no store (no KV, no cache)', async (t) => {
  const cache = installCache(t);
  const kv = countingKv();
  const e = env({ REACTIONS: kv });
  for (let i = 0; i < 100; i++) {
    assert.equal((await onRequestPost({ request: post({ slide: 5 }), env: e })).status, 401);
  }
  assert.equal((await onRequestPost({ request: post({ slide: 5 }, { authorization: 'Bearer  ' }), env: e })).status, 401);
  assert.deepEqual(kv.puts, []);
  assert.deepEqual(kv.gets, []);
  assert.equal(cache.store.size, 0);
});

test('limiter counts only wrong keys, in the Cache API, never in KV; the presenter is never limited', async (t) => {
  const cache = installCache(t);
  const kv = countingKv();
  const e = env({ REACTIONS: kv });
  for (let i = 0; i < 60; i++) {
    assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer('nope')), env: e })).status, 401, `attempt ${i}`);
  }
  assert.equal(await cache.store.get(rlUrl()).clone().text(), '60');
  assert.match(cache.store.get(rlUrl()).headers.get('cache-control'), /^max-age=\d+$/);
  assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer('nope')), env: e })).status, 429);
  // A wrong-key GET shares the same budget.
  assert.equal((await onRequestGet({ request: new Request(URL_, { headers: { ...bearer('nope'), 'cf-connecting-ip': '203.0.113.7' } }), env: e })).status, 429);
  assert.deepEqual(kv.puts, [], 'failed auth never writes KV');
  // The presenter on the same IP (venue wifi) still gets through, and is not counted.
  assert.equal((await onRequestPost({ request: post({ slide: 4 }, bearer()), env: e })).status, 200);
  assert.equal(await cache.store.get(rlUrl()).clone().text(), '60');
  assert.deepEqual(kv.puts, ['rotary-talk:cursor']);

  const kv2 = countingKv();
  for (let i = 0; i < 100; i++) {
    assert.equal((await onRequestPost({ request: post({ slide: (i % 26) + 1 }, bearer()), env: env({ REACTIONS: kv2 }) })).status, 200);
  }
  assert.ok(kv2.puts.every((k) => k === 'rotary-talk:cursor'));
});

test('limiter cache errors fail open but never skip the key check', async (t) => {
  installCache(t, { async match() { throw new Error('cache down'); }, async put() { throw new Error('cache down'); } });
  const e = env();
  assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer('wrong')), env: e })).status, 401);
  assert.equal((await onRequestPost({ request: post({ slide: 3 }, bearer()), env: e })).status, 200);
  assert.deepEqual(JSON.parse(e.REACTIONS.map.get('rotary-talk:cursor')), { slide: 3, mode: 'follow' });
});

test('slide POST after release-all sets follow and returns the written state (released sticks only on the client)', async () => {
  const e = env();
  assert.equal((await onRequestPost({ request: post({ slide: 9 }, bearer()), env: e })).status, 200);
  const rel = await onRequestPost({ request: post({ action: 'release-all' }, bearer()), env: e });
  assert.deepEqual(await rel.json(), { slide: 26, mode: 'released' });

  const res = await onRequestPost({ request: post({ slide: 4 }, bearer()), env: e });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { slide: 4, mode: 'follow' });
  assert.deepEqual((await getState(e)).body, { slide: 4, mode: 'follow' });

  assert.deepEqual(await (await onRequestPost({ request: post({ action: 'lock' }, bearer()), env: e })).json(), { slide: 1, mode: 'follow' });
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('lock then slide always takes the new slide, even when KV reads are stale "released"', async () => {
  const writes = [];
  const staleKv = {
    async get() { return JSON.stringify({ slide: 26, mode: 'released' }); }, // cached PoP value
    async put(k, v) { writes.push([k, JSON.parse(v)]); },
  };
  const e = env({ REACTIONS: staleKv });
  const lock = await onRequestPost({ request: post({ action: 'lock' }, bearer()), env: e });
  assert.deepEqual(await lock.json(), { slide: 1, mode: 'follow' });
  for (const n of [2, 3, 4]) {
    const res = await onRequestPost({ request: post({ slide: n }, bearer()), env: e });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { slide: n, mode: 'follow' });
  }
  assert.deepEqual(writes.map((w) => w[1].slide), [1, 2, 3, 4]);
  assert.ok(writes.every((w) => w[0] === 'rotary-talk:cursor' && w[1].mode === 'follow'));
});

test('presenter GET with the key skips the edge cache and KV cacheTtl and is no-store', async (t) => {
  const cache = installCache(t);
  const kv = fakeKv();
  const opts = [];
  const innerGet = kv.get;
  kv.get = async (k, o) => { opts.push(o); return innerGet(k); };
  const e = env({ REACTIONS: kv });
  // Prime the public edge cache with slide 1.
  await onRequestGet({ request: new Request(URL_), env: e });
  await kv.put('rotary-talk:cursor', JSON.stringify({ slide: 12, mode: 'follow' }));
  assert.deepEqual(await (await onRequestGet({ request: new Request(URL_), env: e })).json(), { slide: 1, mode: 'follow' }, 'public GET is still cached');

  for (const h of [bearer(), { 'x-presenter-key': TEST_KEY }]) {
    const res = await onRequestGet({ request: new Request(URL_, { headers: h }), env: e });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { slide: 12, mode: 'follow' });
  }
  assert.deepEqual(opts.slice(1), [undefined, undefined], 'presenter reads pass no cacheTtl');
  assert.equal(cache.store.size, 1, 'presenter reads are not written to the edge cache');

  const bad = await onRequestGet({ request: new Request(URL_, { headers: bearer('nope') }), env: e });
  assert.equal(bad.status, 401);
});

test('empty presenter key is 401 even when the secret is set', async () => {
  const e = env();
  for (const h of [{ authorization: 'Bearer ' }, { authorization: 'Bearer    ' }, { 'x-presenter-key': '' }, { 'x-presenter-key': '   ' }]) {
    assert.equal((await onRequestPost({ request: post({ slide: 5 }, h), env: e })).status, 401, JSON.stringify(h));
  }
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('oversized bodies are 413 by content-length before reading, and by length after', async () => {
  const e = env();
  let read = false;
  const big = new Request(URL_, { method: 'POST', headers: { ...bearer(), 'content-length': '5000' }, body: '{}' });
  const req = { headers: big.headers, text: async () => { read = true; return '{}'; } };
  assert.equal((await onRequestPost({ request: req, env: e })).status, 413);
  assert.equal(read, false);

  const noLength = { headers: new Headers(bearer()), text: async () => JSON.stringify({ slide: 3, pad: 'x'.repeat(2000) }) };
  assert.equal((await onRequestPost({ request: noLength, env: e })).status, 413);
  assert.deepEqual((await getState(e)).body, { slide: 1, mode: 'follow' });
});

test('GET reads KV with cacheTtl 60 and is served from the edge cache; POST stays no-store', async (t) => {
  const store = new Map();
  const cache = {
    async match(req) { return store.get(req.url)?.clone(); },
    async put(req, res) { store.set(req.url, res); },
  };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: cache } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'caches', descriptor);
    else delete globalThis.caches;
  });

  const kv = fakeKv();
  let gets = 0;
  const innerGet = kv.get;
  kv.get = async (k, opts) => { gets++; assert.deepEqual(opts, { cacheTtl: 60 }); return innerGet(k); };
  const e = env({ REACTIONS: kv });
  const waits = [];
  const ctx = (q = '') => ({ request: new Request(URL_ + q), env: e, waitUntil: (p) => waits.push(p) });

  const first = await onRequestGet(ctx());
  await Promise.all(waits);
  assert.equal(first.headers.get('cache-control'), 'public, max-age=2');
  assert.deepEqual(await first.json(), { slide: 1, mode: 'follow' });
  const second = await onRequestGet(ctx('?bust=1'));
  assert.deepEqual(await second.json(), { slide: 1, mode: 'follow' });
  assert.equal(gets, 1, 'second GET (even with a query string) came from the edge cache');
  assert.deepEqual([...store.keys()], [URL_]);

  kv.get = innerGet;
  const res = await onRequestPost({ request: post({ slide: 3 }, bearer()), env: e });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal((await onRequestPost({ request: post({ slide: 3 }), env: e })).headers.get('cache-control'), 'no-store');
});

test('GET errors are no-store and not cached', async (t) => {
  const store = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: { async match() {}, async put(r, s) { store.set(r.url, s); } } } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'caches', descriptor);
    else delete globalThis.caches;
  });
  const e = env({ REACTIONS: { async get() { throw new Error('kv down'); }, async put() {} } });
  const { res } = await getState(e);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(store.size, 0);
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

test('the API slide count matches the number of slides in the deck', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/rotary-talk/index.html', import.meta.url), 'utf8');
  const slides = (html.match(/<section class="slide[ "]/g) || []).length;
  const src = readFileSync(new URL('../functions/api/rotary-talk.js', import.meta.url), 'utf8');
  const total = Number((src.match(/const TOTAL = (\d+);/) || [])[1]);
  assert.equal(total, slides, 'functions/api/rotary-talk.js TOTAL must equal the slide count in public/rotary-talk/index.html');
});
