// forge.accoworks.dev is a Cloudflare URL rewrite of every path onto
// /ravenloft-forge/<path> of this Pages project, so the Forge page's
// same-origin call to /api/forge/* arrives here. Same handler, same rules.
export { onRequest } from '../../../api/forge/[[path]].js';
