import { isMarked } from "../mark";
import { el, type Look, place } from "./browserkit";
import type { Bars } from "./browserui";
import type { Rect } from "./mock";

/**
 * The page under Safari's bottom bars. The frame ends where Safari's viewport
 * does, so `innerHeight`, `dvh` and a fixed `bottom: 0` read as on the phone,
 * while the phone paints the page on below it, under the glass, to the bottom
 * of the screen. The band renders an inert, scriptless mirror iframe of the
 * document at the live frame's exact viewport size, zoom, color-scheme and
 * vision filter, scrolled to the viewport's bottom edge. On subsequent syncs,
 * `<html>`, `<head>` (including cross-origin `<link rel="stylesheet">` tags),
 * and unchanged `adoptedStyleSheets` stay mounted in place while only `<body>`
 * updates, eliminating stylesheet FOUC and entrance-animation flashes. Wheel
 * events on the root scroller advance both frames in the same turn so the live
 * page and mirror commit together with zero compositor drift.
 */

export const UNDERBAR_CSS = `
.underbar {
  position: absolute;
  overflow: hidden;
  pointer-events: none;
}
.underbar[hidden] { display: none; }
.underbar > iframe {
  position: absolute;
  left: 0;
  top: 0;
  border: 0;
  display: block;
  pointer-events: none;
  background: transparent;
  will-change: transform;
}
`;

/** Upward overlap under the live frame in screen CSS px to prevent subpixel seam conflation. */
export const OVERLAP = 1;

/** Minimum interval between throttled DOM-mutation mirror syncs, in ms. */
const GAP = 250;

/** Multiplier on sync cost so syncs consume at most one tenth of main-thread time. */
const SHARE = 10;

/** Wait after the last scroll event before running a throttled DOM-mutation sync, in ms. */
const SCROLL_SETTLE = 140;

/** Maximum wait before syncing a mutating virtualized feed during continuous scrolling, in ms. */
const SCROLL_MAX_WAIT = 700;

/** Wait past the end of an animation before the sync that takes its end, in ms. */
const SETTLE_PAST = 16;

/** The longest an animation's end is waited for, in ms: a timer set past 31 bits fires at once. */
const SETTLE_MOST = 0x7fffffff - SETTLE_PAST;

/**
 * Hides scrollbars, disables smooth scrolling on programmatic scroll syncs,
 * and completes CSS animations/transitions instantaneously in the inert mirror
 * so replacing `<body>` never replays entrance fade-ins while preserving
 * `animation-fill-mode: forwards` end states.
 */
const MIRROR_CSS =
  "html,body{scrollbar-width:none!important;scroll-behavior:auto!important}::-webkit-scrollbar{display:none!important}" +
  "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:0s!important;transition-delay:0s!important}";

/** Persistent mirror state so `<head>`, cross-origin `<link>`s and unchanged sheets are never torn down. */
export interface MirrorState {
  baseHref: string;
  linkKey: string;
  cssKey: string | null;
  /** Each live video's copy, kept across syncs so it loads its source once and keeps its size. */
  videos: WeakMap<HTMLVideoElement, HTMLVideoElement>;
  /** The last frame drawn of a video the mirror cannot load itself, and the time it was drawn at. */
  stills: WeakMap<HTMLVideoElement, { time: number; url: string }>;
  /** Milliseconds from the last sync until the first running animation it held ends, or Infinity. */
  settle: number;
  /** The rules that hold animated pseudo-elements, and their sheet in the mirror's document. */
  heldRules: string;
  heldSheet: CSSStyleSheet | null;
}

function emptyMirrorState(): MirrorState {
  return {
    baseHref: "",
    linkKey: "",
    cssKey: null,
    videos: new WeakMap(),
    stills: new WeakMap(),
    settle: Number.POSITIVE_INFINITY,
    heldRules: "",
    heldSheet: null,
  };
}

/**
 * The mirror's content security policy: no script of any kind runs there, and no form leaves it
 * for a page whose scripts would. The mirror is not a sandboxed frame, as one without scripts
 * reads as the live page does not: `(scripting: none)` matches, a `<canvas>` shows its fallback
 * content in place of its bitmap and a `<video>` its native controls.
 */
export const MIRROR_CSP = "script-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'";

const guarded = new WeakSet<Document>();

const refuse = (event: Event) => event.preventDefault();

/**
 * Put the mirror's policy at the top of `head`, once a document, before any content reaches it,
 * and refuse what would take the mirror to another page: a click on a link and a form sent.
 */
function guardScripts(doc: Document, head: HTMLHeadElement): void {
  if (guarded.has(doc)) return;
  for (const type of ["click", "auxclick", "submit"]) doc.addEventListener(type, refuse, { capture: true });
  const meta = doc.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = MIRROR_CSP;
  head.prepend(meta);
  guarded.add(doc);
}

