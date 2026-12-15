// The mirror under Safari's bottom bar against the page itself. The band under the viewport
// must show what the page paints there, as the phone does. Loads the global build into
// Playwright's Chromium, draws an iPhone 17 Pro in compact Safari, and for each element it
// checks puts that element in the band, shoots the band with the bars hidden, then scrolls the
// page one band on and shoots the same document rows in the live frame, just above the band.
// The two must match: a picture, video, drawing or background the band misses shows as a
// difference. The strip between the viewport's bottom and the capsule's top, which Safari
// paints sharp, is checked with the bars on too. A page that scrolls in its body, not its
// document, is scrolled there. The console of the page is read throughout, the frame
// loaded again once, and each address the console tells of a failed CORS request for may
// show there once at most. First, a sample of the page's elements is marked, and each copy of
// them in the band's mirror, a frame of the page's size that runs no script, must lie within a
// px of the page's, all the way down. That layout is checked again after a scroll: on its own
// page in the middle of its pinned section, with --url at --scroll when given and at a third
// and two thirds of the page's scroll. A sticky element that lies where its `top` or `bottom`
// holds it in the viewport, or at the end of its parent, has stuck, at any scroll, and it and
// what is in it are checked by their height only: the mirror sticks nothing, so the copy draws
// it where it lies before it sticks. The rest are checked whole.
// Build first, then: pnpm --filter @vinena/knobs underbar-oracle [index.global.js] [screenshot dir] [--url URL] [--scroll PX] [--dark] [--device ID] [--posture closed|open] [--bypass-csp] [--first]
// With --url and no --scroll it puts the page's first large picture across the band.
// --bypass-csp turns the site's content security policy off for the tab. A strict policy may
// keep the mirror from loading what the page loads, or leave it with no document to read;
// without the flag the checks fail and say so. It is off by default, as a band a strict policy
// blanks for real users would pass with it.
// --device is the device knobs draws, iphone-17-pro by default, and --posture the fold of
// one that folds, as iphone-duo closed. Before each release that touches the engine, run it
// with --url on sugikit.com, mertduzgun.com, knobs.dev, llmond.com and tryprofound.com too.
// Without --url it serves its own page: a rule for its root with more to it than `:root`, an
// icon from a sprite file, a number in a shadow root, a margin a script animates, a
// picture in a round clip, a background picture, a
// drawing, and a picture from another origin that the frame may not read. And videos, of a
// clip the browser records first, whose frames are all the same, so one that plays shows the
// same in the band and in the frame: one that loops under a sound button, one from another
// origin the frame may not read, one that shows only its poster, one scaled in a round clip,
// and six of another origin, paused, with a caption that paints over or under them as the
// browser stacks it. The looping one is watched for some turns: the mirror syncs once at most.
// And what a copy may read otherwise than the frame, each set to move what follows when the
// mirror gets it wrong: a pinned section as Tailwind writes one (a class with `260svh` in its
// name, a sticky child of `100svh`), a class with `calc(100vh-4rem)` in its name, heights in
// vmax, vb and dvb, media rules on the viewport's height, its aspect ratio, scripting and
// resolution (the mirror runs no script), one in a layer, and a string and a url that hold a
// viewport length and must stay as they are. And what the mirror loads otherwise than the
// page: a picture that never loads, with its size in its attributes, without, and without its
// alt too, and a video the page has loaded that has no size in its attributes, and five
// pictures picked from a set by their width at a density that is not whole, whose whole px
// give another shape. And a web font that comes after the mirror's first sync, which the
// mirror must load on its own. And two sheets it imports into a layer after a leading
// `@layer a, b;`, one under a media rule that does not hold, and a video from a blob url.
// And code that must not run in the mirror: an inline handler, a document in an object, a
// script put straight into the mirror, a refresh the page asks for, and a sound that plays on
// its own in a shadow root, which must stay paused and muted there.
// --first prints, for each layout check that fails, the rows where a drift starts, in
// document order: a height that differs, or a top that does while its parent's does not.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import type { Page } from 'playwright-core';

const root = join(import.meta.dirname, '..');
// Playwright comes from the ui package, the one that has it.
const require = createRequire(join(root, '../ui/package.json'));
const { chromium } = require('playwright') as typeof import('playwright-core');

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(name);
  if (at < 0) return null;
  const [value] = args.splice(at, 2).slice(1);
  return value ?? null;
};
const target = flag('--url');
const scrollAt = flag('--scroll');
const device = flag('--device') ?? 'iphone-17-pro';
const posture = flag('--posture');
const dark = args.includes('--dark');
if (dark) args.splice(args.indexOf('--dark'), 1);
const bypassCSP = args.includes('--bypass-csp');
if (bypassCSP) args.splice(args.indexOf('--bypass-csp'), 1);
const firstRows = args.includes('--first');
if (firstRows) args.splice(args.indexOf('--first'), 1);
const script = resolve(args[0] ?? join(root, 'dist/index.global.js'));
const out = args[1] ? resolve(args[1]) : null;

/** A png `width` by `height` px of `pixel`'s colors. */
function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * row + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Stripes that change down the picture, so a picture moved, cut or missing shows. */
const striped = (width: number, height: number) =>
  png(width, height, (x, y) => [
    Math.round((y / height) * 255),
    Math.floor((y / height) * 24) % 2 ? 210 : 50,
    Math.round((x / width) * 255),
  ]);
/**
 * A sprite file, whose dot the page shows through a `use`, in a color from the file's own
 * gradient and a ring from its own style, which also names a class the page has: that one
 * must not reach the page.
 */
const SPRITE = `<svg xmlns="http://www.w3.org/2000/svg"><style>.spr { fill: url(#g); color: #e5484d; } #dot circle { stroke: #111; stroke-width: 4px; } @keyframes paint { from, to { background-color: rgb(0, 0, 255); } } @font-face { font-family: system-ui; src: local(Courier); }</style><script>document.title = "ran"</script><defs><linearGradient id="g"><stop offset="0" stop-color="#f5d90a"/><stop offset="1" stop-color="#e5484d"/></linearGradient></defs><symbol id="dot" viewBox="0 0 40 40"><circle class="spr" cx="20" cy="20" r="16"/></symbol><symbol id="unused"><rect width="40" height="40"/></symbol></svg>`;
const pictures: Record<string, Buffer> = {
  '/hero.png': striped(400, 500),
  '/hero@2x.png': striped(800, 1000),
  '/paper.png': png(240, 160, (x, y) => [(x * 7) % 256, (y * 5) % 256, ((x + y) * 3) % 256]),
  '/away.png': png(300, 200, (x, y) => [240, Math.round((y / 200) * 255), Math.round((x / 300) * 255)]),
  '/still.png': png(640, 360, (x, y) => [Math.floor(x / 40) % 2 ? 230 : 40, Math.round((y / 360) * 255), 120]),
  '/wide.png': png(1000, 646, (x, y) => [Math.round((x / 1000) * 255), 90, Math.round((y / 646) * 255)]),
};
/** A font of one glyph, a box for the letter A, the one the site's demo serves (`apps/web/src/routes/api.demo.$.ts`). */
const FONT = Buffer.from(
  'd09GMgABAAAAAAEcAAoAAAAAAoQAAADUAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAANAo4QAE2AiQDBgsGAAQgBVcHJhvQAQCeB7YtY49aH2Jmkdrn1a/E8/V73bn7NqVRqu1CgmViXMZHO4z9TjPI6vmmeC8vOS7HI0Uea7VaQvLQ5389sE6OTxSABNSWRFigkGSlAQaY7pAxtmNE6jjTRaMOYaaJArxxYU/U3YHCwJUhuNLu0Fqw/5ceCYACjcISa0CDSPdmtkMcJxOmQRBu3180Tns5xid8fF0/e+YI8lcThgJh3GHqoFQWAECmiyBKCygAALRXAdEIKAttSK/E0qb3cuLy1lA/R/3BtONybXwrPaTIjj0BAAA=',
  'base64',
);
/**
 * The sheets the page loads. Two it imports into its layer `b`, after a leading `@layer a, b;`: the
 * first sets the height the page shows, the second only under a media rule that does not hold.
 */
