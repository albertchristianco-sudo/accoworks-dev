// Pages Function: the Barovia party's shared Character Forge sheets.
//
//   GET  /api/forge/health                 -> { ok }                      no PIN
//   GET  /api/forge/party                  -> { role, characters[] }      party or DM PIN
//   GET  /api/forge/c/:slug                -> { slug, sheet, sheetVersion, feats[], role }
//   PUT  /api/forge/c/:slug/sheet          body { sheet, expectedVersion }  party or DM PIN
//        -> { sheetVersion, feats[] } | 409 { sheetVersion } when expectedVersion is stale
//   POST /api/forge/c/:slug/feat/:slot     body { status }                DM PIN only
//
// The same handler is mounted at /ravenloft-forge/api/forge/* because
// forge.accoworks.dev is a Cloudflare URL rewrite onto /ravenloft-forge/*.
//
// Access: Authorization: Bearer <PIN>. FORGE_PARTY_PIN and FORGE_DM_PIN are
// Pages secrets read from `env`; they are never stored, logged or echoed.
// Both are compared in constant time (SHA-256 digests, XOR fold). Only the DM
// PIN can decide a feat; a sheet save never sets a feat's status.
// Storage: D1 binding DB (migrations/0001_forge.sql), which also holds the
// per-address rate limit counters (strongly consistent, unlike KV).

export const LIMITS = {
  maxBodyBytes: 64 * 1024,
  failedAuth: { max: 10, windowSeconds: 15 * 60 },
  writes: { max: 60, windowSeconds: 10 * 60 },
  reads: { max: 600, windowSeconds: 10 * 60 },
};

const SLUG_RE = /^[a-z0-9-]{1,40}$/;
const SLOT_RE = /^asi\d{0,2}$/;
const STATUSES = ['pending', 'approved', 'rejected'];
const ASI_MODES = ['plus2', 'plus1plus1', 'feat'];
const ABILITY_RE = /^(str|dex|con|int|wis|cha)$/;
const MAX_LEVEL = 6;

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...extra } });
}
const fail = (status, error, extra = {}, more = {}) => json({ error, ...more }, status, extra);

const nowIso = () => new Date().toISOString();
const nowSec = () => Math.floor(Date.now() / 1000);

/* ---------- routing ---------- */

// Segments after "/api/forge", whichever mount the request came through.
function segments(url) {
  const path = new URL(url).pathname;
  const at = path.indexOf('/api/forge');
  if (at === -1) return null;
  const rest = path.slice(at + '/api/forge'.length);
  if (rest && !rest.startsWith('/')) return null;
  return rest.split('/').filter(Boolean);
}

function route(seg) {
  if (!seg) return null;
  if (seg.length === 1 && seg[0] === 'health') return { name: 'health', methods: ['GET'] };
  if (seg.length === 1 && seg[0] === 'party') return { name: 'party', methods: ['GET'] };
  if (seg[0] !== 'c' || !SLUG_RE.test(seg[1] || '')) return null;
  if (seg.length === 2) return { name: 'character', slug: seg[1], methods: ['GET'] };
  if (seg.length === 3 && seg[2] === 'sheet') return { name: 'sheet', slug: seg[1], methods: ['PUT'] };
  if (seg.length === 4 && seg[2] === 'feat' && SLOT_RE.test(seg[3])) return { name: 'feat', slug: seg[1], slot: seg[3], methods: ['POST'] };
  return null;
}

/* ---------- auth ---------- */