/** The CSS property a keyframe key animates, or null for a keyframe's own keys. */
export function animatedProperty(key: string): string | null {
  if (key === "offset" || key === "computedOffset" || key === "easing" || key === "composite") return null;
  if (key.startsWith("--")) return key;
  if (key === "cssFloat") return "float";
  if (key === "cssOffset") return "offset";
  if (/^(webkit|moz|ms)[A-Z]/.test(key)) return animatedProperty(key[0]?.toUpperCase() + key.slice(1));
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** How the mirror shows a live video. */
export interface VideoFrame {
  /** The live video shows a frame of its own, not its poster. */
  shown: boolean;
  /** The mirror cannot load the source itself: a stream or a blob, which may be a MediaSource. */
  unloadable: boolean;
  /** A data url of the live frame, for a video the mirror cannot load. */
  still: string | null;
}

/**
 * The attributes a video's copy carries: all of the live video's, so selectors and layout
 * match, except that it never plays on its own, loads its source when the live one shows a
 * frame, and shows a still of that frame in place of a source it cannot load.
 */
export function videoCopyAttributes(attrs: Iterable<readonly [string, string]>, frame: VideoFrame): [string, string][] {
  const loads = frame.shown && !frame.unloadable;
  const out: [string, string][] = [];
  for (const [name, value] of attrs) {
    if (name === "autoplay" || (name === "src" && frame.unloadable)) continue;
    if ((name === "poster" && frame.still) || (name === "preload" && loads)) continue;
    out.push([name, value]);
  }
  if (frame.still) out.push(["poster", frame.still]);
  if (loads) out.push(["preload", "auto"]);
  return out;
}

function applyAttributes(to: Element, attrs: readonly (readonly [string, string])[]): void {
  const names = new Set<string>();
  for (const [name, value] of attrs) {
    names.add(name);
    if (to.getAttribute(name) !== value) to.setAttribute(name, value);
  }
  for (const attr of Array.from(to.attributes)) {
    if (!names.has(attr.name)) to.removeAttribute(attr.name);
  }
}

/** The band under the viewport, in the screen's css px, or null where the page reaches the screen's bottom. */
export function bandRect(page: Rect | null, height: number): Rect | null {
  if (!page) return null;
  const top = page.y + page.height;
  const tall = height - top;
  return tall >= 0.5 ? { x: page.x, y: top, width: page.width, height: tall } : null;
}

/**
 * Does Safari show the page under its bars here? Only where its bars leave a
 * band under the viewport, upright or with a status column, for a page the
 * frame can read, with no fixed footer to carry its color down instead.
 */
export function showsBand(bars: Bars | null, look: Look | null): boolean {
  if (!bars || bars.platform !== "safari" || (!bars.status && !bars.column)) return false;
  return !!look && !look.footer;
}

/**
 * How far up the document the band starts, in document css px: the viewport's
 * bottom edge minus any upward overlap under the live frame.
 */
export function bandScrollTarget(scrollY: number, innerHeight: number, overlap = 0): number {
  return scrollY + innerHeight - overlap;
}

/**
 * Residual translate offset when the mirror's scroll position cannot reach
 * `target` (subpixel rounding, near the end of the document, or short pages).
 */
export function bandResidual(actual: number, target: number): number {
  return actual - target;
}

/** Whether the document locks `html` and scrolls inside `body` instead of the viewport. */
export function isBodyScroller(doc: Document, view: Window): boolean {
  const { body, documentElement } = doc;
  if (!body || !documentElement) return false;
  if (view.scrollY === 0 && view.scrollX === 0 && (body.scrollTop > 0 || body.scrollLeft > 0)) return true;
  if (documentElement.scrollHeight > view.innerHeight + 1) return false;
  if (body.scrollHeight <= view.innerHeight + 1) return false;
  const bodyOverflow = view.getComputedStyle(body).overflowY;
  return bodyOverflow === "auto" || bodyOverflow === "scroll" || bodyOverflow === "overlay";
}

function isElement(node: unknown): node is Element {
  return typeof node === "object" && node !== null && "nodeType" in node && node.nodeType === 1 && "localName" in node;
}

function isHtmlNamespace(node: Element): boolean {
  return node.namespaceURI !== "http://www.w3.org/2000/svg" && node.namespaceURI !== "http://www.w3.org/1998/Math/MathML";
}

function isHtmlTag<K extends keyof HTMLElementTagNameMap>(node: Element, tag: K): node is HTMLElementTagNameMap[K] {
  return node.localName === tag && isHtmlNamespace(node);
}

function isStyledElement(node: Element): node is Element & ElementCSSInlineStyle {
  return (
    "style" in node &&
    typeof node.style === "object" &&
    node.style !== null &&
    "setProperty" in node.style
  );
}

function isStyleSheet(value: unknown): value is CSSStyleSheet {
  return typeof value === "object" && value !== null && "replaceSync" in value && typeof value.replaceSync === "function";
}

function scrollOf(doc: Document, view: Window): { x: number; y: number; body: boolean } {
  if (isBodyScroller(doc, view) && doc.body) {
    return { x: doc.body.scrollLeft, y: doc.body.scrollTop, body: true };
  }
  return { x: view.scrollX, y: view.scrollY, body: false };
}

interface ReadSheet {
  css: string;
  baseURL: string | null;
  media: string;
}

function isImportRule(rule: CSSRule): rule is CSSImportRule {
  return "styleSheet" in rule && "href" in rule && "media" in rule;
}

/** A sheet the page may not read, from another origin, which the mirror loads by its address. */
interface ExternalSheet {
  href: string;
  media: string;
  crossOrigin: string | null;
  referrerPolicy: string;
  /** The `@import` that brings it in, where that names a layer, which a link cannot. */
  rule: string;
}

/** What one sync finds as it reads the page's sheets. */
interface SheetReader {
  /** The live page's window, which tells what media apply. */
  view: Window;
  external: ExternalSheet[];
  /** How many layers with no name it has named. */
  unnamed: number;
  /** The layers so far, in the order the page names them. */
  order: string[];
}

/** Where a sheet stands: whether the conditions around it hold now, and the layer it is in, `""` for none. */
interface SheetPlace {
  applies: boolean;
  layer: string;
}

const inLayer = (outer: string, name: string) => (outer ? `${outer}.${name}` : name);

/** Do a sheet's media, and the support an import asks for, hold in the live page now? */
function holds(view: Window, media: string, supports = ""): boolean {
  if (media && media !== "all" && !view.matchMedia(media).matches) return false;
  return !supports || typeof CSS === "undefined" || CSS.supports(`(${supports})`);
}

/** The css of a sheet `rule` imports, inside the media, supports and `layer` the import names. */
function wrapImport(css: string, rule: CSSImportRule, layer: string | null): string {
  let wrapped = css;
  const media = rule.media?.mediaText ?? "";
  if (media && media !== "all") wrapped = `@media ${media} {\n${wrapped}\n}`;
  if (rule.supportsText) wrapped = `@supports (${rule.supportsText}) {\n${wrapped}\n}`;
  if (layer !== null) wrapped = `@layer ${layer} {\n${wrapped}\n}`;
  return wrapped;
}

/**
 * The sheet at `href`, imported from another origin into `layer`, which a constructed sheet
 * cannot take in. The document's own sheets come before its constructed ones, so an import
 * into a layer names the layers before it first, to keep their order.
 */
function externalImport(href: string, layer: string, order: readonly string[]): ExternalSheet {
  const before = order.length > 0 ? `@layer ${order.join(", ")};\n` : "";
  const rule = layer ? `${before}@import url(${JSON.stringify(href)}) layer(${layer});` : "";
  return { href, media: "", crossOrigin: null, referrerPolicy: "", rule };
}

/** An address in a rule's text, or a string or an escaped character, which may look like the start of one. */
const URL_OR_WORDS = /url\("((?:[^"\\]|\\.)+)"\)|"(?:[^"\\]|\\.)*"|\\./g;

/**
 * Does a rule hold rules of its own that may be fonts, as `@media`, `@supports` and `@layer` do?
 * A style rule and `@keyframes`, which has no `insertRule`, hold none.
 */
function holdsRules(rule: CSSRule): rule is CSSGroupingRule {
  return "insertRule" in rule && !("selectorText" in rule);
}

/** A `@font-face` rule's text, its addresses made whole from `base`. */
function wholeFace(css: string, base: string): string {
  return css.replace(URL_OR_WORDS, (text, escaped?: string) => {
    if (!escaped || /^\s*data:/i.test(escaped)) return text;
    try {
      const address = escaped.replace(/\\(?:([0-9a-f]{1,6})\s?|(.))/gi, (_, hex?: string, char?: string) =>
        hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : (char ?? ""),
      );
      return `url(${JSON.stringify(new URL(address, base).href)})`;
    } catch {
      return text;
    }
  });
}

/**
 * A rule's text, the addresses in its `@font-face` rules made whole from `base`, the sheet's own
 * address. A constructed sheet's `baseURL` reaches every other address but a font's, which the
 * browser reads from the document's.
 */
export function wholeFonts(rule: CSSRule, base: string | null): string {
  const css = rule.cssText;
  return base ? wholeText(rule, css, base) : css;
}

const FACE = "@font-face";

/** The text of each `@font-face` inside `rule`, in order. A style rule holds none, and a big sheet's are slow to write out, so theirs are not read. */
function facesIn(rule: CSSGroupingRule): string[] {
  const faces: string[] = [];
  for (const inner of Array.from(rule.cssRules)) {
    if (holdsRules(inner)) {
      faces.push(...facesIn(inner));
    } else if (!("cssRules" in inner)) {
      const text = inner.cssText;
      if (text.startsWith(FACE)) faces.push(text);
    }
  }
  return faces;
}

/** `wholeFonts`, with `css` the rule's text, already read. */
function wholeText(rule: CSSRule, css: string, base: string): string {
  if (!css.includes(FACE)) return css;
  if (!holdsRules(rule)) return css.startsWith(FACE) ? wholeFace(css, base) : css;
  const faces = facesIn(rule);
  if (faces.length === 0) return css;
  const places: number[] = [];
  for (let at = css.indexOf(FACE); at >= 0; at = css.indexOf(FACE, at + FACE.length)) {
    const next = faces[places.length];
    if ((next && css.startsWith(next, at)) || faces.some((face) => css.startsWith(face, at))) places.push(at);
  }
  if (places.length === faces.length) {
    // The fonts' rules stand nowhere else, so they are these, in order.
    let out = "";
    let from = 0;
    faces.forEach((face, i) => {
      out += css.slice(from, places[i]) + wholeFace(face, base);
      from = (places[i] ?? from) + face.length;
    });
    return out + css.slice(from);
  }
  // A condition or a custom property holds a font's whole rule, word for word. From the last rule to
  // the first, each is found at its own place, and never in one of those before it.
  const first = css.indexOf(FACE);
  let rest = "";
  let kept = css.length;
  let end = css.lastIndexOf("}");
  for (const inner of Array.from(rule.cssRules).reverse()) {
    if (end <= first) break;
    const text = inner.cssText;
    const start = end < text.length ? -1 : css.lastIndexOf(text, end - text.length);
    if (start < 0) continue;
    const whole = wholeText(inner, text, base);
    if (whole !== text) {
      rest = whole + css.slice(start + text.length, kept) + rest;
      kept = start;
    }
    end = start;
  }
  return css.slice(0, kept) + rest;
}

/**
 * A sheet's rules as text, each sheet it imports first and on its own, with its own base url:
 * a constructed sheet drops `@import`. One from another origin goes to `reader.external`, where
 * the conditions around it hold: each sync reads them again.
 */
function readSheet(
  sheet: CSSStyleSheet,
  reader: SheetReader,
  place: SheetPlace = { applies: true, layer: "" },
): ReadSheet[] | null {
  let rules: CSSRule[];
  try {
    rules = Array.from(sheet.cssRules);
  } catch {
    return null;
  }
  const media = sheet.media?.mediaText ?? "";
  const applies = place.applies && holds(reader.view, media);
  const named = (name: string) => {
    const layer = inLayer(place.layer, name);
    if (!reader.order.includes(layer)) reader.order.push(layer);
  };
  const out: ReadSheet[] = [];
  let own: string[] = [];
  for (const rule of rules) {
    if (!isImportRule(rule) || !rule.styleSheet) {
      if ("nameList" in rule && Array.isArray(rule.nameList)) rule.nameList.forEach(named);
      own.push(wholeFonts(rule, sheet.href));
      continue;
    }
    // Each `@layer {}` with no name is a layer of its own, so the sheets of one import share a name.
    const layer = rule.layerName === "" ? `devknobs-layer-${reader.unnamed++}` : (rule.layerName ?? null);
    const inner: SheetPlace = {
      applies: applies && holds(reader.view, rule.media?.mediaText ?? "", rule.supportsText ?? ""),
      layer: layer === null ? place.layer : inLayer(place.layer, layer),
    };
    const imported = readSheet(rule.styleSheet, reader, inner);
    if (!imported) {
      const { href } = rule.styleSheet;
      if (href && inner.applies) reader.external.push(externalImport(href, inner.layer, reader.order));
    }
    if (layer !== null) named(layer);
    if (!imported) continue;
    // What comes before the import, as a leading `@layer a, b;` that orders the layers, stays before it.
    if (own.length > 0) {
      out.push({ css: own.join("\n"), baseURL: sheet.href, media });
      own = [];
    }
    for (const read of imported) out.push({ css: wrapImport(read.css, rule, layer), baseURL: read.baseURL, media });
  }
  if (own.length > 0 || out.length === 0) out.push({ css: own.join("\n"), baseURL: sheet.href, media });
  return out;
}

function makeSheet(targetWin: Window, css: string, baseURL: string | null, media = ""): CSSStyleSheet | null {
  const ctor: unknown = Reflect.get(targetWin, "CSSStyleSheet");
  if (typeof ctor !== "function") return null;
  const wrapped = media && media !== "all" ? `@media ${media} {\n${css}\n}` : css;
  const build = (args: unknown[], text: string): CSSStyleSheet | null => {
    try {
      const sheet: unknown = Reflect.construct(ctor, args);
      if (!isStyleSheet(sheet)) return null;
      sheet.replaceSync(text);
      return sheet;
    } catch {
      return null;
    }
  };
  const init: CSSStyleSheetInit = {};
  if (baseURL) init.baseURL = baseURL;
  if (media) init.media = media;
  return (baseURL || media ? build([init], css) : null) ?? build([], wrapped);
}

/** Give `to` the attributes of `from`, but its inline event handlers. */
function syncAttributes(from: Element, to: Element): void {
  const liveNames = new Set<string>();
  for (const attr of Array.from(from.attributes)) {
    if (attr.name.startsWith("on")) continue;
    liveNames.add(attr.name);
    if (to.getAttribute(attr.name) !== attr.value) to.setAttribute(attr.name, attr.value);
  }
  for (const attr of Array.from(to.attributes)) {
    if (!liveNames.has(attr.name)) to.removeAttribute(attr.name);
  }
}

/**
 * Drop a copy's inline event handlers (`onload`, `onerror` and the like). The mirror's policy
 * blocks them anyway, but each one that fires logs a policy error to the console at each sync.
 */
function dropHandlers(node: Element): void {
  const { attributes } = node;
  for (let at = attributes.length - 1; at >= 0; at--) {
    const name = attributes[at]?.name;
    if (name?.startsWith("on")) node.removeAttribute(name);
  }
}

function syncHeadLinks(
  liveDoc: Document,
  targetDoc: Document,
  targetHead: HTMLHeadElement,
  external: readonly ExternalSheet[],
  state: MirrorState,
): void {
  const baseHref = liveDoc.baseURI ?? "";
  const linkKey = external
    .map((sheet) => `${sheet.href}|${sheet.media}|${sheet.crossOrigin ?? ""}|${sheet.referrerPolicy}|${sheet.rule}`)
    .join("\n");
  if (baseHref === state.baseHref && linkKey === state.linkKey) return;
  const nodes: Node[] = [];
  if (baseHref) {
    const base = targetDoc.createElement("base");
    base.href = baseHref;
    nodes.push(base);
  }
  for (const sheet of external) {
    if (sheet.rule) {
      const style = targetDoc.createElement("style");
      style.setAttribute("data-devknobs-import", "");
      style.textContent = sheet.rule;
      nodes.push(style);
      continue;
    }
    const copy = targetDoc.createElement("link");
    copy.rel = "stylesheet";
    copy.href = sheet.href;
    if (sheet.media) copy.media = sheet.media;
    if (sheet.crossOrigin !== null) copy.crossOrigin = sheet.crossOrigin;
    if (sheet.referrerPolicy) copy.referrerPolicy = sheet.referrerPolicy;
    nodes.push(copy);
  }
  for (const old of Array.from(targetHead.querySelectorAll("base, link, style[data-devknobs-import]"))) old.remove();
  // After the mirror's policy, which stays first.
  const policy = targetHead.querySelector("meta[http-equiv]");
  if (policy) policy.after(...nodes);
  else targetHead.prepend(...nodes);
  state.baseHref = baseHref;
  state.linkKey = linkKey;
}

function syncAdoptedSheets(
  targetDoc: Document,
  targetWin: Window,
  targetHead: HTMLHeadElement,
  orderedSheets: readonly ReadSheet[],
  state: MirrorState,
): void {
  const cssKey = orderedSheets.map((s) => `${s.baseURL ?? ""}\0${s.media}\0${s.css}`).join("\0\0");
  if (cssKey === state.cssKey) return;
  const adopted: CSSStyleSheet[] = [];
  for (const { css, baseURL, media } of orderedSheets) {
    const built = makeSheet(targetWin, css, baseURL, media);
    if (built) adopted.push(built);
  }
  const hideBar = makeSheet(targetWin, MIRROR_CSS, null);
  if (hideBar) adopted.push(hideBar);
  if (adopted.length > 0 && "adoptedStyleSheets" in targetDoc) {
    targetDoc.adoptedStyleSheets = adopted;
  } else {
    let fallback = targetHead.querySelector<HTMLStyleElement>("style[data-devknobs-mirror]");
    if (!fallback) {
      fallback = targetDoc.createElement("style");
      fallback.setAttribute("data-devknobs-mirror", "");
      targetHead.appendChild(fallback);
    }
    const text = orderedSheets.map((s) => (s.media && s.media !== "all" ? `@media ${s.media} {\n${s.css}\n}` : s.css));
    fallback.textContent = [...text, MIRROR_CSS].join("\n");
  }
  state.cssKey = cssKey;
}

/** What the live page's animations hold now, and when the first running one that ends will. */
interface Held {
  /** Each animated element, by pseudo-element (`""` for the element itself), with the properties its keyframes name. */
  targets: Map<Element, Map<string, Set<string>>>;
  /** Milliseconds until the first running, finite animation ends, or Infinity. */
  settle: number;
}

/** Whether `effect` is a keyframe effect; `instanceof` fails across the frame's realm. */
function isKeyframeEffect(effect: AnimationEffect | null): effect is KeyframeEffect {
  return !!effect && "getKeyframes" in effect && "target" in effect && "pseudoElement" in effect;
}

/**
 * Add to `held` every animation of `root`, the live page or a shadow root, which a document does
 * not list: CSS, transition or script, with what it animates. The mirror ends its own CSS
 * animations at once and runs no script, so each copy is held where the live page holds it now,
 * and synced again once a running one ends.
 */
function holdAnimations(root: DocumentOrShadowRoot, held: Held): void {
  if (typeof root.getAnimations !== "function") return;
  for (const animation of root.getAnimations()) {
    const keyframes = animation.effect;
    if (!isKeyframeEffect(keyframes)) continue;
    const { target } = keyframes;
    if (!target) continue;
    if (animation.playState === "running") {
      const { playbackRate } = animation;
      const { endTime, localTime } = keyframes.getComputedTiming();
      const now = Number(localTime ?? 0);
      const left = playbackRate > 0 ? (Number(endTime) - now) / playbackRate : now / -playbackRate;
      if (left > 0 && left <= SETTLE_MOST) held.settle = Math.min(held.settle, left);
    }
    let byPseudo = held.targets.get(target);
    if (!byPseudo) {
      byPseudo = new Map();
      held.targets.set(target, byPseudo);
    }
    const pseudo = keyframes.pseudoElement ?? "";
    let properties = byPseudo.get(pseudo);
    if (!properties) {
      properties = new Set();
      byPseudo.set(pseudo, properties);
    }
    for (const frame of keyframes.getKeyframes()) {
      for (const key of Object.keys(frame)) {
        const property = animatedProperty(key);
        if (property) properties.add(property);
      }
    }
  }
}

/**
 * End each animation a copy of the page starts as it goes in. `MIRROR_CSS` gives them no time,
 * but a page's own important rule, in a layer or more specific, can win over it, and the copy
 * would fade in again at each sync.
 */
function endAnimations(root: DocumentOrShadowRoot): void {
  if (typeof root.getAnimations !== "function") return;
  for (const animation of root.getAnimations()) {
    try {
      animation.finish();
    } catch {
      // One that never ends has no end to go to: what it moves is held.
      animation.cancel();
    }
  }
}

/** The declarations that hold `properties` at their values in `computed`, each important. */
function heldDeclarations(computed: CSSStyleDeclaration, properties: Iterable<string>): string {
  let text = "";
  for (const property of properties) {
    const value = computed.getPropertyValue(property);
    if (value) text += `${property}:${value}!important;`;
  }
  return text;
}

/** Whether `live` lies well away from the band, so its frame can wait. */
function isFarOff(live: HTMLVideoElement): boolean {
  const height = live.ownerDocument.defaultView?.innerHeight ?? 0;
  const box = live.getBoundingClientRect();
  return box.bottom < 0 || box.top > height * 3;
}

/**
 * A data url of `live`'s frame now, drawn again only when its time moves and it is near the
 * band, or null where the frame taints a canvas.
 */
function stillOf(live: HTMLVideoElement, state: MirrorState): string | null {
  const last = state.stills.get(live);
  if (last && (last.time === live.currentTime || isFarOff(live))) return last.url;
  try {
    const canvas = live.ownerDocument.createElement("canvas");
    canvas.width = live.videoWidth;
    canvas.height = live.videoHeight;
    canvas.getContext("2d")?.drawImage(live, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.92);
    state.stills.set(live, { time: live.currentTime, url });
    return url;
  } catch {
    return last?.url ?? null;
  }
}

/** The `<source>`s a video picks from, as one text. */
function sourcesOf(video: HTMLVideoElement): string {
  return Array.from(video.querySelectorAll("source"), (source) => source.outerHTML).join("");
}

/**
 * Put `live`'s copy in place of `cloned`: a `<video>` with the live one's attributes, so its
 * selectors, layout and object-fit match. The copy of the last sync is kept, so its source
 * loads once and its size holds; it stays paused at the live video's time. A stream or blob
 * the mirror cannot load shows a still of the live frame as its poster.
 */
function copyVideo(live: HTMLVideoElement, cloned: HTMLVideoElement, targetDoc: Document, state: MirrorState): void {
  const unloadable = live.srcObject != null || live.currentSrc.startsWith("blob:");
  const shown = live.readyState >= 2 && (!live.paused || live.currentTime > 0 || live.played.length > 0);
  // One that has not played shows its poster, or its first frame where it has none.
  const framed = live.readyState >= 2 && (shown || !live.hasAttribute("poster"));
  const still = unloadable && framed && live.videoWidth > 0 && live.videoHeight > 0 ? stillOf(live, state) : null;
  const attrs = videoCopyAttributes(
    Array.from(cloned.attributes, (attr) => [attr.name, attr.value] as const),
    { shown: framed, unloadable, still },
  );
  if (unloadable) for (const source of Array.from(cloned.querySelectorAll("source"))) source.remove();
  const kept = state.videos.get(live);
  const target = kept && kept.ownerDocument === targetDoc ? kept : cloned;
  // A copy keeps what it has loaded until told to load again: its `src` is gone, or its sources are others.
  const hasSrc = attrs.some(([name]) => name === "src");
  const stale =
    target !== cloned && !hasSrc && (target.hasAttribute("src") || sourcesOf(target) !== sourcesOf(cloned));
  applyAttributes(target, attrs);
  if (target !== cloned) {
    if (target.innerHTML !== cloned.innerHTML) target.replaceChildren(...Array.from(cloned.childNodes));
    cloned.replaceWith(target);
    // The clone that is let go loads nothing.
    cloned.removeAttribute("src");
    for (const source of Array.from(cloned.querySelectorAll("source"))) source.remove();
  }
  target.muted = true;
  if (stale) target.load();
  target.pause();
  state.videos.set(live, target);
  if (framed && !unloadable && (target === cloned || Math.abs(target.currentTime - live.currentTime) > 0.01)) {
    target.currentTime = live.currentTime;
  }
}

/** What one sync carries through the page's tree and each shadow root in it. */
interface Copying {
  targetDoc: Document;
  targetWin: Window;
  liveWin: Window;
  state: MirrorState;
  reader: SheetReader;
  held: Held;
  /** The nodes of sheets the mirror has as its own, which are not copied. */
  ownerSheets: ReadonlySet<Node>;
  canvases: [HTMLCanvasElement, HTMLCanvasElement][];
  videos: [HTMLVideoElement, HTMLVideoElement][];
  /** The shadow roots of the copy, and `MIRROR_CSS` as a sheet they share: the document's does not reach them. */
  roots: ShadowRoot[];
  still: CSSStyleSheet | null;
  /** How many elements have a pseudo-element held, the next one's mark. */
  marks: number;
}

/**
 * Make each of `clonedAll`, the copies of `liveAll` in the same order, show what the live one
 * shows and do nothing of its own: no handler, no nested document, no sound. Returns the rules
 * that hold the pseudo-elements an animation moves, for a sheet of the same tree.
 */
function copyElements(liveAll: ArrayLike<Element>, clonedAll: ArrayLike<Element>, copying: Copying): string {
  const { held, liveWin } = copying;
  const removeNodes: Element[] = [];
  let heldRules = "";
  for (let i = 0; i < liveAll.length; i++) {
    const liveEl = liveAll[i];
    const clonedEl = clonedAll[i];
    if (!liveEl || !clonedEl) continue;
    const tag = liveEl.localName;

    // A `<meta http-equiv>` in the body acts on insertion: a refresh would navigate the mirror to a page whose scripts run.
    if (
      copying.ownerSheets.has(liveEl) ||
      tag === "script" ||
      tag === "noscript" ||
      tag === "base" ||
      (tag === "meta" && liveEl.hasAttribute("http-equiv")) ||
      isMarked(liveEl)
    ) {
      removeNodes.push(clonedEl);
      continue;
    }

    dropHandlers(clonedEl);

    if (tag === "object" || tag === "embed") {
      // A nested document would load at each sync, and run its scripts but for the mirror's policy.
      clonedEl.removeAttribute("data");
      clonedEl.removeAttribute("src");
      clonedEl.removeAttribute("type");
    } else if (tag === "iframe" || tag === "frame") {
      clonedEl.removeAttribute("src");
      clonedEl.removeAttribute("srcdoc");
      // A link of the page that opens in a frame of this name must not find the copy.
      clonedEl.removeAttribute("name");
    } else if (isHtmlTag(clonedEl, "img")) {
      clonedEl.loading = "eager";
      clonedEl.decoding = "sync";
    } else if (isHtmlTag(clonedEl, "audio")) {
      clonedEl.removeAttribute("autoplay");
      clonedEl.muted = true;
    } else if (isHtmlTag(liveEl, "video") && isHtmlTag(clonedEl, "video")) {
      clonedEl.removeAttribute("autoplay");
      clonedEl.muted = true;
      copying.videos.push([liveEl, clonedEl]);
    } else if (isHtmlTag(liveEl, "canvas") && isHtmlTag(clonedEl, "canvas")) {
      copying.canvases.push([liveEl, clonedEl]);
    } else if (isHtmlTag(liveEl, "input") && isHtmlTag(clonedEl, "input")) {
      if (liveEl.type !== "file") clonedEl.value = liveEl.value;
      clonedEl.checked = liveEl.checked;
    } else if (isHtmlTag(liveEl, "textarea") && isHtmlTag(clonedEl, "textarea")) {
      clonedEl.value = liveEl.value;
    } else if (isHtmlTag(liveEl, "select") && isHtmlTag(clonedEl, "select")) {
      for (const [at, option] of Array.from(clonedEl.options).entries()) {
        option.selected = liveEl.options[at]?.selected === true;
      }
      if (!liveEl.multiple) clonedEl.selectedIndex = liveEl.selectedIndex;
    }

    if (liveEl.shadowRoot) copyShadow(liveEl.shadowRoot, clonedEl, copying);

    const animated = held.targets.size > 0 ? held.targets.get(liveEl) : undefined;
    // Of a drawing, only the whole of it can be fixed or sticky.
    const isBox = isHtmlNamespace(clonedEl) || tag === "svg";
    if (!isStyledElement(clonedEl) || (!isBox && !animated)) continue;
    const computed = liveWin.getComputedStyle(liveEl);
    if (animated) {
      for (const [pseudo, properties] of animated) {
        if (!pseudo) {
          for (const property of properties) {
            const value = computed.getPropertyValue(property);
            if (value) clonedEl.style.setProperty(property, value, "important");
          }
          continue;
        }
        const declarations = heldDeclarations(liveWin.getComputedStyle(liveEl, pseudo), properties);
        if (!declarations) continue;
        const key = clonedEl.getAttribute("data-devknobs-held") ?? String(copying.marks++);
        clonedEl.setAttribute("data-devknobs-held", key);
        heldRules += `[data-devknobs-held="${key}"]${pseudo}{${declarations}}\n`;
      }
    }
    if (!isBox) continue;
    const { position } = computed;
    if (position === "fixed") {
      clonedEl.style.setProperty("display", "none", "important");
    } else if (position === "sticky") {
      clonedEl.style.setProperty("position", "relative", "important");
      clonedEl.style.setProperty("inset", "auto", "important");
      // A sticky element stacks what is in it on its own, as a relative one with no z-index does not.
      clonedEl.style.setProperty("isolation", "isolate", "important");
    }
  }
  for (const node of removeNodes) node.remove();
  return heldRules;
}

/** Copy `liveRoot` into `clonedHost`, and each shadow root in it. */
function copyShadow(liveRoot: ShadowRoot, clonedHost: Element, copying: Copying): void {
  const { reader, targetDoc, targetWin } = copying;
  let clonedRoot: ShadowRoot;
  try {
    clonedRoot = clonedHost.shadowRoot ?? clonedHost.attachShadow({ mode: "open" });
  } catch {
    return;
  }
  // A form sent in a shadow root is not heard in the document.
  clonedRoot.addEventListener("submit", refuse, { capture: true });
  clonedRoot.replaceChildren(...Array.from(liveRoot.childNodes, (child) => targetDoc.importNode(child, true)));
  copying.roots.push(clonedRoot);
  holdAnimations(liveRoot, copying.held);
  const heldRules = copyElements(liveRoot.querySelectorAll("*"), clonedRoot.querySelectorAll("*"), copying);
  const sheets: CSSStyleSheet[] = [];
  for (const sheet of liveRoot.adoptedStyleSheets ?? []) {
    if (sheet.disabled) continue;
    for (const read of readSheet(sheet, reader) ?? []) {
      const built = makeSheet(targetWin, read.css, read.baseURL, read.media);
      if (built) sheets.push(built);
    }
  }
  copying.still ??= makeSheet(targetWin, MIRROR_CSS, null);
  if (copying.still) sheets.push(copying.still);
  const heldSheet = heldRules ? makeSheet(targetWin, heldRules, null) : null;
  if (heldSheet) sheets.push(heldSheet);
  if (sheets.length > 0) clonedRoot.adoptedStyleSheets = sheets;
}

/** Put the rules that hold pseudo-elements in a sheet of their own, which a page's policy on inline styles lets be. */
function syncHeldRules(
  targetDoc: Document,
  targetWin: Window,
  targetHead: HTMLHeadElement,
  rules: string,
  state: MirrorState,
): void {
  const adopts = "adoptedStyleSheets" in targetDoc;
  const inPlace = !state.heldSheet || (adopts && targetDoc.adoptedStyleSheets.includes(state.heldSheet));
  if (rules === state.heldRules && inPlace) return;
  const sheet = rules ? makeSheet(targetWin, rules, null) : null;
  if (adopts && (sheet || !rules)) {
    const others = Array.from(targetDoc.adoptedStyleSheets).filter((other) => other !== state.heldSheet);
    targetDoc.adoptedStyleSheets = sheet ? [...others, sheet] : others;
  } else {
    let style = targetHead.querySelector<HTMLStyleElement>("style[data-devknobs-held]");
    if (!style) {
      style = targetDoc.createElement("style");
      style.setAttribute("data-devknobs-held", "");
      targetHead.appendChild(style);
    }
    style.textContent = rules;
  }
  state.heldRules = rules;
  state.heldSheet = sheet;
}

/**
 * Sync the inert mirror document to match `frame`'s live DOM, CSSOM rules,
 * adopted sheets, cross-origin `<link rel="stylesheet">` tags, canvases,
 * videos, form state and open shadow roots. Keeps `<html>` and `<head>`
 * persistent across syncs so cross-origin stylesheets never reload and scroll
 * position stays steady.
 */
export function syncMirror(
  frame: HTMLIFrameElement,
  mirror: HTMLIFrameElement,
  state: MirrorState = emptyMirrorState(),
): boolean {
  const liveDoc = frame.contentDocument;
  const liveWin = frame.contentWindow;
  const targetDoc = mirror.contentDocument;
  const targetWin = mirror.contentWindow;
  if (!liveDoc?.documentElement || !liveDoc.body || !liveWin || !targetDoc || !targetWin || liveWin.innerWidth <= 0) {
    return false;
  }

  // Match standards vs quirks mode without document.write() so sites enforcing
  // `require-trusted-types-for 'script'` (such as x.com and YouTube) never throw
  // a TrustedHTML error or log a CSP violation.
  if (targetDoc.compatMode !== liveDoc.compatMode) {
    targetDoc.open();
    if (liveDoc.compatMode === "CSS1Compat") targetWin.stop();
    else targetDoc.close();
    state.baseHref = "";
    state.linkKey = "";
    state.cssKey = null;
    guarded.delete(targetDoc);
  }

  let targetHtml = targetDoc.documentElement;
  if (!targetHtml) {
    targetHtml = targetDoc.createElement("html");
    targetDoc.appendChild(targetHtml);
  }
  let targetHead = targetDoc.head;
  if (!targetHead) {
    targetHead = targetDoc.createElement("head");
    targetHtml.insertBefore(targetHead, targetHtml.firstChild);
  }
  // The policy first: nothing of the page is in the mirror before it.
  guardScripts(targetDoc, targetHead);
  syncAttributes(liveDoc.documentElement, targetHtml);

  const ownerSheets = new Set<Node>();
  const orderedSheets: ReadSheet[] = [];
  const reader: SheetReader = { view: liveWin, external: [], unnamed: 0, order: [] };
  for (const sheet of Array.from(liveDoc.styleSheets)) {
    const node = sheet.ownerNode;
    if (sheet.disabled) {
      if (node) ownerSheets.add(node);
      continue;
    }
    const read = readSheet(sheet, reader);
    if (read) {
      orderedSheets.push(...read);
      if (node) ownerSheets.add(node);
    } else if (isElement(node) && isHtmlTag(node, "link")) {
      reader.external.push({
        href: node.href,
        media: node.media,
        crossOrigin: node.crossOrigin,
        referrerPolicy: node.referrerPolicy,
        rule: "",
      });
      ownerSheets.add(node);
    }
  }
  for (const sheet of liveDoc.adoptedStyleSheets ?? []) {
    if (sheet.disabled) continue;
    orderedSheets.push(...(readSheet(sheet, reader) ?? []));
  }

  syncHeadLinks(liveDoc, targetDoc, targetHead, reader.external, state);
  syncAdoptedSheets(targetDoc, targetWin, targetHead, orderedSheets, state);

  const liveBody = liveDoc.body;
  const clonedBody = targetDoc.importNode(liveBody, true);
  dropHandlers(clonedBody);
  const held: Held = { targets: new Map(), settle: Number.POSITIVE_INFINITY };
  holdAnimations(liveDoc, held);
  const copying: Copying = {
    targetDoc,
    targetWin,
    liveWin,
    state,
    reader,
    held,
    ownerSheets,
    canvases: [],
    videos: [],
    roots: [],
    still: null,
    marks: 0,
  };
  const heldRules = copyElements(liveBody.getElementsByTagName("*"), clonedBody.getElementsByTagName("*"), copying);
  for (const [liveVideo, clonedVideo] of copying.videos) copyVideo(liveVideo, clonedVideo, targetDoc, state);
  syncHeldRules(targetDoc, targetWin, targetHead, heldRules, state);
  state.settle = held.settle;

  if (targetDoc.body) targetDoc.body.replaceWith(clonedBody);
  else targetHtml.appendChild(clonedBody);
  for (const root of [targetDoc, ...copying.roots]) endAnimations(root);

  for (const [liveCanvas, clonedCanvas] of copying.canvases) {
    if (liveCanvas.width <= 0 || liveCanvas.height <= 0) continue;
    try {
      clonedCanvas.width = liveCanvas.width;
      clonedCanvas.height = liveCanvas.height;
      clonedCanvas.getContext("2d")?.drawImage(liveCanvas, 0, 0);
    } catch {
      // Tainted canvas cannot be drawn.
    }
  }

  return true;
}

function isScrollableOverflow(overflow: string): boolean {
  return overflow === "auto" || overflow === "scroll" || overflow === "overlay";
}

function canAdvance(delta: number, pos: number, size: number, client: number): boolean {
  if (size <= client + 1) return false;
  return delta > 0 ? pos < size - client - 1 : pos > 1;
}

function canConsumeAxis(
  delta: number,
  overflow: string,
  overscroll: string,
  pos: number,
  size: number,
  client: number,
): boolean {
  if (delta === 0 || !isScrollableOverflow(overflow) || size <= client + 1) return false;
  return canAdvance(delta, pos, size, client) || (overscroll !== "" && overscroll !== "auto");
}

/** Whether any ancestor in `path` before `scroller` can consume the wheel delta natively. */
function hasNestedScroller(
  path: readonly EventTarget[],
  scroller: Element,
  doc: Document,
  view: Window,
  dx: number,
  dy: number,
): boolean {
  for (const item of path) {
    if (!item || item === scroller || item === doc.documentElement || item === doc || item === view) break;
    if (!isElement(item)) continue;
    const style = view.getComputedStyle(item);
    if (canConsumeAxis(dy, style.overflowY, style.overscrollBehaviorY, item.scrollTop, item.scrollHeight, item.clientHeight)) {
      return true;
    }
    if (canConsumeAxis(dx, style.overflowX, style.overscrollBehaviorX, item.scrollLeft, item.scrollWidth, item.clientWidth)) {
      return true;
    }
  }
  return false;
}

/** Effective overflow per axis for the root viewport (propagating from `body` when `html` is `visible`). */
function rootOverflow(doc: Document, view: Window, bodyScrolls: boolean): { x: string; y: string } {
  if (bodyScrolls && doc.body) {
    const style = view.getComputedStyle(doc.body);
    return { x: style.overflowX, y: style.overflowY };
  }
  const htmlStyle = view.getComputedStyle(doc.documentElement);
  const bodyStyle = doc.body ? view.getComputedStyle(doc.body) : null;
  const resolve = (htmlVal: string, bodyVal: string | undefined) => (htmlVal === "visible" && bodyVal ? bodyVal : htmlVal);
  return { x: resolve(htmlStyle.overflowX, bodyStyle?.overflowX), y: resolve(htmlStyle.overflowY, bodyStyle?.overflowY) };
}

function allowsUserScroll(overflow: string, bodyScrolls: boolean): boolean {
  if (bodyScrolls) return isScrollableOverflow(overflow);
  return overflow !== "hidden" && overflow !== "clip";
}

function isRelevantMutation(records: readonly MutationRecord[]): boolean {
  for (const rec of records) {
    if (isElement(rec.target)) {
      const tag = rec.target.localName;
      if (tag === "title" || tag === "meta" || tag === "script" || isMarked(rec.target)) continue;
    }
    return true;
  }
  return false;
}

export interface Underbar {
  /** Lay the band over `rect` of the screen, at `zoom`, in the page's `look`, or hide it with null. */
  show(rect: Rect | null, zoom: number, look: Look | null): void;
  /** Follow the page's scroll. */
  move(): void;
  /** Sync the mirror again: a knob or load changed how the page looks. */
  refresh(): void;
  remove(): void;
}

/** The band under the viewport of `frame`, in `glass`, sitting beneath the live frame and browser bars. */
export function createUnderbar(glass: HTMLElement, frame: HTMLIFrameElement): Underbar {
  const band = el("div", "underbar");
  band.setAttribute("aria-hidden", "true");
  band.hidden = true;
  if (typeof glass.insertBefore === "function" && "firstChild" in glass) {
    glass.insertBefore(band, glass.firstChild);
  } else {
    glass.append(band);
  }

  let mirror: HTMLIFrameElement | null = null;
  let mirrorState = emptyMirrorState();
  let taken = "";
  let lastHeight = -1;
  let watched: Document | null = null;
  let observer: MutationObserver | null = null;
  let wheelWin: Window | null = null;
  let wheelDoc: Document | null = null;
  let changed = true;
  let waiting = 0;
  let last = 0;
  let lastScroll = 0;
  let scrollStart = 0;
  let cost = 0;
  let overlap = 0;
  let placedKey = "";
  let settling = 0;

  const frameContent = (): { doc: Document; view: Window } | null => {
    try {
      const doc = frame.contentDocument;
      const view = frame.contentWindow;
      return doc?.documentElement && view ? { doc, view } : null;
    } catch {
      return null;
    }
  };

  const cancelWait = () => {
    clearTimeout(waiting);
    waiting = 0;
    clearTimeout(settling);
    settling = 0;
  };

  const stopObserver = () => {
    observer?.disconnect();
    observer = null;
    watched = null;
  };

  const clearMirror = () => {
    cancelWait();
    stopObserver();
    mirror?.remove();
    mirror = null;
    mirrorState = emptyMirrorState();
    taken = "";
    lastHeight = -1;
    changed = true;
  };

  const ensureMirror = (): HTMLIFrameElement => {
    if (mirror) return mirror;
    const node = document.createElement("iframe");
    node.setAttribute("aria-hidden", "true");
    node.setAttribute("tabindex", "-1");
    // Nothing in it takes focus or a click, from a search in the page or a screen reader either: a link would load its page there.
    node.inert = true;
    band.append(node);
    mirror = node;
    mirrorState = emptyMirrorState();
    const blank = node.contentDocument;
    if (blank?.head) guardScripts(blank, blank.head);
    // Should it go to another document all the same, which has no policy of ours, it is taken down and made again.
    node.addEventListener?.("load", () => {
      const doc = node.contentDocument;
      if (mirror !== node || (doc && guarded.has(doc))) return;
      if (doc?.head && doc.URL === "about:blank") {
        // A browser may put its empty document in late, over the one that was synced: that one is taken, and synced again.
        guardScripts(doc, doc.head);
        mirrorState = emptyMirrorState();
        taken = "";
        changed = true;
      } else {
        clearMirror();
      }
      soon();
    });
    return node;
  };

  const syncFrameStyle = (node: HTMLIFrameElement, view: Window) => {
    const w = `${view.innerWidth}px`;
    const h = `${view.innerHeight}px`;
    if (node.style.width !== w) node.style.width = w;
    if (node.style.height !== h) node.style.height = h;
    if (node.style.zoom !== frame.style.zoom) node.style.zoom = frame.style.zoom;
    if (node.style.colorScheme !== frame.style.colorScheme) node.style.colorScheme = frame.style.colorScheme;
    if (node.style.filter !== frame.style.filter) node.style.filter = frame.style.filter;
  };

  const keyOf = (): string | null => {
    const live = frameContent();
    if (!live) return null;
    const { doc, view } = live;
    if (doc !== watched) {
      stopObserver();
      if (typeof MutationObserver === "function") {
        const next = new MutationObserver((records) => {
          if (!isRelevantMutation(records)) return;
          changed = true;
          soon();
        });
        next.observe(doc, { subtree: true, childList: true, attributes: true, characterData: true });
        observer = next;
      }
      watched = doc;
      changed = true;
      taken = "";
      lastHeight = -1;
      mirrorState = emptyMirrorState();
    }
    const height = doc.documentElement.scrollHeight;
    if (lastHeight !== -1 && height !== lastHeight) changed = true;
    lastHeight = height;
    return [view.innerWidth, frame.style.zoom, frame.style.colorScheme, frame.style.filter].join("|");
  };

  const syncScroll = () => {
    if (band.hidden || !mirror) return;
    const live = frameContent();
    if (!live) return;
    try {
      const mDoc = mirror.contentDocument;
      const mWin = mirror.contentWindow;
      if (!mDoc || !mWin) return;
      const { doc, view } = live;
      const scrolled = scrollOf(doc, view);
      const targetX = scrolled.x;
      const targetY = bandScrollTarget(scrolled.y, view.innerHeight, overlap);
      let actualX = 0;
      let actualY = 0;
      if (scrolled.body && mDoc.body) {
        if (typeof mDoc.body.scrollTo === "function") {
          mDoc.body.scrollTo({ left: targetX, top: Math.max(0, targetY), behavior: "instant" });
        } else {
          mDoc.body.scrollLeft = targetX;
          mDoc.body.scrollTop = Math.max(0, targetY);
        }
        actualX = mDoc.body.scrollLeft;
        actualY = mDoc.body.scrollTop;
      } else {
        mWin.scrollTo({ left: targetX, top: Math.max(0, targetY), behavior: "instant" });
        actualX = mWin.scrollX;
        actualY = mWin.scrollY;
      }
      const dx = bandResidual(actualX, targetX);
      const dy = bandResidual(actualY, targetY);
      const transform = Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 ? "" : `translate3d(${dx}px, ${dy}px, 0)`;
      if (mirror.style.transform !== transform) mirror.style.transform = transform;
    } catch {
      // The frame went to another origin.
    }
  };

  const recordScroll = () => {
    const now = performance.now();
    if (now - lastScroll >= SCROLL_SETTLE) scrollStart = now;
    lastScroll = now;
  };

  const onWheel = (event: WheelEvent) => {
    if (band.hidden || !mirror || event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    const live = frameContent();
    if (!live) return;
    try {
      const { doc, view } = live;
      const bodyScrolls = isBodyScroller(doc, view);
      const scroller: Element = bodyScrolls && doc.body ? doc.body : (doc.scrollingElement ?? doc.documentElement);
      const rootStyle = view.getComputedStyle(scroller);
      if (rootStyle.scrollSnapType && rootStyle.scrollSnapType.includes("mandatory")) return;

      let dx = event.deltaX;
      let dy = event.deltaY;
      if (event.deltaMode === 1) {
        const line = Number.parseFloat(rootStyle.fontSize) || 16;
        dx *= line * 2.5;
        dy *= line * 2.5;
      } else if (event.deltaMode === 2) {
        dx *= view.innerWidth * 0.875;
        dy *= view.innerHeight * 0.875;
      }
      if (dx === 0 && dy === 0) return;

      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      const targets = path.length > 0 ? path : event.target ? [event.target] : [];
      if (hasNestedScroller(targets, scroller, doc, view, dx, dy)) return;

      const overflow = rootOverflow(doc, view, bodyScrolls);
      const scrollX = allowsUserScroll(overflow.x, bodyScrolls) ? dx : 0;
      const scrollY = allowsUserScroll(overflow.y, bodyScrolls) ? dy : 0;
      const movesX = scrollX !== 0 && canAdvance(scrollX, scroller.scrollLeft, scroller.scrollWidth, scroller.clientWidth);
      const movesY = scrollY !== 0 && canAdvance(scrollY, scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight);
      if (!movesX && !movesY) return;

      event.preventDefault();
      recordScroll();
      if (bodyScrolls && doc.body) {
        doc.body.scrollBy({ left: movesX ? scrollX : 0, top: movesY ? scrollY : 0, behavior: "instant" });
      } else {
        view.scrollBy({ left: movesX ? scrollX : 0, top: movesY ? scrollY : 0, behavior: "instant" });
      }
      syncScroll();
    } catch {
      // The frame went to another origin.
    }
  };

  const bindWheel = (on: boolean) => {
    const live = on ? frameContent() : null;
    const nextWin = live?.view ?? null;
    const nextDoc = live?.doc ?? null;
    if (wheelWin === nextWin && wheelDoc === nextDoc) return;
    if (wheelWin) {
      try {
        wheelWin.removeEventListener("wheel", onWheel);
      } catch {
        // Ignore cross-origin or detached window cleanup errors.
      }
    }
    wheelWin = nextWin;
    wheelDoc = nextDoc;
    if (wheelWin && typeof wheelWin.addEventListener === "function") {
      try {
        wheelWin.addEventListener("wheel", onWheel, { passive: false });
      } catch {
        wheelWin = null;
        wheelDoc = null;
      }
    }
  };

  const paint = (force = false, precomputedKey?: string) => {
    waiting = 0;
    if (band.hidden) return;
    const key = precomputedKey ?? keyOf();
    if (key === null) {
      clearMirror();
      return;
    }
    const view = frame.contentWindow;
    if (!view) return;
    const node = ensureMirror();
    syncFrameStyle(node, view);
    if (!changed && key === taken) {
      syncScroll();
      return;
    }
    if (!force && key === taken && lastScroll > 0) {
      const now = performance.now();
      const sinceBase = now - Math.max(last, scrollStart);
      if (now - lastScroll < SCROLL_SETTLE && sinceBase < SCROLL_MAX_WAIT) {
        soon();
        return;
      }
    }
    changed = false;
    const start = performance.now();
    let synced = false;
    try {
      synced = syncMirror(frame, node, mirrorState);
    } catch {
      synced = false;
    }
    cost = performance.now() - start;
    last = performance.now();
    clearTimeout(settling);
    settling = 0;
    if (!synced) return;
    taken = key;
    // The mirror holds each running animation where the page has it now: sync again once the first ends.
    settling = Number.isFinite(mirrorState.settle)
      ? window.setTimeout(() => {
          settling = 0;
          changed = true;
          soon();
        }, mirrorState.settle + SETTLE_PAST)
      : 0;
    syncScroll();
  };

  function soon() {
    if (waiting || band.hidden) return;
    const now = performance.now();
    let wait = Math.max(0, last + Math.max(GAP, cost * SHARE) - now);
    if (lastScroll > 0 && now - lastScroll < SCROLL_SETTLE) {
      const cap = Math.max(0, Math.max(last, scrollStart) + SCROLL_MAX_WAIT - now);
      wait = Math.min(cap, Math.max(wait, SCROLL_SETTLE - (now - lastScroll)));
    }
    waiting = window.setTimeout(paint, wait);
  }

  return {
    show(rect, zoom, look) {
      const on = rect !== null && look !== null;
      band.hidden = !on;
      if (!rect || !look) {
        bindWheel(false);
        stopObserver();
        cancelWait();
        changed = true;
        placedKey = "";
        return;
      }
      bindWheel(true);
      overlap = rect.y >= OVERLAP ? OVERLAP : 0;
      const live = frameContent();
      const scrollable =
        !!live &&
        (live.doc.documentElement.scrollHeight > live.view.innerHeight + 1 ||
          (!!live.doc.body && live.doc.body.scrollHeight > live.view.innerHeight + 1));
      const bg = scrollable ? look.background : "";
      const nextPlace = `${rect.x}|${rect.y}|${rect.width}|${rect.height}|${zoom}|${overlap}|${bg}`;
      if (nextPlace !== placedKey) {
        place(band, rect.x * zoom, (rect.y - overlap) * zoom, rect.width * zoom, (rect.height + overlap) * zoom);
        band.style.background = bg;
        placedKey = nextPlace;
      }
      const key = keyOf();
      if (key === null) {
        clearMirror();
        return;
      }
      if (key !== taken) {
        cancelWait();
        paint(true, key);
      } else {
        if (mirror && live) syncFrameStyle(mirror, live.view);
        syncScroll();
        if (changed) soon();
      }
    },
    move() {
      recordScroll();
      syncScroll();
    },
    refresh() {
      changed = true;
      if (band.hidden) return;
      cancelWait();
      paint(true);
    },
    remove() {
      bindWheel(false);
      cancelWait();
      clearMirror();
      lastScroll = 0;
      scrollStart = 0;
      placedKey = "";
      band.remove();
    },
  };
}
