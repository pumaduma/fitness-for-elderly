#!/usr/bin/env node
/**
 * Render the session poster to print-ready PNGs.
 *
 *   npm run poster                 # both sheets
 *   node scripts/make-poster.mjs --sheet=a4
 *   node scripts/make-poster.mjs --sheet=a3 --scale=2.83
 *
 * The design canvas is 1240 × 1754 for both sheets (it is a sheet,
 * not a pixel page), so the render scale decides the paper and DPI:
 *
 *   A4 @300dpi → 2.00×  → 2480 × 3508
 *   A3 @300dpi → 2.83×  → 3508 × 4961
 *
 * Both sheets come from ../poster/partner-session-poster.html; the
 * ?sheet= query switches the type scale.
 */
import puppeteer from 'puppeteer-core';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { statSync } from 'node:fs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SRC = resolve(ROOT, 'poster/partner-session-poster.html');

const W = 1240;   // design canvas (A-series portrait ratio, 1 : √2)
const H = 1754;

const SHEETS = {
  a3: { scale: 2.83, dpi: 300, out: 'poster/partner-session-wednesday-0900.png' },
  a4: { scale: 2.0, dpi: 300, out: 'poster/partner-session-a4.png' },
};

/* ---------- arg parsing ---------- */
const argv = process.argv.slice(2);
const flag = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const which = (flag('sheet') || 'all').toLowerCase();
const scaleOverride = flag('scale') ? Number(flag('scale')) : undefined;

if (!['a3', 'a4', 'all'].includes(which)) {
  console.error(`Unknown sheet "${which}" — use a3, a4 or all.`);
  process.exit(1);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--font-render-hinting=none', '--hide-scrollbars'],
});

let failed = false;

try {
  for (const [name, cfg] of Object.entries(SHEETS)) {
    if (which !== 'all' && which !== name) continue;

    const scale = scaleOverride ?? cfg.scale;
    const out = resolve(ROOT, cfg.out);
    const page = await browser.newPage();

    await page.setViewport({ width: W, height: H, deviceScaleFactor: scale });
    await page.goto(`${pathToFileURL(SRC).href}?sheet=${name}`, {
      waitUntil: 'networkidle0',
      timeout: 60000,
    });

    // Confirm the sheet switch actually took effect.
    const applied = await page.evaluate(() => document.documentElement.dataset.sheet);
    if (applied !== name) {
      throw new Error(`?sheet=${name} did not apply (got "${applied}")`);
    }

    // Webfonts must be resolved before we shoot.
    await page.evaluate(() => document.fonts.ready);
    const fontOk = await page.evaluate(() => document.fonts.check('700 26px "Noto Sans TC"'));
    if (!fontOk) {
      console.warn(`⚠  [${name}] Noto Sans TC did not load — system fonts used instead.`);
    }

    // Overflow guard: the design must fit the sheet exactly.
    const h = await page.evaluate(() => Math.round(document.querySelector('.poster').getBoundingClientRect().height));
    if (h > H + 0.5) {
      console.error(`✗  [${name}] content is ${h - H}px taller than the ${H}px sheet — clipped.`);
      failed = true;
    } else if (h < H - 40) {
      console.warn(`⚠  [${name}] ${H - h}px of empty space below the footer.`);
    }

    await page.screenshot({
      path: out,
      clip: { x: 0, y: 0, width: W, height: H },
      captureBeyondViewport: false,
    });
    await page.close();

    const px = `${Math.round(W * scale)} × ${Math.round(H * scale)}`;
    const kb = Math.round(statSync(out).size / 1024);
    console.log(`✓ ${name.toUpperCase()}  ${px} px  (${kb} KB, ≈${cfg.dpi} dpi)`);
    console.log(`  ${cfg.out}`);
  }
} finally {
  await browser.close();
}

if (failed) process.exit(1);
