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
}

function emptyMirrorState(): MirrorState {
  return { baseHref: "", linkKey: "", cssKey: null };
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

function isStyledElement(node: Element): node is HTMLElement {
  return (
    isHtmlNamespace(node) &&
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

function readSheet(sheet: CSSStyleSheet): ReadSheet | null {
  try {
    const css = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
    return { css, baseURL: sheet.href, media: sheet.media?.mediaText ?? "" };
  } catch {
    return null;
  }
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

function syncAttributes(from: Element, to: Element): void {
  const liveNames = new Set<string>();
  for (const attr of Array.from(from.attributes)) {
    liveNames.add(attr.name);
    if (to.getAttribute(attr.name) !== attr.value) to.setAttribute(attr.name, attr.value);
  }
  for (const attr of Array.from(to.attributes)) {
    if (!liveNames.has(attr.name)) to.removeAttribute(attr.name);
  }
}

function copyShadow(liveHost: Element, clonedHost: Element, targetDoc: Document, targetWin: Window): void {
  const liveRoot = liveHost.shadowRoot;
  if (!liveRoot) return;
  let clonedRoot: ShadowRoot;
  try {
    clonedRoot = clonedHost.shadowRoot ?? clonedHost.attachShadow({ mode: "open" });
  } catch {
    return;
  }
  clonedRoot.replaceChildren(...Array.from(liveRoot.childNodes, (child) => targetDoc.importNode(child, true)));
  for (const script of Array.from(clonedRoot.querySelectorAll("script, noscript"))) script.remove();
  if (liveRoot.adoptedStyleSheets?.length) {
    const sheets: CSSStyleSheet[] = [];
    for (const sheet of liveRoot.adoptedStyleSheets) {
      if (sheet.disabled) continue;
      const read = readSheet(sheet);
      if (!read) continue;
      const built = makeSheet(targetWin, read.css, read.baseURL, read.media);
      if (built) sheets.push(built);
    }
    clonedRoot.adoptedStyleSheets = sheets;
  }
}

function syncHeadLinks(
  liveDoc: Document,
  targetDoc: Document,
  targetHead: HTMLHeadElement,
  externalLinks: readonly HTMLLinkElement[],
  state: MirrorState,
): void {
  const baseHref = liveDoc.baseURI ?? "";
  const linkKey = externalLinks
    .map((link) => `${link.href}|${link.media}|${link.crossOrigin ?? ""}|${link.referrerPolicy}`)
    .join("\n");
  if (baseHref === state.baseHref && linkKey === state.linkKey) return;
  const hadFallback = targetHead.querySelector("style[data-devknobs-mirror]") !== null;
  const nodes: Node[] = [];
  if (baseHref) {
    const base = targetDoc.createElement("base");
    base.href = baseHref;
    nodes.push(base);
  }
  for (const link of externalLinks) {
    const copy = targetDoc.createElement("link");
    copy.rel = "stylesheet";
    copy.href = link.href;
    if (link.media) copy.media = link.media;
    if (link.crossOrigin !== null) copy.crossOrigin = link.crossOrigin;
    if (link.referrerPolicy) copy.referrerPolicy = link.referrerPolicy;
    nodes.push(copy);
  }
  targetHead.replaceChildren(...nodes);
  state.baseHref = baseHref;
  state.linkKey = linkKey;
  if (hadFallback) state.cssKey = null;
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
  }

  let targetHtml = targetDoc.documentElement;
  if (!targetHtml) {
    targetHtml = targetDoc.createElement("html");
    targetDoc.appendChild(targetHtml);
  }
  syncAttributes(liveDoc.documentElement, targetHtml);

  let targetHead = targetDoc.head;
  if (!targetHead) {
    targetHead = targetDoc.createElement("head");
    targetHtml.insertBefore(targetHead, targetHtml.firstChild);
  }

  const ownerSheets = new Set<Node>();
  const orderedSheets: ReadSheet[] = [];
  const externalLinks: HTMLLinkElement[] = [];
  for (const sheet of Array.from(liveDoc.styleSheets)) {
    if (sheet.disabled) {
      if (sheet.ownerNode) ownerSheets.add(sheet.ownerNode);
      continue;
    }
    const read = readSheet(sheet);
    if (read) {
      orderedSheets.push(read);
      if (sheet.ownerNode) ownerSheets.add(sheet.ownerNode);
    } else if (isElement(sheet.ownerNode) && isHtmlTag(sheet.ownerNode, "link")) {
      externalLinks.push(sheet.ownerNode);
    }
  }
  for (const sheet of liveDoc.adoptedStyleSheets ?? []) {
    if (sheet.disabled) continue;
    const read = readSheet(sheet);
    if (read) orderedSheets.push(read);
  }

  syncHeadLinks(liveDoc, targetDoc, targetHead, externalLinks, state);
  syncAdoptedSheets(targetDoc, targetWin, targetHead, orderedSheets, state);

  const liveBody = liveDoc.body;
  const clonedBody = targetDoc.importNode(liveBody, true);
  const liveAll = liveBody.getElementsByTagName("*");
  const clonedAll = clonedBody.getElementsByTagName("*");
  const removeNodes: Element[] = [];
  const canvasCopies: [HTMLCanvasElement, HTMLCanvasElement][] = [];
  const videoSnapshots: [HTMLVideoElement, Element][] = [];

  for (let i = 0; i < liveAll.length; i++) {
    const liveEl = liveAll[i];
    const clonedEl = clonedAll[i];
    if (!liveEl || !clonedEl) continue;

    if (ownerSheets.has(liveEl) || liveEl.localName === "script" || liveEl.localName === "noscript" || isMarked(liveEl)) {
      removeNodes.push(clonedEl);
      continue;
    }

    if (liveEl.localName === "iframe") {
      clonedEl.removeAttribute("src");
      clonedEl.removeAttribute("srcdoc");
      continue;
    }

    if (isHtmlTag(clonedEl, "img")) {
      clonedEl.loading = "eager";
      clonedEl.decoding = "sync";
    } else if (isHtmlTag(clonedEl, "audio")) {
      clonedEl.removeAttribute("autoplay");
      clonedEl.muted = true;
    } else if (isHtmlTag(liveEl, "video") && isHtmlTag(clonedEl, "video")) {
      clonedEl.removeAttribute("autoplay");
      clonedEl.muted = true;
      if (liveEl.readyState >= 2 && liveEl.videoWidth > 0 && liveEl.videoHeight > 0) {
        videoSnapshots.push([liveEl, clonedEl]);
      }
    } else if (isHtmlTag(liveEl, "canvas") && isHtmlTag(clonedEl, "canvas")) {
      canvasCopies.push([liveEl, clonedEl]);
    } else if (isHtmlTag(liveEl, "input") && isHtmlTag(clonedEl, "input")) {
      if (liveEl.type !== "file") clonedEl.value = liveEl.value;
      clonedEl.checked = liveEl.checked;
    } else if (isHtmlTag(liveEl, "textarea") && isHtmlTag(clonedEl, "textarea")) {
      clonedEl.value = liveEl.value;
    } else if (isHtmlTag(liveEl, "select") && isHtmlTag(clonedEl, "select")) {
      clonedEl.selectedIndex = liveEl.selectedIndex;
    }

    if (liveEl.shadowRoot) copyShadow(liveEl, clonedEl, targetDoc, targetWin);

    if (isStyledElement(clonedEl)) {
      const { position } = liveWin.getComputedStyle(liveEl);
      if (position === "fixed") {
        clonedEl.style.setProperty("display", "none", "important");
      } else if (position === "sticky") {
        clonedEl.style.setProperty("position", "relative", "important");
        clonedEl.style.setProperty("inset", "auto", "important");
      }
    }
  }

  for (const node of removeNodes) node.remove();

  for (const [liveVideo, clonedVideo] of videoSnapshots) {
    try {
      const snap = targetDoc.createElement("canvas");
      snap.width = liveVideo.videoWidth;
      snap.height = liveVideo.videoHeight;
      snap.className = clonedVideo.className;
      const inline = clonedVideo.getAttribute("style");
      if (inline) snap.setAttribute("style", inline);
      snap.style.width ||= `${liveVideo.getBoundingClientRect().width}px`;
      snap.style.height ||= `${liveVideo.getBoundingClientRect().height}px`;
      snap.getContext("2d")?.drawImage(liveVideo, 0, 0, snap.width, snap.height);
      clonedVideo.replaceWith(snap);
    } catch {
      // Cross-origin video: keep poster/element without autoplay.
    }
  }

  if (targetDoc.body) targetDoc.body.replaceWith(clonedBody);
  else targetHtml.appendChild(clonedBody);

  for (const [liveCanvas, clonedCanvas] of canvasCopies) {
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
  };

  const stopObserver = () => {
    observer?.disconnect();
    observer = null;
    watched = null;
  };

  const clearMirror = () => {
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
    node.setAttribute("sandbox", "allow-same-origin");
    node.setAttribute("aria-hidden", "true");
    node.setAttribute("tabindex", "-1");
    band.append(node);
    mirror = node;
    mirrorState = emptyMirrorState();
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
    if (!synced) return;
    taken = key;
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