const IMPORTS: Record<string, string> = {
  '/import.css': '.imported { height: 60px; }',
  '/import-wide.css': '.imported { height: 90px; }',
  // The page's web font, by an address relative to this sheet and not to the page.
  '/css/fonts/box.css': '@font-face { font-family: "oracle box"; src: url("../font.woff2") format("woff2"); font-display: block; }',
};
/** A document the page nests in an `<object>`, whose script counts each time it runs inside the mirror. */
const NESTED = `<!doctype html><script>
if (window.frameElement?.ownerDocument.defaultView?.frameElement?.parentElement?.classList.contains('underbar')) top.oracleMirrorRan = (top.oracleMirrorRan || 0) + 1;
</script>`;
/** How late the font comes, in ms. */
const FONT_LATE = 2000;
/** The clip the videos show, recorded in the browser before the page loads. */
let clip: Buffer | null = null;

const page = (away: string, never: string) => `<!doctype html><html data-look="a"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>band oracle</title>
<link rel="stylesheet" href="/css/fonts/box.css">
<style>
html { color-scheme: dark; }
html:root[data-look=a] { --space: 8rem; font-size: 17px; }
.spaced { margin: var(--space, 0) 0 0; font: 600 1.5rem/40px system-ui; }
body { margin: 0; background: #1b1b18; color: #ddd; font: 16px/1.5 system-ui; }
.col { padding: 0 24px; }
.lead { height: 420px; }
.media { display: block; border-radius: 18px; overflow: hidden; margin: 0 0 40px; }
.media img { display: block; width: 100%; height: auto; background: #383835; scale: 1.04; }
.paper { height: 260px; margin: 0 0 40px; border-radius: 12px; background: #383835 url(/paper.png) center / cover no-repeat; }
canvas { display: block; width: 100%; height: 200px; margin: 0 0 40px; }
.away { display: block; width: 100%; height: auto; margin: 0 0 40px; }
.card { position: relative; border-radius: 28px; overflow: clip; margin: 0 0 300px; }
.card video, .clip video { display: block; width: 100%; height: auto; }
.sound { position: absolute; right: 12px; bottom: 12px; width: 44px; height: 44px; border: 0; border-radius: 22px; background: #f4f4f0; }
.clip { display: block; width: 100%; margin: 0 0 300px; border: 0; padding: 0; border-radius: 28px; overflow: clip; background: none; }
.clip video { scale: 1.03; object-fit: contain; background: #2b2b28; }
.case { display: flow-root; height: 160px; margin: 0 0 300px; }
.case video { display: block; top: 0; left: 0; width: 100%; height: 160px; object-fit: cover; }
.case p, .case h2 { width: 70%; height: 60px; margin: 0; background: #f5d90a; color: #111; font: 600 28px/60px system-ui; text-align: center; }
.tail { height: 1400px; }
.icon { display: block; margin: 0 auto; }
@scope (:root[data-look=a]) { .spaced { padding-bottom: 24px; } }
/* No element of this page has an animation in its own style, so the mirror's own rules alone end these where the page has them. */
.still { height: 24px; margin: 0 0 8px; background: rgb(229, 72, 77); }
@keyframes fadein { from { opacity: 0; } }
@keyframes grow { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes paint { from, to { background-color: rgb(229, 72, 77); } }
@layer utilities { .gone-layer { animation: fadein 400ms !important; } }
body .col .gone-specific { animation: fadein 400ms !important; }
.bar { position: relative; background: rgb(0, 0, 255); }
.bar::before { content: ""; position: absolute; inset: 0; background: rgb(229, 72, 77); transform-origin: left; animation: grow 100s linear -30s paused; }
.painted { background: none; animation: paint 1s both; }
/*
 * Entrance animations as a site staggers them, each of which moves its top: done, running, in its delay or held part way
 * when the page is held, each must stand in the copy where the page holds it. One every 200 ms, so some end while the copy loads.
 */
@keyframes rise { 0% { opacity: 0; transform: translateY(8px); } 100% { opacity: 1; transform: none; } }
.rise { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 8px; }
.rise i { width: 6px; height: 8px; background: #f5d90a; animation: rise 300ms backwards; }
/* What the mirror may read otherwise than the frame: each block's height moves what follows when the copy gets it wrong. */
.h-\\[260svh\\] { height: 260svh; }
.h-svh { height: 100svh; }
.sticky { position: sticky; }
.top-0 { top: 0; }
.min-h-\\[calc\\(100vh-4rem\\)\\] { min-height: calc(100vh - 4rem); }
.vmax { height: 10vmax; }
.vb { height: 10vb; }
.dvb { height: 10dvb; }
.reads { margin: 0; height: 20px; background: #2b2b28; }
@media (max-height: 5000px) { .mh { height: 60px; } }
@media (min-height: 5000px) { .tall { height: 60px; } }
/* The frame is about 402 by 714, 0.56 across to its height; a copy as tall as the document would be far under 0.5. */
@media (max-aspect-ratio: 1/2) { .slim { height: 60px; } }
.noscript { display: none; }
@media (scripting: none) { .noscript { display: block; height: 80px; } }
@media (min-resolution: 2dppx) { .dense { height: 40px; } }
@layer x { .mh-layer { height: 20px; background: #2b2b28; } @media (max-height: 5000px) { .mh-layer { height: 60px; } } }
/*
 * A touch target: the copy reads what the frame's css applies, not what its matchMedia, patched by the knobs above it,
 * says. The knobs in the frame rewrite these rules to read touch; the sheets for touch media only, below, they leave to
 * the browser, which reads the mouse.
 */
.touch { height: 20px; }
@media (pointer: coarse) { .touch { height: 44px; } }
.nohover { height: 20px; }
@media (hover: none) { .nohover { height: 44px; } }
.touch-sheet, .nohover-sheet { height: 20px; }
.quote::before { content: "100vh"; display: block; height: 20px; }
/* What the mirror may load otherwise: each holder's height moves what follows when the copy lays its picture or video out otherwise than the page. */
.hold { display: flow-root; padding: 0 0 1px; }
.hold img, .hold video { display: block; width: 100%; height: auto; }
/*
 * A web font the page uses, which comes late, after the mirror's first sync and after the page's other loads: the mirror must
 * get it with no change to the page. Held for, so the page shows it once it comes, as an optional one coming that late would not.
 */
.boxed { margin: 0; height: 24px; font: 20px/24px "oracle box", system-ui; }
.url { height: 40px; background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8'%3E%3Crect class='9vh/' width='8' height='8' fill='%23e5484d'/%3E%3C/svg%3E"); }
</style><style>
/* Sheets it imports, which a constructed sheet drops: their layer, their media and the order the leading statement gives the layers must hold. */
@layer a, b;
@import url(/import.css) layer(b);
@import url(/import-wide.css) layer(b) (min-width: 5000px);
@layer a { .imported { height: 30px; } }
.imported { margin: 0; background: #2b2b28; }
</style><style media="(pointer: coarse)">.touch-sheet { height: 44px; }</style><style media="(hover: none)">.nohover-sheet { height: 44px; }</style><script src="/devknobs.js"></script></head><body><div class="col">
<div class="lead"></div>
<h2 class="spaced" id="spaced">Spaced by the root's look</h2>
<count-up id="count">7</count-up>
<p id="lift" style="margin: 0; height: 40px">moved by a script</p>
<span class="media"><img id="hero" loading="lazy" src="/hero.png" srcset="/hero.png 1x, /hero@2x.png 2x" alt=""></span>
<div class="paper" id="paper"></div>
<canvas id="chart" width="708" height="400"></canvas>
<img class="away" id="away" src="${away}/away.png" alt="" style="margin-bottom: 300px">
<div class="card"><video id="loop" src="/clip.webm" muted loop autoplay playsinline width="640" height="360"></video><button class="sound"></button></div>
<div class="card"><video id="cors" src="${away}/clip.webm" muted loop autoplay playsinline width="640" height="360"></video></div>
<div class="card"><video id="wait" src="/clip.webm" poster="/still.png" muted playsinline preload="none" width="640" height="360"></video></div>
<button class="clip"><video id="scaled" src="${away}/clip.webm" muted playsinline preload="auto" width="640" height="360"></video></button>
<section class="case" id="paint-a"><div style="position: relative; height: 0"><video style="position: absolute; z-index: -10" src="${away}/clip.webm" muted playsinline preload="auto"></video></div><h2 style="margin-top: 50px">over</h2></section>
<section class="case" id="paint-b" style="position: relative"><video style="position: absolute; z-index: 2" src="${away}/clip.webm" muted playsinline preload="auto"></video><div style="position: relative"><p style="position: absolute; z-index: 5; top: 50px">over</p></div></section>
<section class="case" id="paint-c"><video style="position: relative" src="${away}/clip.webm" muted playsinline preload="auto"></video><p style="opacity: 0.9; margin-top: -110px">over</p></section>
<section class="case" id="paint-e"><p style="z-index: 5; margin-top: 50px">under</p><video style="position: relative; margin-top: -110px" src="${away}/clip.webm" muted playsinline preload="auto"></video></section>
<section class="case" id="paint-h"><div style="position: sticky; top: 0; height: 0"><p style="position: absolute; z-index: 50; top: 50px">under</p></div><video style="position: relative" src="${away}/clip.webm" muted playsinline preload="auto"></video></section>
<section class="case" id="paint-s"><div style="position: sticky; top: 0; height: 0"><video style="position: absolute; z-index: 3" src="${away}/clip.webm" muted playsinline preload="auto"></video></div><p style="position: relative; z-index: 1; margin-top: 50px">over</p></section>
<svg class="icon" id="icon" viewBox="0 0 40 40" width="40" height="40"><use href="/sprite.svg#dot"/></svg>
<p class="spr" style="margin: 0; height: 24px; font: 600 20px/24px system-ui">the sprite's own style reaches only the sprite</p>
<div class="still gone-layer" data-oracle-color="229,72,77"></div>
<div class="still gone-specific" data-oracle-color="229,72,77"></div>
<div class="still bar" data-oracle-color="0,0,255"></div>
<div class="still painted" data-oracle-color="229,72,77"></div>
<div class="rise" id="rise"><i></i><i style="animation-delay: 2s"></i><i style="animation-delay: 60s"></i><i style="animation: rise 600ms -300ms backwards paused"></i>${Array.from({ length: 40 }, (_, at) => `<i style="animation-delay: ${at * 200}ms"></i>`).join('')}</div>
<section class="h-[260svh]" id="pin"><div class="sticky top-0 h-svh" style="background: #2b2b28"><p style="margin: 0">pinned</p></div></section>
<p id="after-pin" style="margin: 0; height: 24px">after the pin</p>
<div class="min-h-[calc(100vh-4rem)]" id="calc"><p style="margin: 0">a class with a viewport length in its name</p></div>
<div class="vmax" id="vmax"></div>
<div class="vb" id="vb"></div>
<div class="dvb" id="dvb"></div>
<div class="reads mh" id="mh"></div>
<div class="reads tall" id="tall"></div>
<div class="reads slim" id="slim"></div>
<div class="reads noscript" id="noscript"></div>
<div class="reads dense" id="dense"></div>
<div class="mh-layer" id="mh-layer"></div>
<div class="imported" id="imported"></div>
<div class="reads touch" id="touch"></div>
<div class="reads nohover" id="nohover"></div>
<div class="reads touch-sheet" id="touch-sheet"></div>
<div class="reads nohover-sheet" id="nohover-sheet"></div>
<p class="quote" id="quote" style="margin: 0">a string that holds a viewport length</p>
<div class="url" id="url"></div>
<div class="hold" id="pending"><img loading="lazy" src="${never}/never.png" width="910" height="102" alt="a picture that never loads, with a long text in its alt that takes a few lines where the browser shows it in place of the picture"></div>
<div class="hold" id="pending-bare"><img loading="lazy" src="${never}/never.png" alt="a picture that never loads, with a long text in its alt that takes a few lines where the browser shows it in place of the picture"></div>
<div class="hold" id="pending-plain"><img loading="lazy" src="${never}/never.png"></div>
<div class="hold" id="video-bare"><video id="bare" src="/clip.webm" muted playsinline preload="auto"></video></div>
<div class="hold" id="picked">${'<img class="pick" src="/wide.png" srcset="/wide.png 1000w" sizes="380px" width="1000" height="646" alt="">'.repeat(5)}</div>
<p class="boxed" id="boxed">AAAA</p>
<img id="handler" src="/missing.png" alt="" style="display: none" onerror="if (window.frameElement?.parentElement?.classList.contains('underbar')) top.oracleMirrorRan = (top.oracleMirrorRan || 0) + 1">
<object id="nested" data="/nested.html" type="text/html" style="position: absolute; width: 1px; height: 1px"></object>
<sound-box id="sound"></sound-box>
<div class="card"><video id="blob" muted loop autoplay playsinline width="640" height="360"></video></div>
<div class="tail"></div>
</div><script>
const pen = document.getElementById('chart').getContext('2d');
for (let x = 0; x < 708; x += 12) {
  pen.fillStyle = 'hsl(' + x / 2 + ' 80% 55%)';
  pen.fillRect(x, 400 - ((x * 37) % 380), 10, 400);
}
// A number drawn in a shadow root, which lays its host out, and a margin a script animates.
customElements.define('count-up', class extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: 'open' }).innerHTML = '<style>:host { display: block; height: 48px; font: 600 32px/48px system-ui; }</style><slot></slot>';
  }
});
// This script counts each time it runs inside the band's mirror, as it would were the mirror to load the page.
if (window.frameElement?.parentElement?.classList.contains('underbar')) top.oracleMirrorRan = (top.oracleMirrorRan || 0) + 1;
// A sound that plays on its own in a shadow root: the mirror must hold it paused and muted.
customElements.define('sound-box', class extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: 'open' }).innerHTML = '<audio autoplay loop src="/clip.webm"></audio>';
  }
});
// A video from a blob url, which the mirror cannot count on loading: it shows a still of the live frame.
fetch('/clip.webm').then((response) => response.blob()).then((blob) => {
  document.getElementById('blob').src = URL.createObjectURL(blob);
});
document.getElementById('lift').animate([{ marginTop: '0px' }, { marginTop: '40px' }], { duration: 1, fill: 'forwards' });
// The turns the looping video took, each a seek back to its start.
window.turns = 0;
document.getElementById('loop').addEventListener('seeked', () => window.turns++);
</script></body></html>`;

