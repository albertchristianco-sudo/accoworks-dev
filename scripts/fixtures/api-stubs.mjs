// Sample /api/* answers for scripts/check-pages.mjs.
//
// `astro preview` does not run the Cloudflare Pages Functions, so the browser check
// answers every /api/* request from here. Sample data only; nothing here is shipped.

/**
 * The answer for one /api/* request: `{ json }`, or `{ body, contentType }`, with an
 * optional `status`. An endpoint with no sample answers 404, which the check reports.
 */
export function apiStub(url, method = 'GET') {
  const path = url.pathname;
  if (path === '/api/reactions') return { json: { likes: 3 } };
  return { status: 404, json: { error: `no sample for ${method} ${path}` } };
}
