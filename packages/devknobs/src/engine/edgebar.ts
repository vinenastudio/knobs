import { type Color, parseColor } from "./color";

export type Rgb = [number, number, number];

/** Any css color as a color, through a canvas for the forms `parseColor` leaves. */
export function toRgb(color: string): Color | null {
  const parsed = parseColor(color);
  if (parsed) return parsed;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
    return { red: r, green: g, blue: b, alpha: a / 255 };
  } catch {
    return null;
  }
}

/** `color` laid over `under`, as the page paints it. */
export function blend({ red, green, blue, alpha }: Color, [r, g, b]: Rgb): Rgb {
  const over = (top: number, below: number) => Math.round(top * alpha + below * (1 - alpha));
  return [over(red, r), over(green, g), over(blue, b)];
}

export function rgbText([r, g, b]: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`;
}

/** A node's background, where it paints one. */
export function paintOf(view: Window, node: Element): Color | null {
  const color = toRgb(view.getComputedStyle(node).backgroundColor);
  return color && color.alpha > 0 ? color : null;
}

/** A background that hides what is under it, or nearly. */
export function solidOf(view: Window, node: Element): Color | null {
  const color = paintOf(view, node);
  return color && color.alpha >= 0.5 ? color : null;
}

function hasBackdrop(style: CSSStyleDeclaration): boolean {
  const value =
    style.backdropFilter ||
    (typeof style.getPropertyValue === "function" ? style.getPropertyValue("-webkit-backdrop-filter") : "");
  return typeof value === "string" && value !== "" && value !== "none";
}

function hasGradient(style: CSSStyleDeclaration): boolean {
  return typeof style.backgroundImage === "string" && style.backgroundImage.includes("gradient(");
}

function isHidden(style: CSSStyleDeclaration): boolean {
  return style.display === "none" || style.visibility === "hidden" || style.opacity === "0";
}

/** Confirm `node` and all its ancestors up to `doc.body` are visible (catches `opacity: 0` wrappers). */
function isVisibleToRoot(node: Element, doc: Document, view: Window): boolean {
  for (let current: Element | null = node; current; current = current.parentElement) {
    if (current === doc.body || current === doc.documentElement) return true;
    if (isHidden(view.getComputedStyle(current))) return false;
  }
  return true;
}

function stylePaint(style: CSSStyleDeclaration, base: Rgb): string | null {
  const color = toRgb(style.backgroundColor);
  if (color && color.alpha >= 0.15) return rgbText(blend(color, base));
  if (hasBackdrop(style) || hasGradient(style)) return rgbText(base);
  return null;
}

function touchesEdge(box: { top: number; bottom: number }, view: Window, edge: "top" | "bottom"): boolean {
  return edge === "top" ? box.top <= 1 : box.bottom >= view.innerHeight - 1;
}

function isCompactBar(box: { top: number; bottom: number }, view: Window): boolean {
  const height = box.bottom - box.top;
  return height > 0 && height < view.innerHeight * 0.5;
}

function spansWidth(box: { left: number; right: number }, view: Window): boolean {
  return box.left <= 4 && box.right >= view.innerWidth - 4;
}

function pseudoPaint(view: Window, bar: Element, base: Rgb): string | null {
  for (const pseudo of ["::before", "::after"]) {
    const ps = view.getComputedStyle(bar, pseudo);
    if (!ps || !ps.content || ps.content === "none" || ps.content === "normal" || isHidden(ps)) continue;
    const width = Number.parseFloat(ps.width);
    const height = Number.parseFloat(ps.height);
    if (Number.isFinite(width) && width < view.innerWidth - 16) continue;
    if (Number.isFinite(height) && (height < 4 || height >= view.innerHeight * 0.5)) continue;
    const color = stylePaint(ps, base);
    if (color) return color;
  }
  return null;
}

/** Inspect `pointer-events: none` child scrims (and `::before`/`::after` when `bar` itself is a compact edge bar). */
function barBackdropColor(
  view: Window,
  bar: Element,
  barBox: DOMRect,
  edge: "top" | "bottom",
  base: Rgb,
  allowPseudo: boolean,
): string | null {
  if (allowPseudo && touchesEdge(barBox, view, edge) && isCompactBar(barBox, view)) {
    const pseudo = pseudoPaint(view, bar, base);
    if (pseudo) return pseudo;
  }
  const checkChildren = (parent: Element, depth: number): string | null => {
    const { children } = parent;
    if (!children || depth > 2) return null;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child) continue;
      const cs = view.getComputedStyle(child);
      if (isHidden(cs)) continue;
      if (cs.pointerEvents === "none") {
        const cb = child.getBoundingClientRect();
        if (touchesEdge(cb, view, edge) && isCompactBar(cb, view) && cb.right - cb.left >= view.innerWidth - 16) {
          const color = stylePaint(cs, base);
          if (color) return color;
        }
      }
      const nested = checkChildren(child, depth + 1);
      if (nested) return nested;
    }
    return null;
  };
  return checkChildren(bar, 1);
}

/** Cached `pointer-events: none` fixed/sticky elements per document so scroll resampling stays O(1). */
const pointerNoneCache = new WeakMap<Document, { at: number; nodes: Element[] }>();
const POINTER_NONE_TTL = 500;

/** Fallback for fixed/sticky edge bars (such as gradient header scrims) marked `pointer-events: none`. */
function pointerNoneEdgeBar(doc: Document, view: Window, edge: "top" | "bottom", base: Rgb): string | null {
  if (typeof doc.body?.getElementsByTagName !== "function") return null;
  const now = performance.now();
  let cached = pointerNoneCache.get(doc);
  if (!cached || now - cached.at > POINTER_NONE_TTL) {
    const found: Element[] = [];
    const all = doc.body.getElementsByTagName("*");
    for (let i = 0; i < all.length; i++) {
      const elNode = all[i];
      if (!elNode || elNode.namespaceURI === "http://www.w3.org/2000/svg") continue;
      const s = view.getComputedStyle(elNode);
      if ((s.position === "fixed" || s.position === "sticky") && s.pointerEvents === "none") {
        found.push(elNode);
      }
    }
    cached = { at: now, nodes: found };
    pointerNoneCache.set(doc, cached);
  }
  for (const node of cached.nodes) {
    if (!node.isConnected) continue;
    const style = view.getComputedStyle(node);
    if (isHidden(style) || !isVisibleToRoot(node, doc, view)) continue;
    const box = node.getBoundingClientRect();
    const compactAtEdge = touchesEdge(box, view, edge) && isCompactBar(box, view) && spansWidth(box, view);
    if (compactAtEdge) {
      const color = stylePaint(style, base);
      if (color) return color;
    }
    const childPaint = barBackdropColor(view, node, box, edge, base, compactAtEdge);
    if (childPaint) return childPaint;
  }
  return null;
}

/**
 * The color of a fixed or sticky bar at `x`, `y` of the viewport whose box
 * touches its top or bottom edge. Walks every layer hit at `(x, y)` and its
 * ancestors so transparent overlays, sibling backdrops, nested fixed/sticky
 * elements, gradient bars, `pointer-events: none` backdrop scrims, `::before`/
 * `::after` backdrops, `height: 0` or full-screen `fixed` wrappers around a
 * compact bar, and frosted translucent bars (`rgba` + `backdrop-filter`) are
 * all recognized, while hidden bars (`opacity: 0` / `visibility: hidden`) and
 * full-screen transparent layers are skipped.
 */
function barAt(doc: Document, view: Window, x: number, y: number, edge: "top" | "bottom", base: Rgb): string | null {
  const hits = typeof doc.elementsFromPoint === "function" ? doc.elementsFromPoint(x, y) : [];
  const starts = hits.length > 0 ? hits : [doc.elementFromPoint(x, y)].filter((n): n is Element => n !== null);
  for (const start of starts) {
    if (start === doc.body || start === doc.documentElement) break;
    let solid: Color | null = null;
    let translucent: Color | null = null;
    let frosted = false;
    let gradient = false;
    let paintNode: Element | null = null;
    for (let node: Element | null = start; node; node = node.parentElement) {
      if (node === doc.body || node === doc.documentElement) break;
      const style = view.getComputedStyle(node);
      if (isHidden(style)) break;
      const paint = toRgb(style.backgroundColor);
      if (paint && paint.alpha > 0) {
        if (paint.alpha >= 0.5) {
          solid ??= paint;
          paintNode ??= node;
        } else if (paint.alpha >= 0.15) {
          translucent ??= paint;
          paintNode ??= node;
        }
      }
      if (hasBackdrop(style)) {
        frosted = true;
        paintNode ??= node;
      }
      if (hasGradient(style)) {
        gradient = true;
        paintNode ??= node;
      }
      if (style.position !== "fixed" && style.position !== "sticky") continue;
      const box = node.getBoundingClientRect();
      const paintBox = paintNode?.getBoundingClientRect() ?? box;
      if (!touchesEdge(box, view, edge) && !touchesEdge(paintBox, view, edge)) continue;
      let match: string | null = null;
      if (solid) {
        match = rgbText(blend(solid, base));
      } else if (isCompactBar(paintBox, view) && (translucent || frosted || gradient)) {
        match = translucent ? rgbText(blend(translucent, base)) : rgbText(base);
      } else {
        match = barBackdropColor(view, node, box, edge, base, true);
      }
      if (match && isVisibleToRoot(node.parentElement ?? doc.body, doc, view)) return match;
    }
  }
  return null;
}

/**
 * The color of a bar across the viewport's top or bottom edge, as iOS 27
 * Safari carries it into the strip over the page and the screen under it,
 * measured on the iOS 26.5 simulator and the same on 27.0. A bar only part
 * of the way across does not count. Majority voting prevents a single center
 * button or active indicator from overriding the bar's background color.
 */
export function edgeBar(doc: Document, view: Window, edge: "top" | "bottom", base: Rgb): string | null {
  const width = view.innerWidth;
  // A whole px inside each edge: a zoomed frame can miss the outer half px.
  const y = edge === "top" ? 1 : view.innerHeight - 1;
  const xs = width >= 16 ? [4, width / 4, width / 2, (width * 3) / 4, width - 4] : [1, width / 2, width - 1];
  const colors = xs.map((x) => barAt(doc, view, x, y, edge, base));
  const mid = Math.floor(colors.length / 2);
  if (colors[0] === null || colors[mid] === null || colors[colors.length - 1] === null) {
    return pointerNoneEdgeBar(doc, view, edge, base);
  }
  const counts = new Map<string, number>();
  let best: string | null = colors[mid] ?? null;
  let bestCount = 0;
  for (const color of colors) {
    if (color === null) continue;
    const count = (counts.get(color) ?? 0) + 1;
    counts.set(color, count);
    if (count > bestCount || (count === bestCount && color === colors[mid])) {
      best = color;
      bestCount = count;
    }
  }
  return best;
}
