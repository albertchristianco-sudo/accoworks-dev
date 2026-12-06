// Sample /api/* answers for scripts/check-pages.mjs.
//
// `astro preview` does not run the Cloudflare Pages Functions, so the browser check
// answers every /api/* request from here. The schedule is built around the moment the
// check runs: Lahug is out now, Guadalupe sits in a possible rotational window, and the
// rest are later today, tomorrow and further out. Sample data only. Nothing here is
// shipped, and nothing here is a real advisory.

import zlib from 'node:zlib';

const HOUR = 3600000;
const NOW = Date.now();
const manilaDay = (time) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(time));
const iso = (time) => new Date(time).toISOString();
/** A wall-clock time on a Cebu day `offset` days from today. */
const at = (offset, hhmm) => `${manilaDay(NOW + offset * 24 * HOUR)}T${hhmm}:00+08:00`;

const entry = (fields) => ({
  kind: 'scheduled',
  flag: null,
  streets: '',
  purpose: '',
  source: 'https://www.visayanelectric.com/serviceinterruptioncalendar',
  sourceTitle: 'Scheduled service interruption',
  areasRaw: fields.area,
  postedAt: iso(NOW - 48 * HOUR),
  ...fields,
});

const LONG_AREA = 'Agsungot, Apas, Banilad, Binaliw, Budlaan, Busay, Cambinocot, Guba, Kalunasan, Lusaran, Malubog, Paril, Pit-os, Pulangbato, Sirao, Talamban, Taptap, Cebu City';
const LONG_STREETS = 'Salinas Drive, Gorordo Avenue, Escario Street, Archbishop Reyes Avenue, Juan Luna Avenue, F. Cabahug Street, Pope John Paul II Avenue, Governor M. Cuenco Avenue and nearby interior roads';

const entries = [
  entry({ start: iso(NOW - 2 * HOUR), end: iso(NOW + 3 * HOUR), hours: 5, area: 'Lahug, Cebu City', streets: 'Portions of Salinas Drive and Gorordo Avenue', purpose: 'Replacement of poles and reconductoring of primary lines.' }),
  entry({ kind: 'rotational', possible: true, start: iso(NOW - 0.5 * HOUR), end: iso(NOW + 0.5 * HOUR), hours: 1, area: 'Guadalupe, Calamba, Capitol Site, Cebu City', sourceTitle: 'Rotational brownout advisory' }),
  entry({ start: iso(NOW + 1.5 * HOUR), end: iso(NOW + 4.5 * HOUR), hours: 3, area: 'Subangdaku, Mandaue', streets: LONG_STREETS, purpose: 'Tree trimming near primary lines.' }),
  entry({ kind: 'emergency', start: iso(NOW + 6 * HOUR), end: iso(NOW + 12 * HOUR), hours: 6, area: 'Tabunok, Talisay', streets: 'Rafael Rabaya Road', flag: 'rescheduled', sourceStatus: 'Rescheduled' }),
  entry({ start: iso(NOW + 7 * HOUR), end: iso(NOW + 9 * HOUR), hours: 2, area: 'Poblacion, Liloan', flag: 'cancelled' }),
  entry({ start: at(1, '09:00'), end: at(1, '14:00'), hours: 5, area: LONG_AREA, streets: 'Portions of Governor M. Cuenco Avenue', purpose: 'Substation maintenance.' }),
  entry({ start: at(1, '08:00'), end: at(1, '12:00'), hours: 4, area: 'Tayud, Consolacion', streets: 'Cansaga Bay Road' }),
  entry({ start: at(3, '08:30'), end: at(3, '12:30'), hours: 4, area: 'Basak San Nicolas, Cebu City', streets: 'C. Padilla Street' }),
  entry({ start: at(6, '07:00'), end: at(6, '11:00'), hours: 4, area: 'Pardo, Cebu City' }),
  entry({ start: at(-1, '09:00'), end: at(-1, '13:00'), hours: 4, area: 'Kasambagan, Cebu City' }),
].sort((a, b) => a.start.localeCompare(b.start));