const enc = new TextEncoder();
async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}
function sameBytes(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length && i < b.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function bearer(request) {
  const m = /^Bearer[ ]+(.+)$/i.exec(request.headers.get('authorization') || '');
  const pin = m ? m[1].trim() : '';
  return pin && pin.length <= 256 ? pin : '';
}
// 'dm', 'party' or null. Both digests are always computed and compared.
async function roleFor(env, pin) {
  const [given, dm, party] = await Promise.all([sha256(pin), sha256(String(env.FORGE_DM_PIN)), sha256(String(env.FORGE_PARTY_PIN))]);
  const isDm = sameBytes(given, dm);
  const isParty = sameBytes(given, party);
  return isDm ? 'dm' : isParty ? 'party' : null;
}
function configured(env) {
  const p = env.FORGE_PARTY_PIN, d = env.FORGE_DM_PIN;
  return typeof p === 'string' && typeof d === 'string' && p.length > 0 && d.length > 0 && p !== d;
}

/* ---------- rate limits (D1, fixed window per hashed address) ---------- */

async function clientKey(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'none';
  const h = await sha256('forge-rl:' + ip);
  return [...h.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hit(DB, bucket, who, windowSeconds) {
  const now = nowSec();
  const row = await DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= ?3 THEN ?2 ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
  ).bind(`${bucket}:${who}`, now + windowSeconds, now).first();
  if (Math.random() < 0.02) await DB.prepare('DELETE FROM rate_limits WHERE reset_at <= ?1').bind(now).run();
  return row;
}

async function lockedOut(DB, who) {
  const row = await DB.prepare('SELECT count, reset_at FROM rate_limits WHERE key = ?1').bind(`auth:${who}`).first();
  if (!row || row.reset_at <= nowSec() || row.count < LIMITS.failedAuth.max) return 0;
  return row.reset_at - nowSec();
}

const tooMany = (seconds) => fail(429, 'Too many requests from this connection. Try again later.', { 'retry-after': String(Math.max(1, seconds)) });

/* ---------- sheets and feat choices ---------- */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// A Forge v3 state as far as the server can check it without the engine; the
// page runs every stored sheet through its own parseImport()/hydrate() on load.
function sheetProblem(sheet) {
  if (!isObj(sheet)) return 'The sheet must be a Character Forge character.';
  if (sheet.v !== 3) return 'The sheet must be a Character Forge v3 state.';
  const level = Number(sheet.level);
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return `The level must be 1 to ${MAX_LEVEL}.`;
  if (typeof sheet.name !== 'string' || !sheet.name.trim() || sheet.name.length > 120) return 'The character needs a name.';
  for (const k of ['cls', 'species', 'background']) {
    if (sheet[k] !== undefined && typeof sheet[k] !== 'string') return `The sheet field ${k} must be text.`;
  }
  if (sheet.featNotes !== undefined) {
    if (!isObj(sheet.featNotes)) return 'featNotes must be an object.';
    for (const [slot, n] of Object.entries(sheet.featNotes)) {
      if (!SLOT_RE.test(slot) || !isObj(n)) return 'featNotes holds an unknown slot.';
      const link = n.link ?? '', why = n.why ?? '';
      if (typeof link !== 'string' || link.length > 500 || (link && !/^https?:\/\//i.test(link))) return 'A feat link must be an http(s) address.';
      if (typeof why !== 'string' || why.length > 4000) return 'A feat note is too long.';
    }
  }
  return '';
}

const slotLevel = (slot) => {
  if (slot === 'asi') return 4;
  const n = Number(slot.slice(3));
  return n >= 4 ? n : null; // "asi2" is a class extra whose level depends on the class
};

// The improvement slots the sheet has spent, with the choice and the note.
function featChoicesOf(sheet) {
  const notes = isObj(sheet.featNotes) ? sheet.featNotes : {};
  const out = [];
  for (const key of Object.keys(sheet)) {
    const m = /^(asi\d{0,2})Mode$/.exec(key);
    if (!m || !ASI_MODES.includes(sheet[key])) continue;
    const slot = m[1], mode = sheet[key];
    const a = String(sheet[slot + 'BumpA'] || ''), b = String(sheet[slot + 'BumpB'] || '');
    let kind, featName, signature;
    if (mode === 'feat') {
      featName = String(sheet[slot + 'Feat'] || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!featName) continue;
      kind = 'feat';
      signature = 'feat:' + featName.toLowerCase().replace(/[^a-z0-9]+/g, '');
    } else if (mode === 'plus2') {
      if (!ABILITY_RE.test(a)) continue;
      kind = 'asi'; featName = `+2 ${a.toUpperCase()}`; signature = 'plus2:' + a;
    } else {
      if (!ABILITY_RE.test(a) || !ABILITY_RE.test(b)) continue;
      kind = 'asi'; featName = `+1 ${a.toUpperCase()}, +1 ${b.toUpperCase()}`; signature = 'plus1plus1:' + [a, b].sort().join(',');
    }
    const n = isObj(notes[slot]) ? notes[slot] : {};
    out.push({ slot, level: slotLevel(slot), kind, featName, signature, link: String(n.link || ''), why: String(n.why || '') });
  }
  return out.sort((x, y) => x.slot.localeCompare(y.slot));
}

// The stored sheet never carries a status: the server's feat_choices row does.
function storable(sheet) {
  const copy = structuredClone(sheet);
  copy.level = Number(copy.level);
  // featNoteFor is the feat step's record of the feat name the DM approved;
  // the server rebuilds it from feat_choices on every read.
  delete copy.featNoteFor;
  if (isObj(copy.featNotes)) {
    for (const n of Object.values(copy.featNotes)) n.status = 'pending';
  }
  return copy;
}

function featOut(r) {
  return {
    slot: r.slot, level: r.level, kind: r.kind, featName: r.feat_name, link: r.link, why: r.why,
    status: r.status, decidedAt: r.decided_at, updatedAt: r.updated_at,
  };
}

async function featRows(DB, characterId) {
  const { results } = await DB.prepare('SELECT * FROM feat_choices WHERE character_id = ?1 ORDER BY slot').bind(characterId).all();
  return results.map(featOut);
}

// What the page loads: the stored sheet with the server's status on each note.
function withStatuses(sheet, feats) {
  delete sheet.featNoteFor;
  const anchors = {};
  for (const f of feats) {
    if (f.kind !== 'feat') continue;
    if (!isObj(sheet.featNotes)) sheet.featNotes = {};
    const n = isObj(sheet.featNotes[f.slot]) ? sheet.featNotes[f.slot] : (sheet.featNotes[f.slot] = { link: f.link, why: f.why });
    n.status = f.status === 'approved' ? 'approved' : 'pending';
    if (f.status === 'approved') anchors[f.slot] = f.featName;
  }
  if (Object.keys(anchors).length) sheet.featNoteFor = anchors;
  return sheet;
}

async function readBody(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > LIMITS.maxBodyBytes) return { error: fail(413, 'Request too large.') };
  const raw = await request.text();
  if (enc.encode(raw).length > LIMITS.maxBodyBytes) return { error: fail(413, 'Request too large.') };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: fail(400, 'Bad request body.') };
  }
}

/* ---------- handlers ---------- */

async function getParty(DB, role) {
  const { results } = await DB.prepare(
    `SELECT c.slug, c.name, c.sheet_json, c.sheet_version, c.updated_at,
            (SELECT COUNT(*) FROM feat_choices f WHERE f.character_id = c.id AND f.status = 'pending') AS pending
     FROM characters c ORDER BY c.name`,
  ).all();
  const characters = results.map((r) => {
    let s = {};
    try { s = JSON.parse(r.sheet_json); } catch { /* listed without details */ }
    return {
      slug: r.slug, name: r.name, level: Number(s.level) || null, cls: s.cls || '', subclass: s.subclass || '',
      sheetVersion: r.sheet_version, updatedAt: r.updated_at, pendingChoices: r.pending,
    };
  });
  return json({ role, characters });
}

async function getCharacter(DB, role, slug) {
  const row = await DB.prepare('SELECT * FROM characters WHERE slug = ?1').bind(slug).first();
  if (!row) return fail(404, 'No such character.');
  const feats = await featRows(DB, row.id);
  const sheet = withStatuses(JSON.parse(row.sheet_json), feats);
  return json({ slug: row.slug, name: row.name, role, sheet, sheetVersion: row.sheet_version, updatedAt: row.updated_at, feats });
}

async function putSheet(DB, role, slug, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  if (!isObj(body)) return fail(400, 'Bad request body.');
  if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) return fail(400, 'expectedVersion is required.');
  const problem = sheetProblem(body.sheet);
  if (problem) return fail(400, problem);

  const sheet = storable(body.sheet);
  const sheetJson = JSON.stringify(sheet);
  if (enc.encode(sheetJson).length > LIMITS.maxBodyBytes) return fail(413, 'Request too large.');
  const at = nowIso();

  // Compare-and-swap on the version: two saves can never both win.
  const saved = await DB.prepare(
    `UPDATE characters SET sheet_json = ?1, name = ?2, sheet_version = sheet_version + 1, updated_at = ?3
     WHERE slug = ?4 AND sheet_version = ?5 RETURNING id, sheet_version`,
  ).bind(sheetJson, sheet.name.trim(), at, slug, body.expectedVersion).first();
  if (!saved) {
    const cur = await DB.prepare('SELECT sheet_version FROM characters WHERE slug = ?1').bind(slug).first();
    if (!cur) return fail(404, 'No such character.');
    return fail(409, 'Someone saved this character after you opened it.', {}, { sheetVersion: cur.sheet_version });
  }

  const choices = featChoicesOf(sheet);
  const stmts = [
    DB.prepare('INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(saved.id, saved.sheet_version, sheetJson, role, at),
    DB.prepare('DELETE FROM feat_choices WHERE character_id = ?1 AND slot NOT IN (SELECT value FROM json_each(?2))')
      .bind(saved.id, JSON.stringify(choices.map((c) => c.slot))),
    ...choices.map((c) => DB.prepare(
      // A save keeps the DM's decision only while the choice is unchanged.
      `INSERT INTO feat_choices (character_id, slot, level, kind, feat_name, signature, link, why, status, decided_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', NULL, ?9)
       ON CONFLICT(character_id, slot) DO UPDATE SET
         level = excluded.level, kind = excluded.kind, feat_name = excluded.feat_name,
         link = excluded.link, why = excluded.why,
         status = CASE WHEN feat_choices.signature = excluded.signature THEN feat_choices.status ELSE 'pending' END,
         decided_at = CASE WHEN feat_choices.signature = excluded.signature THEN feat_choices.decided_at ELSE NULL END,
         signature = excluded.signature, updated_at = excluded.updated_at`,
    ).bind(saved.id, c.slot, c.level, c.kind, c.featName, c.signature, c.link, c.why, at)),
  ];
  await DB.batch(stmts);
  return json({ slug, sheetVersion: saved.sheet_version, updatedAt: at, feats: await featRows(DB, saved.id) });
}

async function postFeat(DB, slug, slot, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  const status = isObj(body) ? body.status : undefined;
  if (!STATUSES.includes(status)) return fail(400, 'status must be pending, approved or rejected.');
  const row = await DB.prepare(
    `UPDATE feat_choices SET status = ?1, decided_at = ?2, updated_at = ?3
     WHERE character_id = (SELECT id FROM characters WHERE slug = ?4) AND slot = ?5 RETURNING *`,
  ).bind(status, status === 'pending' ? null : nowIso(), nowIso(), slug, slot).first();
  if (!row) return fail(404, 'That character has no choice in this slot.');
  return json({ slug, feat: featOut(row) });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    const r = route(segments(request.url));
    if (!r) return fail(404, 'Not found.');
    if (!r.methods.includes(request.method)) return fail(405, 'Method not allowed.', { allow: r.methods.join(', ') });
    if (r.name === 'health') return json({ ok: true });

    const DB = env.DB;
    if (!DB || !configured(env)) {
      console.error('forge api: DB binding or FORGE_PARTY_PIN / FORGE_DM_PIN missing or identical');
      return fail(503, 'The party sheets are not set up yet.');
    }

    const who = await clientKey(request);
    const wait = await lockedOut(DB, who);
    if (wait) return tooMany(wait);

    const pin = bearer(request);
    if (!pin) return fail(401, 'Enter the party PIN.', { 'www-authenticate': 'Bearer' });
    const role = await roleFor(env, pin);
    if (!role) {
      await hit(DB, 'auth', who, LIMITS.failedAuth.windowSeconds);
      return fail(401, 'That PIN is not right.', { 'www-authenticate': 'Bearer' });
    }

    if (r.name === 'feat' && role !== 'dm') return fail(403, 'Only the DM can approve or reject a choice.');

    const limit = request.method === 'GET' ? LIMITS.reads : LIMITS.writes;
    const used = await hit(DB, request.method === 'GET' ? 'read' : 'write', who, limit.windowSeconds);
    if (used && used.count > limit.max) return tooMany(used.reset_at - nowSec());

    if (r.name === 'party') return await getParty(DB, role);
    if (r.name === 'character') return await getCharacter(DB, role, r.slug);
    if (r.name === 'sheet') return await putSheet(DB, role, r.slug, request);
    return await postFeat(DB, r.slug, r.slot, request);
  } catch (err) {
    console.error('forge api: request failed', err && err.message);
    return fail(500, 'Server error.');
  }
}