/**
 * Record `seconds` of a clip in `tab` as webm, its frames all the same: stripes and a square,
 * drawn again at each frame, so the recorder takes each.
 */
async function recordClip(tab: Page, seconds: number): Promise<Buffer> {
  const data = await tab.evaluate(async (long) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const pen = canvas.getContext('2d');
    if (!pen) throw new Error('no canvas');
    const draw = () => {
      for (let y = 0; y < 360; y += 20) {
        pen.fillStyle = `hsl(${y} 70% ${y % 40 ? 30 : 60}%)`;
        pen.fillRect(0, y, 640, 20);
      }
      pen.fillStyle = '#fff';
      pen.fillRect(40, 40, 120, 120);
    };
    draw();
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 8e6 });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const stopped = new Promise((done) => (recorder.onstop = done));
    recorder.start();
    const end = performance.now() + long * 1000;
    await new Promise<void>((done) => {
      const step = () => {
        draw();
        if (performance.now() < end) requestAnimationFrame(step);
        else done();
      };
      step();
    });
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, seconds);
  return Buffer.from(data, 'base64');
}

const code = await readFile(script, 'utf8');
const serve = (html: () => string) => (request: IncomingMessage, response: ServerResponse) => {
  const path = (request.url ?? '/').split('?')[0] ?? '/';
  const picture = pictures[path];
  if (picture) {
    response.setHeader('content-type', 'image/png');
    response.end(picture);
  } else if (path === '/clip.webm' && clip) {
    // In the parts the browser asks for, as a video is.
    response.setHeader('content-type', 'video/webm');
    response.setHeader('accept-ranges', 'bytes');
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
      response.statusCode = 206;
      response.setHeader('content-range', `bytes ${start}-${end}/${clip.length}`);
      response.end(clip.subarray(start, end + 1));
    } else response.end(clip);
  } else if (path === '/devknobs.js') {
    response.setHeader('content-type', 'text/javascript');
    response.end(code);
  } else if (path === '/nested.html') {
    response.setHeader('content-type', 'text/html');
    response.end(NESTED);
  } else if (Object.hasOwn(IMPORTS, path)) {
    response.setHeader('content-type', 'text/css');
    response.end(IMPORTS[path] ?? '');
  } else if (path === '/sprite.svg') {
    response.setHeader('content-type', 'image/svg+xml');
    response.end(SPRITE);
  } else if (path === '/css/font.woff2') {
    // Late each time it is asked for, by the page and by knobs, so it comes once the page's other loads are done.
    response.setHeader('content-type', 'font/woff2');
    setTimeout(() => response.end(FONT), FONT_LATE);
  } else {
    response.setHeader('content-type', 'text/html');
    response.end(html());
  }
};
const listen = async (handler: ReturnType<typeof serve>, host: string) => {
  const server = createServer(handler);
  await new Promise<void>((done) => server.listen(0, host, done));
  return { server, port: (server.address() as AddressInfo).port };
};
// The other origin: another host name, with no CORS headers, so its picture taints a canvas.
const other = await listen(
  serve(() => ''),
  '127.0.0.1',
);
// One that never answers, so a picture from it stays loading for the whole run. A port of its own, so the requests it holds open take none of the others' connections.
const never = await listen(() => {}, '127.0.0.1');
const own = await listen(
  serve(() => page(`http://localhost:${other.port}`, `http://127.0.0.1:${never.port}`)),
  '127.0.0.1',
);
const base = target ?? `http://127.0.0.1:${own.port}/`;

