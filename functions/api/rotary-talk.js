// Pages Function: presenter cursor for the Rotary talk deck at /rotary-talk/ .
// Audience phones may only view slides up to the presenter's current position.
//
//   GET     /api/rotary-talk                     -> { slide, mode }   (public, edge-cached ~2s)
//   POST    /api/rotary-talk  body { slide }     -> { slide, mode }   (presenter only)
//   POST    /api/rotary-talk  body { action }    -> { slide, mode }   action: "release-all" | "lock"
//   OPTIONS /api/rotary-talk                     -> CORS preflight
//
// mode is "follow" (audience follows the presenter and is capped at `slide`) or
// "released" (every slide is open; audience is not pulled along). Released sticks: a
// { slide } POST while released changes nothing; only { action: "lock" } leaves it.
//
// GET is cached at the edge for GET_CACHE_SECONDS and reads KV with cacheTtl 60 (the KV
// minimum), so many polling phones cost few KV reads. A phone served by another PoP can
// lag the presenter by up to about 60 seconds; that is the accepted trade-off.
//
// POST needs `Authorization: Bearer <key>` or `X-Presenter-Key: <key>`, compared in
// constant time with the ROTARY_PRESENTER_KEY secret from the Pages project environment.
// The cursor lives in the shared REACTIONS KV namespace under a prefixed key.
// CORS allows any origin because the presenter page may be opened from another host;
// no cookies are used or accepted.

const TOTAL = 25;
const CURSOR_KEY = 'rotary-talk:cursor';
const MAX_BODY_BYTES = 1024;
// Failed-auth budget per IP per fixed window. Successful presenter POSTs are not counted.
const IP_LIMIT = 60;
const IP_WINDOW_SECONDS = 600;
const GET_CACHE_SECONDS = 2;
const KV_CACHE_TTL = 60;
const DEFAULT_STATE = Object.freeze({ slide: 1, mode: 'follow' });

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-presenter-key',
  'access-control-max-age': '600',
};

function json(data, status = 200, cacheControl = 'no-store') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
      ...CORS_HEADERS,
    },
  });
}

function edgeCache() {
  return typeof caches === 'undefined' ? null : caches.default ?? null;
}

// One cache entry for the route: query strings cannot be used to bypass the cache.
function cacheRequest(request) {
  return new Request(new URL('/api/rotary-talk', request.url).toString(), { method: 'GET' });
}

function validSlide(n) {
  return Number.isInteger(n) && n >= 1 && n <= TOTAL;
}

function parseState(raw) {
  if (!raw) return { ...DEFAULT_STATE };
  try {
    const v = JSON.parse(raw);
    if (validSlide(v?.slide) && (v.mode === 'follow' || v.mode === 'released')) {
      return { slide: v.slide, mode: v.mode };
    }
  } catch {
    // fall through to the default
  }
  return { ...DEFAULT_STATE };
}

async function readState(env, options) {
  if (!env.REACTIONS) return { ...DEFAULT_STATE };
  return parseState(await env.REACTIONS.get(CURSOR_KEY, options));
}

// Counts one failed auth attempt for this IP in a fixed window (the window is part of the
// key, so a put never moves its start). Returns true once the IP is over the cap. Only the
// limiter fails open on KV trouble; a bad key is still refused.
async function failedAuthOverLimit(env, ip) {
  if (!env.REACTIONS || !ip) return false;
  const window = Math.floor(Date.now() / 1000 / IP_WINDOW_SECONDS);
  const key = `rotary-talk:rl:${ip}:${window}`;
  try {
    const count = Number.parseInt((await env.REACTIONS.get(key)) ?? '0', 10) || 0;
    if (count >= IP_LIMIT) return true;
    await env.REACTIONS.put(key, String(count + 1), { expirationTtl: IP_WINDOW_SECONDS });
  } catch (err) {
    console.error('rotary-talk: ip guard unavailable', err);
  }
  return false;
}

