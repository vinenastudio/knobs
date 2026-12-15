// The Chrome Web Store images: the built extension on our live sites, in Playwright's headless
// Chromium, each on a mat of its own color. Captures at 2x, then draws each image down to the
// store's exact size with no alpha channel, which the store refuses.
// Build first (see packages/extension/README.md, "Store"), then: node scripts/store-shots.mjs [dir]
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const extension = join(import.meta.dirname, '..');
const dist = join(extension, 'dist');
const out = process.argv[2] ? resolve(process.argv[2]) : join(extension, 'store');
const LOGO = join(extension, '../../apps/web/public/favicon.svg');
// Suisse Intl Medium (licensed, not in the repo). Without it the headlines use system-ui.
const FONT = process.env.STORE_FONT;

const panel = (pinned) => ({ open: true, pinned });

const SHOTS = [
  {
    headline: 'Dark mode, without changing your Mac',
    keep: ['device', 'scheme'],
    name: 'scheme',
    state: {
      device: 'iphone-18-pro',
      mat: 'blue',
      mock: true,
      panel: panel(['scheme']),
      scheme: 'dark',
      zoom: 0.68,
    },
    url: 'https://snug.so/',
  },
  {
    headline: 'Bigger text, to see what breaks',
    keep: ['device', 'text'],
    name: 'text',
    state: {
      device: 'pixel-10-pro',
      mat: 'green',
      mock: true,
      panel: panel(['text']),
      text: 22,
      zoom: 0.62,
    },
    url: 'https://caffeinagent.com/',
  },
  {
    headline: 'Right-to-left, on any page',
    keep: ['device', 'locale'],
    name: 'rtl',
    state: {
      device: 'iphone-18-pro',
      locale: { dir: 'rtl', lang: 'ar' },
      mat: 'purple',
      mock: true,
      panel: panel(['locale']),
      scheme: 'light',
      zoom: 0.68,
    },
    url: 'https://caffeinagent.com/blog/keep-mac-awake-lid-closed',
  },
  {
    headline: 'See your colors with color blindness',
    keep: ['device', 'vision'],
    name: 'vision',
    state: {
      device: 'iphone-duo',
      mat: 'red',
      mock: true,
      panel: panel(['vision']),
      posture: 'closed',
      vision: 'deuteranopia',
      zoom: 0.72,
    },
    url: 'https://snug.so/',
  },
];

const TAGLINE = 'Dark mode, mobile view and accessibility tester';

const TILES = [
  {
    device: true,
    file: 'promo-marquee-1400x560.png',
    height: 560,
    logo: 64,
    state: {
      device: 'iphone-18-pro',
      mat: 'magenta',
      mock: true,
      panel: panel(['scheme']),
      scheme: 'dark',
      zoom: 0.5,
    },
    tag: 30,
    title: 64,
    url: 'https://snug.so/',
    width: 1400,
  },
  {
    device: false,
    file: 'promo-small-440x280.png',
    height: 280,
    logo: 48,
    // A color of the user's own, as the mat's color knob takes.
    state: { device: 'iphone-18-pro', mat: '#a34a12', mock: true, panel: { open: false } },
    tag: 20,
    title: 44,
    url: 'https://snug.so/',
    width: 440,
  },
];

const font = FONT ? (await readFile(FONT)).toString('base64') : null;
if (!font) {
  console.log('no STORE_FONT: the headlines use system-ui');
}
const logo = await readFile(LOGO, 'utf8');
const sizedLogo = (px) => logo.replace('<svg ', `<svg width="${px}" height="${px}" `);
const FAMILY = 'StoreSuisse, system-ui, sans-serif';
const INK = '#f4f3ee';

await mkdir(out, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'knobs-store-'));
const context = await chromium.launchPersistentContext(profile, {
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  channel: 'chromium',
  colorScheme: null,
  deviceScaleFactor: 2,
  headless: true,
  viewport: { height: 800, width: 1280 },
});
// Our sites' analytics: these are no visits.
await context.route('**/api/op/**', (route) => route.abort());
const page = context.pages()[0] ?? (await context.newPage());

