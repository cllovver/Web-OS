// Renders the SVG logo to PNG icons for iPad home screen / PWA. Run: npm run icons
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const svg = fs.readFileSync(new URL('../public/icons/logo.svg', import.meta.url), 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const page = await browser.newPage();
for (const size of [180, 192, 512]) {
  // iOS masks icons itself, so the PNG is a full-bleed square with the logo gradient.
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:#3d8bff}svg{width:${size * 1.11}px;height:${size * 1.11}px;margin:-${size * 0.055}px}</style>${svg}`);
  await page.screenshot({ path: new URL(`../public/icons/icon-${size}.png`, import.meta.url).pathname });
}
await browser.close();