/** How far in from either side the screen's round corners reach over the band, in the top page's css px. */
const CORNER = 64;
/** How far up the screen's bottom edge reaches over the band, in the top page's css px. */
const EDGE = 2;
/**
 * Shots this close show the same page: a picture the mirror draws again at another
 * size moves a hard edge by a part of a px, while a band that misses a picture is 15 to 140
 * apart.
 */
const close = (gap: { mean: number; off: number }) => gap.mean < 12 && gap.off < 0.1;
/**
 * The spots whose band holds only flat color, text and the sprite's icon, nothing a picture
 * of the page draws at another size: they must match but for the screen's edge and font
 * antialias, about 1 in 100 px on a Mac and 3 in 100 on Linux, so an icon drawn with the
 * sprite file's style leaking into the page, about 9 in 100, shows.
 */
const EXACT = new Set(['icon']);
const exact = (gap: { mean: number; off: number }) => gap.mean < 5 && gap.off < 0.05;
/** How many px of a shot a css px of the top page takes. */
const SHOT = 2;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * How far apart two shots of the same size are, `inset` px in from either side and `cut` px at
 * the bottom left out: the
 * mean difference of a channel, 0 to 255, and the share of px off by more than 48 in any
 * channel. And the shift down of the first, in px of the shots, that brings them closest, to
 * tell a picture moved from one missing.
 */
async function difference(tab: Page, a: Buffer, b: Buffer, inset: number, cut = 0): Promise<{ mean: number; off: number; shift: number; shifted: number }> {
  return tab.evaluate(
    async ([one, two, side, end]) => {
      const read = async (data: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('no canvas');
        context.drawImage(image, 0, 0);
        return { px: context.getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height };
      };
      const [first, second] = await Promise.all([read(one), read(two)]);
      const width = Math.min(first.width, second.width);
      const height = Math.min(first.height, second.height) - end;
      const compare = (shift: number) => {
        let sum = 0;
        let off = 0;
        let count = 0;
        for (let y = Math.max(0, shift); y < Math.min(height, height + shift); y++) {
          for (let x = side; x < width - side; x++) {
            const at = (y * first.width + x) * 4;
            const to = ((y - shift) * second.width + x) * 4;
            let worst = 0;
            for (let channel = 0; channel < 3; channel++) {
              const gap = Math.abs((first.px[at + channel] ?? 0) - (second.px[to + channel] ?? 0));
              sum += gap;
              worst = Math.max(worst, gap);
            }
            if (worst > 48) off++;
            count++;
          }
        }
        return { mean: sum / (count * 3), off: off / count };
      };
      const still = compare(0);
      let shift = 0;
      let shifted = still.mean;
      for (let by = -8; by <= 8; by++) {
        const mean = compare(by).mean;
        if (mean < shifted) {
          shift = by;
          shifted = mean;
        }
      }
      return { ...still, shift, shifted };
    },
    [a.toString('base64'), b.toString('base64'), inset, cut] as const,
  );
}

/** The band, the frame's viewport, its scroll, and the top of the capsules over the band, in the top page's css px. */
async function measure(tab: Page) {
  return tab.evaluate(() => {
    const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
    const frame = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]');
    const band = shadow?.querySelector<HTMLElement>('.underbar');
    const view = frame?.contentWindow;
    if (!shadow || !frame || !band || band.hidden || !view) return null;
    const box = band.getBoundingClientRect();
    const body = view.document.body;
    const inBody = body && view.document.scrollingElement !== body ? body.scrollTop : 0;
    const capsules = [...shadow.querySelectorAll('.capsule')].map((node) => node.getBoundingClientRect().top).filter((top) => top > box.top);
    return {
      band: { x: box.x, y: box.y, width: box.width, height: box.height },
      scale: frame.getBoundingClientRect().width / view.innerWidth,
      innerHeight: view.innerHeight,
      scrollY: view.scrollY + inBody,
      capsule: capsules.length > 0 ? Math.min(...capsules) : null,
    };
  });
}

async function scrollFrame(tab: Page, y: number): Promise<void> {
  await tab.evaluate((to) => {
    const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
    const view = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow;
    if (!view) return;
    // A page whose root does not scroll and whose body does is scrolled in its body.
    const { body, documentElement: root } = view.document;
    if (root.scrollHeight <= view.innerHeight && body && body.scrollHeight > body.clientHeight) body.scrollTop = to;
    else view.scrollTo(0, to);
  }, y);
  // The mirror follows the scroll at once, and a page that changes as it scrolls syncs it again, a quarter second apart at least.
  await tab.waitForTimeout(1200);
}

/** Hide or show the bars, and the seams on the frame's edges, so the band and the frame show bare. */
async function bars(tab: Page, shown: boolean): Promise<void> {
  await tab.evaluate((on) => {
    const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
    if (!shadow) return;
    let style = shadow.querySelector('style[data-oracle]');
    if (!style) {
      style = document.createElement('style');
      style.setAttribute('data-oracle', '');
      style.textContent = '.browser, .seam { visibility: hidden !important; }';
      shadow.append(style);
    }
    (style as HTMLStyleElement).disabled = on;
  }, shown);
  await tab.waitForTimeout(100);
}

/** Where in the frame's document each element the fixture checks lies, or a page's first picture taller than `least` past its first screen. */
async function places(tab: Page, least: number): Promise<{ name: string; top: number; height: number }[]> {
  return tab.evaluate(
    ([fixture, tall]) => {
      const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
      const view = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow;
      if (!view) return [];
      const body = view.document.body;
      const scrolled = view.scrollY + (body && view.document.scrollingElement !== body ? body.scrollTop : 0);
      const at = (name: string, node: Element | null | undefined) => {
        const rect = node?.getBoundingClientRect();
        return rect ? [{ name, top: rect.top + scrolled, height: rect.height }] : [];
      };
      if (fixture) {
        const ids = ['icon', 'hero', 'paper', 'chart', 'away', 'loop', 'cors', 'wait', 'scaled', 'paint-a', 'paint-b', 'paint-c', 'paint-e', 'paint-h', 'paint-s', 'blob'];
        return ids.flatMap((id) => at(id, view.document.getElementById(id)));
      }
      const picture = [...view.document.querySelectorAll('img')].find((node) => {
        const rect = node.getBoundingClientRect();
        return rect.height >= tall && rect.top + scrolled > view.innerHeight;
      });
      return at('picture', picture);
    },
    [!target, least] as const,
  );
}

/** How many of the page's elements the layout of the copy is checked at, at most. */
const SAMPLE = 400;
/** How far an element of the copy may lie from the page's, in css px. */
const DRIFT = 1;

/**
 * How many elements were marked and found in the copy, how many of those the page moved on
 * its own while it was measured, how many were checked by their height only for being stuck or in a stuck one,
 * and each of the rest, its top and height on the page and in the copy, the worst apart first.
 */
interface Drift {
  marked: number;
  found: number;
  moved: number;
  pinned: number;
  /** The band's mirror has no document the top page can read. */
  blocked: boolean;
  rows: { name: string; top: number; height: number; copyTop: number; copyHeight: number; off: number; parentOff: number | null }[];
}