const outages = {
  updated: iso(NOW),
  window: { from: manilaDay(NOW - 24 * HOUR), to: manilaDay(NOW + 12 * 24 * HOUR), today: manilaDay(NOW) },
  entries,
  posts: [],
  ingest: { checkedAt: iso(NOW - 6 * 60000), latestPostAt: iso(NOW - 3 * HOUR), result: 'ok' },
  calendar: { available: true, checkedAt: iso(NOW - 4 * 60000), count: entries.length, skipped: 0 },
  warnings: [],
};

const fyiWindows = [
  { start: iso(NOW - HOUR), end: iso(NOW + HOUR), hours: 2, feederCount: 6, actual: null },
  { start: at(1, '10:00'), end: at(1, '12:00'), hours: 2, feederCount: 9, actual: null },
];
const fyi = {
  available: true,
  checkedAt: iso(NOW - 3 * 60000),
  sourceStamp: 'sample',
  freshness: 'fresh',
  sourceUrl: 'https://fyi.aboitizpower.com/',
  plans: [
    { id: 'sample-today', date: manilaDay(NOW), windows: fyiWindows.slice(0, 1) },
    { id: 'sample-tomorrow', date: manilaDay(NOW + 24 * HOUR), windows: fyiWindows.slice(1) },
  ],
  advisories: [],
  warnings: [],
};

/** A deterministic scatter of feeder-area dots, as metre offsets around a centre. */
function cloud(lat, lng, count, seed) {
  const points = [];
  let state = seed;
  const next = () => ((state = (state * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < count; i += 1) points.push(Math.round((next() - 0.5) * 2600), Math.round((next() - 0.5) * 2600));
  return { c: [lat, lng], p: points };
}
const fyiMap = {
  version: 1,
  available: true,
  checkedAt: fyi.checkedAt,
  sourceStamp: fyi.sourceStamp,
  freshness: 'fresh',
  sourceUrl: fyi.sourceUrl,
  attribution: { label: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
  bounds: { south: 10.24, west: 123.82, north: 10.42, east: 123.98 },
  clouds: [cloud(10.33, 123.905, 260, 7), cloud(10.345, 123.93, 220, 11), cloud(10.38, 123.95, 200, 31)],
  windows: [
    { start: fyiWindows[0].start, end: fyiWindows[0].end, feederCount: 6, cloudIndexes: [0, 1], confirmedCloudIndexes: [], confirmedUntil: null, operatorState: 'none' },
    { start: fyiWindows[1].start, end: fyiWindows[1].end, feederCount: 9, cloudIndexes: [1, 2], confirmedCloudIndexes: [], confirmedUntil: null, operatorState: 'none' },
  ],
  warnings: [],
};

const rotational = {
  updated: iso(NOW - 3 * HOUR),
  source: '',
  items: [{ date: manilaDay(NOW), start: '1:30PM', end: '2:30PM', area: 'Portion of Cebu City: Guadalupe, Calamba, Capitol Site', via: 'poller' }],
};
const rotationalHealth = { checkedAt: iso(NOW - 5 * 60000), latestPostId: 'sample', latestPostAt: iso(NOW - 3 * HOUR), result: 'ok', detail: '1 slot via poller', pinned: false, lastErrorAt: null };

/** A flat one-colour PNG, standing in for a map tile. */
function flatPng(size, [r, g, b]) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
const TILE = flatPng(256, [228, 232, 236]);

/**
 * The answer for one /api/* request: `{ json }`, or `{ body, contentType }`, with an
 * optional `status`. An endpoint with no sample answers 404, which the check reports.
 */
export function apiStub(url, method = 'GET') {
  const path = url.pathname;
  if (path === '/api/outages') return { json: outages };
  if (path === '/api/fyi') return { json: fyi };
  if (path === '/api/fyi-map') return { json: fyiMap };
  if (path === '/api/where') return { json: { barangay: 'Lahug', city: 'Cebu City', label: 'Lahug, Cebu City' } };
  if (path.startsWith('/api/osm-tiles/')) return { body: TILE, contentType: 'image/png' };
  if (path === '/api/rotational' && method === 'GET') return { json: rotational };
  if (path === '/api/rotational-health') return { json: rotationalHealth };
  if (path === '/api/reactions') return { json: { likes: 3 } };
  return { status: 404, json: { error: `no sample for ${method} ${path}` } };
}
