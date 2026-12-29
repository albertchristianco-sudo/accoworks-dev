// Re-captures the overview thumbnails of the Rotary deck (public/rotary-talk/assets/thumbs).
// Serve public/rotary-talk first, then: node scripts/rotary-thumbs.mjs http://localhost:8899/
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const base = process.argv[2];
if (!base) { console.error('Usage: node scripts/rotary-thumbs.mjs <deck url>'); process.exit(1); }
const out = fileURLToPath(new URL('../public/rotary-talk/assets/thumbs/', import.meta.url));
mkdirSync(out, { recursive: true });
const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
const browser = await chromium.launch({ executablePath });
const todo = Array.from({ length: 22 }, (_, i) => i + 1);
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let n; (n = todo.shift()); ) {
    const page = await browser.newPage({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1 });
    await page.goto(`${base}#slide-${n}`);
    await page.waitForFunction(() => window.deck);
    await page.waitForTimeout(n === 16 ? 10500 : n === 8 ? 8500 : 4500);
    await page.screenshot({ path: `${out}${String(n).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 82 });
    await page.close();
  }
}));
await browser.close();
console.log('22 thumbnails saved to', out);
