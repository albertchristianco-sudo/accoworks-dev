// The standalone Forge must keep both inline scripts self-contained. Embed
// the same rules the Pages function imports, without a browser dependency.
import { readFileSync, writeFileSync } from 'node:fs';

const page = new URL('../public/ravenloft-forge/index.html', import.meta.url);
const source = readFileSync(new URL('../src/lib/forge-rules.js', import.meta.url), 'utf8');
const html = readFileSync(page, 'utf8');
const section = /\/\* BEGIN GENERATED PROGRESSION \*\/[\s\S]*?\/\* END GENERATED PROGRESSION \*\//;
if (!section.test(html)) throw new Error('Missing progression markers');
const next = html.replace(section, () => `/* BEGIN GENERATED PROGRESSION */
// Regenerate with node scripts/sync-forge-progression.mjs
${source.replace('export const rules =', 'var forgeRules =')}
forgeRules.install(RF_DATA);
/* END GENERATED PROGRESSION */`);
if (process.argv.includes('--check')) {
  if (html !== next) throw new Error('Run node scripts/sync-forge-progression.mjs');
} else writeFileSync(page, next);
