// Render the Home Screen icons (public/icon-*.png, apple-touch-icon.png) from
// public/favicon.svg, centred on the app's dark background.
//
//   NODE_PATH=$(dirname $(find ~/.npm/_npx -maxdepth 4 -path '*node_modules/playwright' | head -1)) \
//     node scripts/build_icons.cjs
//
// Uses the Playwright + Chromium already on the box (no extra install).
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const pub = join(__dirname, '..', 'public');
const svg = readFileSync(join(pub, 'favicon.svg'), 'utf8').replace('<svg ', '<svg width="360" height="360" ');
const html = `<body style="margin:0"><div style="width:512px;height:512px;display:grid;place-items:center;background:#232323">${svg}</div></body>`;

(async () => {
  const browser = await chromium.launch();
  for (const [file, size] of [['icon-512.png', 512], ['icon-192.png', 192], ['apple-touch-icon.png', 180]]) {
    const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: size / 512 });
    await page.setContent(html);
    await page.screenshot({ path: join(pub, file), clip: { x: 0, y: 0, width: 512, height: 512 } });
    await page.close();
    console.log('wrote', file);
  }
  await browser.close();
})();