const ready = () =>
  page.waitForFunction(
    () => window.knobs && document.querySelector('[data-devknobs="panel"]'),
    undefined,
    { timeout: 15_000 },
  );

async function load(url, state, width, height) {
  await page.setViewportSize({ height, width });
  await page.goto(url);
  await ready();
  await page.evaluate(() => window.knobs.reset());
  await page.waitForTimeout(800);
  // The extension hands a tab its knobs a moment after the page starts, over any set before.
  for (let tries = 0; ; tries++) {
    await page.evaluate((st) => window.knobs.setState(st), state);
    await page.waitForTimeout(1500);
    await ready();
    await page.waitForTimeout(3500);
    const now = await page.evaluate(() => window.knobs.getState());
    const lost = ['device', 'mat', 'posture', 'scheme', 'text', 'vision'].filter(
      (knob) => knob in state && now[knob] !== state[knob],
    );
    if (state.locale && now.locale?.dir !== state.locale.dir) {
      lost.push('locale');
    }
    if (lost.length === 0) {
      break;
    }
    if (tries === 3) {
      throw new Error(`${url}: ${lost.join(', ')} did not hold`);
    }
  }
  // The device's own picture: until it loads, knobs draws a plain stand-in.
  await page.waitForFunction(
    () =>
      [
        ...document.querySelector('[data-devknobs="viewport"]').shadowRoot.querySelectorAll('*'),
      ].some((el) =>
        /bezels\//.test(
          `${el.getAttribute('src')} ${el.getAttribute('href')} ${getComputedStyle(el).backgroundImage}`,
        ),
      ),
    undefined,
    { timeout: 20_000 },
  );
  // Wait until the page's text holds still (a ticking clock or counter would be caught mid-roll).
  let last = '';
  for (let tries = 0; tries < 12; tries++) {
    const text = await page.evaluate(() => {
      const frame = document
        .querySelector('[data-devknobs="viewport"]')
        ?.shadowRoot?.querySelector('iframe');
      return (frame?.contentDocument ?? document).body.innerText;
    });
    if (text === last) {
      break;
    }
    last = text;
    await page.waitForTimeout(700);
  }
  // What the last words brought in finishes its move.
  await page.waitForTimeout(1200);
}

// Hides what the store image should not show and lays the overlay (headline, logo) over the page.
async function dress({ html, keep, onlyMat }) {
  await page.evaluate(
    async ({ font, html, keep, onlyMat }) => {
      const panelHost = document.querySelector('[data-devknobs="panel"]');
      const panel = panelHost.shadowRoot;
      for (const row of panel.querySelectorAll('.row')) {
        const label = row.querySelector('.row-label')?.textContent.trim();
        if (label && !keep.includes(label)) {
          row.style.display = 'none';
        }
      }
      // The version, and a local build's branch.
      for (const el of panel.querySelectorAll('.runtime')) {
        el.style.display = 'none';
      }
      const vp = document.querySelector('[data-devknobs="viewport"]').shadowRoot;
      vp.querySelector('.size').style.visibility = 'hidden';
      if (onlyMat) {
        panelHost.style.display = 'none';
        for (const el of vp.querySelectorAll('*')) {
          if (
            !el.matches('.back, .back *, svg.mat, svg.mat *') &&
            !el.querySelector('.back, svg.mat')
          ) {
            el.style.visibility = 'hidden';
          }
        }
      }
      if (font) {
        const bytes = Uint8Array.from(atob(font), (c) => c.charCodeAt(0));
        const face = new FontFace('StoreSuisse', bytes.buffer, { weight: '500' });
        await face.load();
        document.fonts.add(face);
      }
      document.getElementById('store-cap')?.remove();
      const host = document.createElement('div');
      host.id = 'store-cap';
      host.dir = 'ltr';
      host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646';
      host.attachShadow({ mode: 'open' }).innerHTML = html;
      document.documentElement.append(host);
    },
    { font, html, keep, onlyMat },
  );
  await page.waitForTimeout(700);
}