/**
 * The band's mirror against what the page shows: each element of the page with a
 * `data-oracle-color` is scrolled into the band, and the pixel drawn in the middle of its copy
 * must be that color at the first frame after a sync, so what fades it or covers it counts. The
 * mirror ends each animation at once, so one the page has run, or holds part way, shows
 * otherwise there at once. The copies are told by their order among the elements with the mark,
 * the same in both.
 */
async function firstFrame(tab: Page, below: number): Promise<{ name: string; want: string; drawn: string }[]> {
  const marks = await tab.evaluate(() => {
    const view = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow;
    return [...(view?.document.querySelectorAll('[data-oracle-color]') ?? [])].map((node) => {
      const box = node.getBoundingClientRect();
      return {
        name: `${node.localName}.${[...node.classList].join('.')}${node.getAttribute('style') ? '[style]' : ''}`,
        want: node.getAttribute('data-oracle-color') ?? '',
        middle: box.top + (view?.scrollY ?? 0) + box.height / 2,
      };
    });
  });
  if (marks.length === 0) return [{ name: 'the page', want: 'elements with a color', drawn: 'none' }];
  const wrong = [];
  await bars(tab, false);
  for (const [at, { name, want, middle }] of marks.entries()) {
    await scrollFrame(tab, middle - below);
    const point = await tab.evaluate(async (at) => {
      const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
      const page = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentDocument;
      const band = shadow?.querySelector('.underbar');
      const mirror = band?.querySelector('iframe');
      // A change in the page makes the mirror sync: its new body is held at its first frame, before an animation it starts again can end.
      const root = mirror?.contentDocument?.documentElement;
      if (!page?.body || !root) return null;
      const fresh = await new Promise<boolean>((done) => {
        const watch = new MutationObserver((records) => {
          if (!records.some((record) => [...record.addedNodes].some((node) => node.nodeName === 'BODY'))) return;
          watch.disconnect();
          for (const animation of root.ownerDocument.getAnimations()) animation.pause();
          done(true);
        });
        watch.observe(root, { childList: true });
        setTimeout(() => done(false), 5000);
        page.body.toggleAttribute('data-oracle-turn');
      });
      if (!fresh) return null;
      const copy = mirror?.contentDocument?.querySelectorAll('[data-oracle-color]')[at];
      if (!band || !mirror?.contentWindow || !copy) return null;
      const frame = mirror.getBoundingClientRect();
      const scale = frame.width / mirror.contentWindow.innerWidth;
      const box = copy.getBoundingClientRect();
      const x = frame.left + (box.left + box.width / 2) * scale;
      const y = frame.top + (box.top + box.height / 2) * scale;
      const shown = band.getBoundingClientRect();
      return y > shown.top && y < shown.bottom ? { x, y } : null;
    }, at);
    if (!point) {
      wrong.push({ name, want, drawn: 'no copy in the band' });
      continue;
    }
    const shot = await tab.screenshot({ clip: { x: point.x - 1, y: point.y - 1, width: 2, height: 2 } });
    const drawn = await tab.evaluate(async (data) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      pen?.drawImage(bitmap, 0, 0);
      return [...(pen?.getImageData(bitmap.width >> 1, bitmap.height >> 1, 1, 1).data ?? [])].slice(0, 3);
    }, shot.toString('base64'));
    const channels = want.split(',').map(Number);
    if (drawn.length < 3 || drawn.some((value, channel) => Math.abs(value - (channels[channel] ?? 0)) > 40)) {
      wrong.push({ name, want, drawn: drawn.join(',') || 'nothing' });
    }
  }
  await bars(tab, true);
  await scrollFrame(tab, 0);
  return wrong;
}

/** Each marking takes a round of its own, so a mirror with the marks of an earlier check is not taken for this one's. */
let rounds = 0;

/**
 * The page's elements against their copies in the band's mirror: a sample of the elements of
 * the frame's document gets a mark, the mirror syncs and takes it along, and each element's
 * top in the document and its height, the page's and the copy's, are compared, the worst
 * apart first. A sticky element that lies where its `top` or `bottom` holds it in the
 * viewport, a px either way, or at the end of its parent, where a parent scrolled past pushes
 * it, has stuck, at any scroll: a bar stuck to the bottom whose place is below the fold is
 * stuck at the top too. The mirror sticks nothing, so it draws such an element where it lies
 * before it sticks: it, and what is in it, is checked by its height only. Every other element
 * is checked whole.
 */
async function layoutDrift(tab: Page): Promise<Drift> {
  let drift: Drift = { marked: 0, found: 0, moved: 0, pinned: 0, blocked: false, rows: [] };
  // A page that draws its elements again drops the marks, so it is marked again, a few times at most.
  for (let turn = 0; turn < 3 && !drift.blocked && (drift.marked === 0 || drift.found === 0); turn++) {
    const round = rounds++;
    const { count: marked, pinned } = await tab.evaluate(([most, round]) => {
      const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
      const view = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow;
      if (!view?.document.body) return { count: 0, pinned: 0 };
      for (const node of view.document.querySelectorAll('[data-oracle-at]')) node.removeAttribute('data-oracle-at');
      // The page holds still while it is measured: what an animation moves stays where it is now.
      const held = view.document.getAnimations().filter((animation) => animation.playState === 'running');
      for (const animation of held) animation.pause();
      Reflect.set(view, 'oracleHeld', [...((Reflect.get(view, 'oracleHeld') as Animation[] | undefined) ?? []), ...held]);
      // What the page does not show, as the content of a closed details, is laid out only when asked, so it is left out.
      /**
       * Whether each sticky element lies where its `top` or `bottom` holds it in the viewport, a
       * px either way, or at the end of its parent, where a parent scrolled past pushes it.
       */
      const stuckOnes = new Map<Element, boolean>();
      const isStuck = (node: Element) => {
        let stuck = stuckOnes.get(node);
        if (stuck === undefined) {
          const { top, bottom, marginTop, marginBottom } = view.getComputedStyle(node);
          const box = node.getBoundingClientRect();
          const held = (top !== 'auto' && Math.abs(box.top - parseFloat(top)) <= 1) || (bottom !== 'auto' && Math.abs(box.bottom - (view.innerHeight - parseFloat(bottom))) <= 1);
          const parent = node.parentElement;
          let pushed = false;
          if (parent && !held) {
            const room = view.getComputedStyle(parent);
            const inner = parent.getBoundingClientRect();
            pushed =
              (top !== 'auto' && Math.abs(box.bottom + parseFloat(marginBottom) - (inner.bottom - parseFloat(room.borderBottomWidth) - parseFloat(room.paddingBottom))) <= 1) ||
              (bottom !== 'auto' && Math.abs(box.top - parseFloat(marginTop) - (inner.top + parseFloat(room.borderTopWidth) + parseFloat(room.paddingTop))) <= 1);
          }
          stuck = held || pushed;
          stuckOnes.set(node, stuck);
        }
        return stuck;
      };
      const sticky = new Set<Element>();
      const shown = [...view.document.body.querySelectorAll('*')].filter((node) => {
        if (['script', 'style', 'link', 'noscript', 'template'].includes(node.localName)) return false;
        if (node.closest('[data-devknobs]') || !node.checkVisibility()) return false;
        let nearest: Element | null = null;
        for (let at: Element | null = node; at; at = at.parentElement) {
          const position = view.getComputedStyle(at).position;
          if (position === 'fixed') return false;
          if (position === 'sticky' && !nearest) nearest = at;
        }
        if (node.getBoundingClientRect().height <= 0) return false;
        if (nearest && isStuck(nearest)) sticky.add(node);
        return true;
      });
      const step = Math.max(1, shown.length / most);
      let count = 0;
      let pinned = 0;
      // Where each was as it was marked, to tell one the page moves on its own, which the mirror does not follow.
      const places: Record<string, [number, number]> = {};
      /** The marks of those checked by their height only. */
      const byHeightOnly: string[] = [];
      const down = view.scrollY + (view.document.scrollingElement !== view.document.body ? view.document.body.scrollTop : 0);
      for (let at = 0; at < shown.length && count < most; at += step) {
        const node = shown[Math.floor(at)];
        if (!node) continue;
        const mark = `${round}-${count++}`;
        const box = node.getBoundingClientRect();
        places[mark] = [box.top + down, box.height];
        node.setAttribute('data-oracle-at', mark);
        if (sticky.has(node)) {
          byHeightOnly.push(mark);
          pinned++;
        }
      }
      Reflect.set(view, 'oraclePlaces', places);
      Reflect.set(view, 'oracleByHeight', byHeightOnly);
      return { count, pinned };
    }, [SAMPLE, round] as const);
    if (marked === 0) continue;
    // The marks change the page, so the mirror syncs again and takes this round's along. Measured whether it did or not: a mirror
    // with no document to read is told apart from one that only missed the marks.
    await tab
      .waitForFunction(
        (round) =>
          document
            .querySelector('[data-devknobs="viewport"]')
            ?.shadowRoot?.querySelector<HTMLIFrameElement>('.underbar > iframe')
            ?.contentDocument?.querySelector(`[data-oracle-at^="${round}-"]`) != null,
        round,
        { timeout: 10000 },
      )
      .catch(() => null);
    await tab.waitForTimeout(800);
    drift = { ...(await measureDrift(tab)), pinned };
  }
  return drift;
}