function presentedKey(request) {
  const auth = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (m) return m[1].trim();
  return (request.headers.get('x-presenter-key') || '').trim();
}

// Constant-time comparison: hash both sides to fixed-length digests, then compare every
// byte without an early exit. Works in Workers and in Node (tests).
async function keyMatches(given, expected) {
  if (!given || !expected) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: { ...CORS_HEADERS, 'cache-control': 'no-store' } });
}

export async function onRequestGet({ request, env, waitUntil }) {
  const cache = edgeCache();
  const key = request ? cacheRequest(request) : null;
  if (cache && key) {
    try {
      const cached = await cache.match(key);
      if (cached) return cached;
    } catch {
      // The edge cache is optional; read KV instead.
    }
  }

  let response;
  try {
    response = json(await readState(env, { cacheTtl: KV_CACHE_TTL }), 200, `public, max-age=${GET_CACHE_SECONDS}`);
  } catch (err) {
    // Never answer "slide 1" on a KV error: phones would be pulled back to the start.
    // Errors stay no-store and are not cached.
    console.error('rotary-talk: cursor read failed', err);
    return json({ error: 'Cursor unavailable.' }, 503);
  }

  if (cache && key) {
    try {
      const write = Promise.resolve(cache.put(key, response.clone())).catch(() => undefined);
      if (typeof waitUntil === 'function') waitUntil(write);
      else await write;
    } catch {
      // The edge cache is optional.
    }
  }
  return response;
}

export async function onRequestPost({ request, env }) {
  if (!env.ROTARY_PRESENTER_KEY) {
    console.error('rotary-talk: ROTARY_PRESENTER_KEY is not configured');
    return json({ error: 'Presenter control is not configured.' }, 503);
  }
  // Authenticate first: only failed attempts count against the per-IP budget.
  if (!(await keyMatches(presentedKey(request), env.ROTARY_PRESENTER_KEY))) {
    const ip = request.headers.get('cf-connecting-ip') || '';
    if (await failedAuthOverLimit(env, ip)) return json({ error: 'Too many requests.' }, 429);
    return json({ error: 'Unauthorized.' }, 401);
  }

  const declared = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return json({ error: 'Request too large.' }, 413);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: 'Request too large.' }, 413);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Bad request body.' }, 400);
  }

  let state;
  if (body?.action === 'release-all') state = { slide: TOTAL, mode: 'released' };
  else if (body?.action === 'lock') state = { slide: 1, mode: 'follow' };
  else if (body?.action === undefined && validSlide(body?.slide)) state = { slide: body.slide, mode: 'follow' };
  else return json({ error: `Send { slide: 1..${TOTAL} } or { action: "release-all" | "lock" }.` }, 400);

  if (!env.REACTIONS) return json({ error: 'Cursor storage unavailable.' }, 503);
  if (state.mode === 'follow' && body.action !== 'lock') {
    // Released sticks: a stray slide change after the talk must not cap the audience again.
    let current;
    try {
      current = await readState(env);
    } catch (err) {
      console.error('rotary-talk: cursor read failed', err);
      return json({ error: 'Cursor storage busy. Try again.' }, 503);
    }
    if (current.mode === 'released') return json(current);
  }
  try {
    await env.REACTIONS.put(CURSOR_KEY, JSON.stringify(state));
  } catch (err) {
    // KV allows about one write per second per key; the presenter page retries.
    console.error('rotary-talk: cursor write failed', err);
    return json({ error: 'Cursor storage busy. Try again.' }, 503);
  }
  return json(state);
}

// Single dispatcher so behavior does not depend on how Pages orders method handlers.
export async function onRequest(context) {
  const method = context.request.method;
  if (method === 'GET' || method === 'HEAD') return onRequestGet(context);
  if (method === 'POST') return onRequestPost(context);
  if (method === 'OPTIONS') return onRequestOptions(context);
  return json({ error: 'Method not allowed.' }, 405);
}
