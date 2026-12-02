// Pages Function: presenter cursor for the Rotary talk deck at /rotary-talk/ .
// Audience phones may only view slides up to the presenter's current position.
//
//   GET     /api/rotary-talk                     -> { slide, mode }   (public, no-store)
//   POST    /api/rotary-talk  body { slide }     -> { slide, mode }   (presenter only)
//   POST    /api/rotary-talk  body { action }    -> { slide, mode }   action: "release-all" | "lock"
//   OPTIONS /api/rotary-talk                     -> CORS preflight
//
// mode is "follow" (audience follows the presenter and is capped at `slide`) or
// "released" (every slide is open; audience is not pulled along).
//
// POST needs `Authorization: Bearer <key>` or `X-Presenter-Key: <key>`, compared in
// constant time with the ROTARY_PRESENTER_KEY secret from the Pages project environment.
// The cursor lives in the shared REACTIONS KV namespace under a prefixed key.
// CORS allows any origin because the presenter page may be opened from another host;
// no cookies are used or accepted.

const TOTAL = 25;
const CURSOR_KEY = 'rotary-talk:cursor';
const MAX_BODY_BYTES = 1024;
const IP_LIMIT = 300;
const IP_WINDOW_SECONDS = 600;
const DEFAULT_STATE = Object.freeze({ slide: 1, mode: 'follow' });

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-presenter-key',
  'access-control-max-age': '600',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
    },
  });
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

async function readState(env) {
  if (!env.REACTIONS) return { ...DEFAULT_STATE };
  return parseState(await env.REACTIONS.get(CURSOR_KEY));
}

// Per-IP cap on the shared KV namespace, same pattern as coaching.js. Only the limiter
// fails open on KV trouble; the key check below never does.
async function overIpLimit(env, ip) {
  if (!env.REACTIONS || !ip) return false;
  const key = `rotary-talk:ip:${ip}`;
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

export async function onRequestGet({ env }) {
  try {
    return json(await readState(env));
  } catch (err) {
    // Never answer "slide 1" on a KV error: phones would be pulled back to the start.
    console.error('rotary-talk: cursor read failed', err);
    return json({ error: 'Cursor unavailable.' }, 503);
  }
}

export async function onRequestPost({ request, env }) {
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (await overIpLimit(env, ip)) return json({ error: 'Too many requests.' }, 429);

  if (!env.ROTARY_PRESENTER_KEY) {
    console.error('rotary-talk: ROTARY_PRESENTER_KEY is not configured');
    return json({ error: 'Presenter control is not configured.' }, 503);
  }
  if (!(await keyMatches(presentedKey(request), env.ROTARY_PRESENTER_KEY))) {
    return json({ error: 'Unauthorized.' }, 401);
  }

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