/** The marked elements of the page against their copies in the band's mirror, as `layoutDrift` tells. */
async function measureDrift(tab: Page): Promise<Omit<Drift, 'pinned'>> {
  return tab.evaluate(() => {
    const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
    const view = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow;
    if (!view) return { marked: 0, found: 0, moved: 0, blocked: false, rows: [] };
    const mirror = shadow?.querySelector<HTMLIFrameElement>('.underbar > iframe');
    let copyView: Window | null = null;
    let copyDoc: Document | null = null;
    try {
      copyView = mirror?.contentWindow ?? null;
      copyDoc = mirror?.contentDocument ?? null;
    } catch {
      // A mirror of another origin cannot be read.
    }
    if (!copyView || !copyDoc?.body) {
      for (const node of view.document.querySelectorAll('[data-oracle-at]')) node.removeAttribute('data-oracle-at');
      for (const animation of (Reflect.get(view, 'oracleHeld') as Animation[] | undefined) ?? []) animation.play();
      Reflect.set(view, 'oracleHeld', []);
      return { marked: 0, found: 0, moved: 0, blocked: true, rows: [] };
    }
    const byHeight = new Set((Reflect.get(view, 'oracleByHeight') as string[] | undefined) ?? []);
    const copied = new Map<string, Element>();
    for (const node of copyDoc.querySelectorAll('[data-oracle-at]')) copied.set(node.getAttribute('data-oracle-at') ?? '', node);
    const body = view.document.body;
    const scrolled = view.scrollY + (body && view.document.scrollingElement !== body ? body.scrollTop : 0);
    // The mirror is scrolled to the viewport's bottom edge, in its body where the page scrolls in its body: a copy's top in the document adds the mirror's scroll.
    const copyScrolled = copyView.scrollY + (copyDoc.scrollingElement !== copyDoc.body ? copyDoc.body.scrollTop : 0);
    const name = (node: Element) => node.localName + (node.id ? `#${node.id}` : '') + (node.classList.length > 0 ? `.${[...node.classList].slice(0, 2).join('.')}` : '');
    const rows = [];
    const places = (Reflect.get(view, 'oraclePlaces') as Record<string, [number, number]> | undefined) ?? {};
    let moved = 0;
    const marked = view.document.querySelectorAll('[data-oracle-at]');
    for (const node of marked) {
      const mark = node.getAttribute('data-oracle-at') ?? '';
      const copy = copied.get(mark);
      if (!copy) continue;
      const live = node.getBoundingClientRect();
      const drawn = copy.getBoundingClientRect();
      const top = live.top + scrolled;
      const copyTop = drawn.top + copyScrolled;
      const was = places[mark];
      if (was && (Math.abs(was[0] - top) > 0.5 || Math.abs(was[1] - live.height) > 0.5)) {
        moved++;
        continue;
      }
      const liveParent = node.parentElement?.getBoundingClientRect();
      const drawnParent = copy.parentElement?.getBoundingClientRect();
      rows.push({
        // How far its parent's top lies apart, to tell where a drift starts from where it is carried down.
        parentOff: liveParent && drawnParent ? Math.abs(drawnParent.top + copyScrolled - (liveParent.top + scrolled)) : null,
        name: `${node.parentElement ? `${name(node.parentElement)} > ` : ''}${name(node)}`,
        top,
        height: live.height,
        copyTop,
        copyHeight: drawn.height,
        // One that may have stuck lies elsewhere on the page than in the mirror: its height is what it must keep.
        off: byHeight.has(mark) ? Math.abs(drawn.height - live.height) : Math.max(Math.abs(copyTop - top), Math.abs(drawn.height - live.height)),
      });
    }
    for (const node of marked) node.removeAttribute('data-oracle-at');
    for (const animation of (Reflect.get(view, 'oracleHeld') as Animation[] | undefined) ?? []) animation.play();
    Reflect.set(view, 'oracleHeld', []);
    return { marked: marked.length, found: rows.length + moved, moved, blocked: false, rows: rows.sort((a, b) => b.off - a.off) };
  });
}

if (out) await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results: string[] = [];
let failed = false;