// Captures the 2x page and draws it down to width x height in the page, high quality.
async function save(file, width, height) {
  const data = (await page.screenshot({ type: 'png' })).toString('base64');
  const small = await page.evaluate(
    async ({ data, height, width }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
        resizeHeight: height,
        resizeQuality: 'high',
        resizeWidth: width,
      });
      const canvas = new OffscreenCanvas(width, height);
      // An opaque canvas is written as a PNG with no alpha channel.
      canvas.getContext('2d', { alpha: false }).drawImage(bitmap, 0, 0);
      const out = new Uint8Array(
        await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer(),
      );
      let binary = '';
      for (let i = 0; i < out.length; i += 0x80_00) {
        binary += String.fromCharCode(...out.subarray(i, i + 0x80_00));
      }
      return btoa(binary);
    },
    { data, height, width },
  );
  const png = Buffer.from(small, 'base64');
  // The PNG header: width, height, then the color type at byte 25, 2 for RGB with no alpha.
  if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height || png[25] !== 2) {
    throw new Error(`${file} is not ${width}x${height} with no alpha channel`);
  }
  await writeFile(join(out, file), png);
  console.log('ok', file);
}

try {
  for (const [index, shot] of SHOTS.entries()) {
    await load(shot.url, shot.state, 1280, 800);

    // The device's left edge and top, so the headline column ends before the device.
    const edge = await page.evaluate(() => {
      const vp = document.querySelector('[data-devknobs="viewport"]').shadowRoot;
      let best = vp.querySelector('iframe').getBoundingClientRect();
      for (const el of vp.querySelectorAll('img, svg:not(.mat), div')) {
        const r = el.getBoundingClientRect();
        if (
          r.width > 150 &&
          r.height > 150 &&
          r.width < 1100 &&
          r.left < best.left &&
          r.right >= best.right - 2
        ) {
          best = r;
        }
      }
      return { left: best.left, top: best.top };
    });

    const column = Math.max(220, Math.round(edge.left - 112));
    await dress({
      html: `<div style="position:absolute;left:56px;top:${Math.max(56, Math.round(edge.top))}px;width:${column}px;font:500 40px/1.12 ${FAMILY};letter-spacing:-0.02em;color:${INK};text-wrap:balance">${shot.headline}</div>
        <div style="position:absolute;left:56px;bottom:44px;display:flex;align-items:center;gap:10px;font:500 20px ${FAMILY};color:${INK};opacity:.9">
          <span style="width:28px;height:28px;display:block">${sizedLogo(28)}</span>knobs</div>`,
      keep: shot.keep,
      onlyMat: false,
    });
    await save(`screenshot-${index + 1}-${shot.name}.png`, 1280, 800);
  }

  for (const tile of TILES) {
    await load(tile.url, tile.state, tile.width, tile.height);
    const pad = tile.device ? 72 : 32;
    const column = tile.device ? 470 : tile.width - 2 * pad;
    const gap = tile.logo / 3;
    await dress({
      html: `<div style="position:absolute;left:${pad}px;top:50%;transform:translateY(-50%);width:${column}px;color:${INK};font-family:${FAMILY};font-weight:500">
        <div style="display:flex;align-items:center;gap:${gap}px">
          <span style="width:${tile.logo}px;height:${tile.logo}px;display:block">${sizedLogo(tile.logo)}</span>
          <span style="font-size:${tile.title}px;letter-spacing:-0.03em;line-height:1">knobs</span></div>
        <div style="margin-top:${gap}px;font-size:${tile.tag}px;line-height:1.15;letter-spacing:-0.01em;text-wrap:balance;opacity:.92">${TAGLINE}</div></div>`,
      keep: ['device', 'scheme'],
      onlyMat: !tile.device,
    });
    await save(tile.file, tile.width, tile.height);
  }
} finally {
  await context.close();
  await rm(profile, { force: true, recursive: true });
}