function check(name: string, ok: boolean, detail: string): void {
  results.push(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail}`);
  if (!ok) failed = true;
}

try {
  if (!target) {
    const maker = await browser.newPage();
    clip = await recordClip(maker, 1);
    await maker.close();
  }
  // A site's content security policy may keep the mirror from loading what the page loads, or from being read: set aside only with --bypass-csp.
  const tab = await browser.newPage({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: SHOT, colorScheme: dark ? 'dark' : 'light', bypassCSP });
  // What the page's console shows, the frame's included: errors and warnings.
  const logged: string[] = [];
  tab.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') logged.push(message.text());
  });
  // A page that does not load knobs gets it in its top window only: the frame's copy runs without.
  if (target) await tab.addInitScript(`if (window === window.top) {\n${code}\n}`);
  await tab.goto(base);
  await tab.evaluate(() => window.devknobs?.ready());
  await tab.evaluate(
    ([id, fold]) =>
      window.devknobs?.setState({ device: id, ...(fold ? { posture: fold as 'closed' | 'open' } : {}), mock: true, browser: 'compact', bars: 'expanded', zoom: 1 }),
    [device, posture] as const,
  );
  await tab.waitForFunction(
    () => {
      const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
      const body = shadow?.querySelector<HTMLIFrameElement>('.underbar:not([hidden]) > iframe')?.contentDocument?.body;
      return body != null && body.childElementCount > 0;
    },
    undefined,
    { timeout: 15000 },
  );
  // Its own page's video with no size in its attributes takes the clip's once the page knows it, and its pictures picked by width are in.
  if (!target) {
    await tab.waitForFunction(
      () => {
        const view = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow;
        const picked = [...(view?.document.querySelectorAll<HTMLImageElement>('.pick') ?? [])];
        return (view?.document.querySelector<HTMLVideoElement>('#bare')?.readyState ?? 0) >= 1 && picked.length > 0 && picked.every((image) => image.complete && image.naturalWidth > 0);
      },
      undefined,
      { timeout: 15000 },
    );
    // Its own page's web font comes after the mirror's first sync, and the page does not change again till it is marked: the mirror must load it on its own.
    const boxed = await tab
      .waitForFunction(
        () => {
          const fonts = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('.underbar > iframe')?.contentDocument?.fonts;
          return [...(fonts ?? [])].some((face) => face.family.includes('oracle box') && face.status === 'loaded');
        },
        undefined,
        { timeout: 10000 },
      )
      .then(() => true, () => false);
    const faces = await tab.evaluate(() => {
      const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
      const face = (doc: Document | null | undefined) => [...(doc?.fonts ?? [])].filter((one) => one.family.includes('oracle box')).map((one) => one.status).join(', ') || 'none';
      return { page: face(shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentDocument), mirror: face(shadow?.querySelector<HTMLIFrameElement>('.underbar > iframe')?.contentDocument) };
    });
    check(
      'a web font that comes late reaches the mirror with no change to the page',
      boxed,
      `${boxed ? 'the mirror has it loaded' : 'the mirror has not loaded it after 10 seconds'}, the mirror's face ${faces.mirror}, the page's face ${faces.page}`,
    );
  }
  await tab.waitForTimeout(800);
  const first = await measure(tab);
  if (!first) throw new Error('no band under the bars');
  // The copy in the band's mirror lays the page out as the page does, all the way down, so it moves with the page.
  const layout = async (where: string) => {
    const drift = await layoutDrift(tab);
    const worst = drift.rows.filter((row) => row.off > DRIFT).slice(0, 8);
    if (drift.blocked) {
      check(
        `the copy lays the page out as the page does ${where}, ${DRIFT} px at most apart`,
        false,
        "the band's mirror has no document to read, so the copy was not checked: if the site has a strict content security policy, run again with --bypass-csp",
      );
      return drift;
    }
    check(
      `the copy lays the page out as the page does ${where}, ${DRIFT} px at most apart`,
      drift.marked > 0 && drift.found === drift.marked && worst.length === 0,
      `${drift.found} of ${drift.marked} elements found in the copy, ${drift.moved} the page moved on its own and ${drift.pinned} pinned checked by height only, most ${(drift.rows[0]?.off ?? 0).toFixed(1)} px apart` +
        worst
          .map((row) => `\n       ${row.name}: top ${row.top.toFixed(1)} height ${row.height.toFixed(1)}, copy top ${row.copyTop.toFixed(1)} height ${row.copyHeight.toFixed(1)}`)
          .join(''),
    );
    if (firstRows && worst.length > 0) {
      // Where each drift starts, in document order: a height that differs, or a top that does while its parent's does not.
      const starts = drift.rows
        .filter((row) => Math.abs(row.copyHeight - row.height) > 0.3 || (Math.abs(row.copyTop - row.top) > 1 && row.parentOff !== null && row.parentOff <= 1))
        .sort((a, b) => a.top - b.top)
        .slice(0, 6);
      results.push(
        `     where it starts ${where}:` +
          (starts.length === 0
            ? ' no row'
            : starts.map((row) => `\n       ${row.name}: top ${row.top.toFixed(1)} height ${row.height.toFixed(1)}, copy top ${row.copyTop.toFixed(1)} height ${row.copyHeight.toFixed(1)}, parent ${row.parentOff?.toFixed(1) ?? 'none'} apart`).join('')),
      );
    }
    return drift;
  };
  const top = await layout('at the top');
  if (!target) {
    // Each case of its own page that the mirror may read otherwise, by how much it changes its block's height in the copy.
    const row = (id: string) => top.rows.find((one) => new RegExp(`> [a-z]+#${id}(\\.|$)`).test(one.name));
    const cases = ['pin', 'calc', 'vmax', 'vb', 'dvb', 'mh', 'tall', 'slim', 'noscript', 'dense', 'mh-layer', 'imported', 'touch', 'nohover', 'touch-sheet', 'nohover-sheet', 'pending', 'pending-bare', 'pending-plain', 'video-bare', 'picked'].map((id) => {
      // The block that shows only in the copy is told by the gap it opens between its neighbors.
      const [one, next] = id === 'noscript' ? [row('slim'), row('dense')] : [row(id), row(id)];
      if (!one || !next) return { id, off: null };
      const off = id === 'noscript'
        ? next.copyTop - one.copyTop - one.copyHeight - (next.top - one.top - one.height)
        : one.copyHeight - one.height;
      return { id, off };
    });
    const wrong = cases.filter((one) => one.off === null || Math.abs(one.off) > DRIFT);
    check(
      'each case the mirror may read otherwise than the frame takes the same height in the copy',
      wrong.length === 0,
      wrong.length === 0
        ? `${cases.length} cases as the page has them`
        : wrong.map((one) => `${one.id} ${one.off === null ? 'not found' : `${one.off > 0 ? '+' : ''}${one.off.toFixed(1)} px`}`).join(', '),
    );
    // Its own page's string and url that hold a viewport length reach the mirror as they are.
    const kept = await tab.evaluate(() => {
      const mirror = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('.underbar > iframe');
      const copyView = mirror?.contentWindow;
      const quote = mirror?.contentDocument?.querySelector('.quote');
      const url = mirror?.contentDocument?.querySelector('.url');
      const content = quote && copyView ? copyView.getComputedStyle(quote, '::before').content : 'no copy';
      const image = url && copyView ? copyView.getComputedStyle(url).backgroundImage : 'no copy';
      return { string: content === '"100vh"', url: image.includes('9vh/'), quote: content, rect: image.slice(0, 160) };
    });
    check(
      'a string and a url that hold a viewport length reach the mirror as they are',
      kept.string && kept.url,
      `content "100vh" ${kept.string ? 'kept' : `changed: ${kept.quote}`}, the url's 9vh/ ${kept.url ? 'kept' : `changed: ${kept.rect}`}`,
    );
  }
  // And after a scroll: the mirror is scrolled with the page, so each element must still lie where the page has it.
  const downs = await tab.evaluate((fixture) => {
    const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
    const view = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow;
    if (!view) return [];
    const { body, documentElement: root } = view.document;
    if (fixture) {
      const pin = view.document.getElementById('pin')?.getBoundingClientRect();
      return pin ? [Math.round(pin.top + view.scrollY + (pin.height - view.innerHeight) / 2)] : [];
    }
    const inBody = root.scrollHeight <= view.innerHeight && body && body.scrollHeight > body.clientHeight;
    const most = inBody ? body.scrollHeight - body.clientHeight : root.scrollHeight - view.innerHeight;
    return [Math.round(most / 3), Math.round((most * 2) / 3)];
  }, !target);
  for (const down of [...(target && scrollAt !== null ? [Number(scrollAt)] : []), ...downs]) {
    await scrollFrame(tab, down);
    const at = await measure(tab);
    await layout(`at scroll ${at?.scrollY ?? down}`);
  }
  await scrollFrame(tab, 0);
  // Its own page has animations the copy must not run again, nor run on from their start.
  if (!target) {
    const wrong = await firstFrame(tab, first.innerHeight + first.band.height / first.scale / 2);
    check(
      'the mirror shows what the page shows at once: animations run, held part way, and named as the sprite names its own',
      wrong.length === 0,
      wrong.length === 0 ? 'each case as the page shows it' : wrong.map((one) => `\n       ${one.name}: ${one.drawn} for ${one.want}`).join(''),
    );
  }
  const bandDoc = first.band.height / first.scale;
  const spots = scrollAt !== null
    ? [{ name: 'page', scroll: Number(scrollAt) }]
    : (await places(tab, 2 * bandDoc)).map(({ name, top, height }) => ({
        name,
        scroll: Math.max(0, Math.round(top + height / 2 - first.innerHeight - bandDoc / 2)),
      }));
  for (const spot of spots) {
    await scrollFrame(tab, spot.scroll);
    const at = await measure(tab);
    if (!at) throw new Error(`no band at ${spot.name}`);
    const { band } = at;
    // The band, bare, and the strip of it over the capsules' top, with the bars on.
    await bars(tab, false);
    const under = await tab.screenshot({ clip: band });
    await bars(tab, true);
    // The bottom of the screen as it shows, bars and all, to look at.
    const screen = out ? await tab.screenshot({ clip: { ...band, y: band.y - 160, height: band.height + 160 } }) : null;
    const strip = at.capsule === null ? 0 : Math.floor(at.capsule - band.y - 4);
    const stripUnder = strip > 0 ? await tab.screenshot({ clip: { ...band, height: strip } }) : null;
    // The same rows of the document, one band on, in the live frame just above the band.
    await scrollFrame(tab, at.scrollY + bandDoc);
    const moved = await measure(tab);
    const above: Box = { ...band, y: band.y - band.height };
    await bars(tab, false);
    const live = await tab.screenshot({ clip: above });
    await bars(tab, true);
    const stripLive = strip > 0 ? await tab.screenshot({ clip: { ...above, height: strip } }) : null;
    const reached = moved !== null && Math.abs(moved.scrollY - (at.scrollY + bandDoc)) < 0.5;
    if (out) {
      await writeFile(join(out, `${spot.name}-band.png`), under);
      await writeFile(join(out, `${spot.name}-live.png`), live);
      if (screen) await writeFile(join(out, `${spot.name}-screen.png`), screen);
    }
    if (!reached) {
      check(`${spot.name}: the page scrolls one band on`, false, `at ${moved?.scrollY} for ${at.scrollY + bandDoc}`);
      continue;
    }
    // The screen's round corners and its bottom edge cut the band and not the frame's rows above it.
    const inset = Math.ceil(CORNER * SHOT);
    const whole = await difference(tab, under, live, inset, Math.ceil(EDGE * SHOT));
    check(
      `${spot.name}: the band shows what the page paints there (scroll ${at.scrollY}, bars hidden)`,
      EXACT.has(spot.name) ? exact(whole) : close(whole),
      `mean channel gap ${whole.mean.toFixed(2)}, px off ${(whole.off * 100).toFixed(2)}%, closest at ${whole.shift} px down (${whole.shifted.toFixed(2)})`,
    );
    if (stripUnder && stripLive) {
      const sharp = await difference(tab, stripUnder, stripLive, inset);
      check(
        `${spot.name}: the strip over the capsules (${strip} px) is sharp page`,
        EXACT.has(spot.name) ? exact(sharp) : close(sharp),
        `mean channel gap ${sharp.mean.toFixed(2)}, px off ${(sharp.off * 100).toFixed(2)}%, closest at ${sharp.shift} px down (${sharp.shifted.toFixed(2)})`,
      );
    }
  }
  // The looping video under the band for some turns: a turn changes nothing in the page's document, so the mirror does not sync at each.
  const looping = spots.find((spot) => spot.name === 'loop');
  if (looping) {
    await scrollFrame(tab, looping.scroll);
    const watched = await tab.evaluate(() => {
      const doc = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('.underbar > iframe')?.contentDocument;
      Reflect.set(window, 'oracleSyncs', 0);
      if (!doc) return false;
      // Each sync replaces the mirror's body or changes what is in it: a batch with a change of children is one sync.
      new MutationObserver((records) => {
        if (records.some((record) => record.type === 'childList')) Reflect.set(window, 'oracleSyncs', (Reflect.get(window, 'oracleSyncs') as number) + 1);
      }).observe(doc, { childList: true, subtree: true });
      return true;
    });
    const count = () =>
      tab.evaluate(() => {
        const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
        const view = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow as (Window & { turns?: number }) | null | undefined;
        return { syncs: (Reflect.get(window, 'oracleSyncs') as number | undefined) ?? 0, turns: view?.turns ?? 0 };
      });
    const start = await count();
    await tab.waitForTimeout(4500);
    const end = await count();
    const syncs = end.syncs - start.syncs;
    const turns = end.turns - start.turns;
    check(
      'loop: a looping video under the band makes the mirror sync no more than once',
      watched && turns >= 3 && syncs <= 1,
      watched ? `${syncs} syncs over ${turns} turns` : 'the mirror has no document to watch',
    );
  }
  // Its own page's code must not run in the mirror: an inline handler, a sound in a shadow root, and a refresh the page asks for.
  if (!target) {
    // And the mirror's own policy: a script put straight into its document does not run either.
    const ran = await tab.evaluate(async () => {
      const doc = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('.underbar > iframe')?.contentDocument;
      const script = doc?.createElement('script');
      if (doc?.body && script) {
        script.textContent = 'top.oracleMirrorRan = (top.oracleMirrorRan || 0) + 1';
        doc.body.append(script);
        await new Promise((done) => setTimeout(done, 200));
      }
      return Number(Reflect.get(window, 'oracleMirrorRan') ?? 0);
    });
    check('no code runs in the mirror: an inline handler, a document in an object, a script put in it', ran === 0, `code ran ${ran} times there`);
    // A link or a form that went through would put a page there that has no such policy, whose script counts itself.
    const left = await tab.evaluate(async () => {
      const mirror = () => document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('.underbar > iframe');
      const before = Number(Reflect.get(window, 'oracleMirrorRan') ?? 0);
      const doc = mirror()?.contentDocument;
      if (!doc?.body) return null;
      const link = doc.createElement('a');
      link.href = '/?oracle-link';
      const form = doc.createElement('form');
      form.action = '/?oracle-form';
      doc.body.append(link, form);
      link.click();
      form.submit();
      await new Promise((done) => setTimeout(done, 1500));
      return { ran: Number(Reflect.get(window, 'oracleMirrorRan') ?? 0) - before, stayed: mirror()?.contentDocument === doc, inert: mirror()?.inert === true };
    });
    check(
      'a link or a form does not take the mirror to another page, and nothing in it takes focus',
      left !== null && left.ran === 0 && left.stayed && left.inert,
      left ? `code ran ${left.ran} times, the mirror ${left.stayed ? 'on its document' : 'went away'}, ${left.inert ? 'inert' : 'not inert'}` : 'no mirror',
    );
    const sound = await tab.evaluate(() => {
      const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
      const live = shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentDocument?.querySelector('#sound')?.shadowRoot?.querySelector('audio');
      const copy = shadow?.querySelector<HTMLIFrameElement>('.underbar > iframe')?.contentDocument?.querySelector('#sound')?.shadowRoot?.querySelector('audio');
      return { live: !!live, copy: copy ? { paused: copy.paused, muted: copy.muted, autoplay: copy.autoplay } : null };
    });
    check(
      'a sound that plays on its own in a shadow root stays paused and muted in the mirror',
      sound.live && sound.copy !== null && sound.copy.paused && sound.copy.muted && !sound.copy.autoplay,
      sound.copy ? `the copy ${sound.copy.paused ? 'paused' : 'playing'}, ${sound.copy.muted ? 'muted' : 'with sound'}, autoplay ${sound.copy.autoplay ? 'on' : 'off'}` : `no copy (live one ${sound.live ? 'there' : 'missing'})`,
    );
    // A refresh to another address of its own, in the page long enough for the mirror to sync. A mirror that took it along would load
    // the page, whose script counts itself there. The page itself is kept on its document: a refresh at once to a fragment, put in and
    // taken out before the mirror syncs again, takes the place of the first in the page alone.
    const refresh = await tab.evaluate(async () => {
      const frame = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]');
      const view = frame?.contentWindow;
      const before = Number(Reflect.get(window, 'oracleMirrorRan') ?? 0);
      if (!view) return { ran: 0, stayed: false };
      // A window that loads another document loses what was set on it.
      Reflect.set(view, 'oracleStay', true);
      const refreshTo = (content: string) => {
        const meta = view.document.createElement('meta');
        meta.httpEquiv = 'refresh';
        meta.content = content;
        view.document.body.append(meta);
        return meta;
      };
      const away = refreshTo('2;url=/?oracle-refresh');
      await new Promise((done) => setTimeout(done, 900));
      away.remove();
      refreshTo('0;url=#oracle-stay').remove();
      await new Promise((done) => setTimeout(done, 3500));
      return { ran: Number(Reflect.get(window, 'oracleMirrorRan') ?? 0) - before, stayed: Reflect.get(frame.contentWindow ?? {}, 'oracleStay') === true };
    });
    check(
      'a refresh in the page does not load another document in the mirror',
      refresh.ran === 0 && refresh.stayed,
      `the page's script ran ${refresh.ran} times in the mirror, the page ${refresh.stayed ? 'on its document' : 'loaded again'}`,
    );
  }
  // The frame loaded again, a new document, which asks for no address the last one was refused.
  const corsBefore = logged.filter((text) => text.includes('blocked by CORS policy')).length;
  await tab.evaluate(() => {
    const shadow = document.querySelector('[data-devknobs="viewport"]')?.shadowRoot;
    shadow?.querySelector<HTMLIFrameElement>('iframe[data-devknobs-frame]')?.contentWindow?.location.reload();
  });
  await tab.waitForTimeout(1500);
  for (const spot of spots) await scrollFrame(tab, spot.scroll);
  const cors = logged.filter((text) => text.includes('blocked by CORS policy'));
  const refused = new Map<string, number>();
  for (const text of cors) {
    const address = /at '([^']*)'/.exec(text)?.[1] ?? text;
    refused.set(address, (refused.get(address) ?? 0) + 1);
  }
  const most = Math.max(0, ...refused.values());
  check(
    'each address refused CORS shows in the console once at most, the frame loaded again too',
    most <= 1,
    `${logged.length} errors and warnings in all, ${cors.length} about CORS (${corsBefore} before the reload) for ${refused.size} addresses, ${most} at most for one`,
  );
  await tab.close();
} finally {
  await browser.close();
  own.server.close();
  other.server.close();
  // The requests it never answers are still open: closed too, so the run ends.
  never.server.closeAllConnections();
  never.server.close();
}

console.log(results.join('\n'));
if (failed) process.exit(1);
