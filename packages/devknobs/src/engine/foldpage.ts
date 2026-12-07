import { type BarsKnobs, copyBars, type Drawn, withBars } from "./barshot";
import { type BlurFade, blurWidths, type FoldLayout, type FoldSide, freeShades, type Pane, paneBlurs, paneShades, plainLook, type Point, screenDim, type Shades } from "./fold";
import type { Mock, Rect } from "./mock";
import { corners } from "./mockdraw";
import { type ScreenGl, screenGl } from "./foldgl";
import { BY_WEBGL, drew } from "./foldtune";
import type { Corners } from "./morph";
import { blurPictures, marginPlace, paintPage, shootPage } from "./pageshot";

/**
 * The page on the screens of a fold's half that turns, whichever way the
 * half is drawn: the pictures of it, where the part that turns is on each
 * side's screen, and how the hinge lights and blurs
 * it. Shared by the copies and the frames, whose screens WebGL2 draws where it
 * can.
 */

/** One side of a fold as it is drawn: its body, and the picture of it that has loaded. */
export interface Face extends FoldSide {
  body: Mock | null;
  href: string | null;
}

/** The page on a screen of the half that turns: its pictures, lit and blurred as it turns. */
export interface Panel {
  pane: Pane;
  /** The screen as it lies: the pictures of the page and the browser's bars. */
  stage: HTMLElement;
  /** The page, and the same blurred more and more. */
  pictures: HTMLElement[];
  /** The picture those were made of, and how wide the blur of each is, for making them again once a hand sets the widest. */
  shot: HTMLCanvasElement | null;
  widths: number[];
  /** Why its pictures are laid over each other, where WebGL2 does not draw the page, in a plain sentence. */
  why: string;
  /** Is it lit and blurred by Apple's Wipe, or only the sharp page, turned with the half, as on a foldable with none? */
  wipe: boolean;
  /** The dark of the picture as it lies, and of the screen as it turns. */
  flat: HTMLElement;
  shade: HTMLElement;
  /** The dark at the turned screen's free edge, where WebGL2 does not draw it. */
  edge: HTMLElement;
  /** The way from the hinge to the free edge, as a gradient goes, and where the two are on the stage, in percent. */
  toward: string;
  span: [number, number];
  /** The screen's width, in css px. */
  width: number;
  /** Does the hinge run down the screen, so its ends along it are its top and bottom. */
  across: boolean;
}

export function div(className: string): HTMLElement {
  const node = document.createElement("div");
  node.className = className;
  return node;
}

/** Corners as a css border radius. */
export function round(radii: Corners): string {
  return radii.map((radius) => `${radius}px`).join(" ");
}

/** Fill the box it is in. */
export function fill(node: HTMLElement): HTMLElement {
  node.style.position = "absolute";
  node.style.inset = "0";
  node.style.width = "100%";
  node.style.height = "100%";
  return node;
}

/** Put a node at `rect`, in its parent's css px. */
export function placeAt(node: HTMLElement, rect: Rect): HTMLElement {
  node.style.position = "absolute";
  node.style.left = `${rect.x}px`;
  node.style.top = `${rect.y}px`;
  node.style.width = `${rect.width}px`;
  node.style.height = `${rect.height}px`;
  return node;
}

/** Put `shot` on a leaf's stage, and the same blurred over it, as much as was shown before. */
export function paintLeaf(leaf: Panel, shot: HTMLCanvasElement): void {
  const { across } = leaf;
  // With no Wipe nothing is blurred: only the sharp page.
  const widths = leaf.wipe ? blurWidths() : blurWidths().slice(0, 1);
  const blurred = blurPictures(shot, leaf.width, across, widths.slice(1));
  const next = [shot, ...blurred.map((blur) => blur.canvas)].map(fill);
  for (const { canvas: picture, long } of blurred) {
    // Its black past the ends along the hinge reaches past the screen's.
    const { start, size } = marginPlace(across ? shot.height : shot.width, long);
    picture.style[across ? "top" : "left"] = `${start}%`;
    picture.style[across ? "height" : "width"] = `${size}%`;
    picture.style[across ? "bottom" : "right"] = "auto";
  }
  next.forEach((picture, index) => {
    const last = leaf.pictures[index];
    if (index === 0 || !last) return;
    picture.style.opacity = last.style.opacity;
    picture.style.maskImage = last.style.maskImage;
    picture.style.setProperty("-webkit-mask-image", last.style.maskImage);
  });
  for (const last of leaf.pictures) last.remove();
  // Under the bars.
  leaf.stage.prepend(...next);
  leaf.pictures = next;
  leaf.shot = shot;
  leaf.widths = widths;
}

/** The screen of a side's body, where it is in the body, and its corners. */
export function screenOf(side: Face): { rect: Rect; radii: Corners } {
  const { body, size } = side;
  const rect = { x: body?.inset.left ?? 0, y: body?.inset.top ?? 0, ...size };
  return { rect, radii: body ? corners(body.screenRadius) : [0, 0, 0, 0] };
}

/** The part of a side's screen that turns, and the way from its hinge to its free edge. */
export interface Turning {
  pane: Pane;
  /** Where it is in the body, and its corners, square at the hinge. */
  rect: Rect;
  radii: Corners;
  toward: string;
  /** Where the hinge and the free edge are along `toward` on the whole screen, in percent. */
  span: [number, number];
  pivot: Point;
}

/** The two sides of the half that turns: the open screen's half, and the folded body's whole screen. */
export function turningOf(layout: FoldLayout, open: Face, closed: Face): { inner: Turning; outer: Turning } {
  const { across, hinge, pivots } = layout;
  const inside = screenOf(open);
  const [topLeft = 0, topRight = 0, bottomRight = 0, bottomLeft = 0] = inside.radii;
  const half = across
    ? { ...inside.rect, width: hinge - inside.rect.x }
    : { ...inside.rect, y: hinge, height: inside.rect.y + inside.rect.height - hinge };
  const outside = screenOf(closed);
  return {
    inner: {
      pane: "inner",
      rect: half,
      radii: across ? [topLeft, 0, 0, bottomLeft] : [0, 0, bottomRight, bottomLeft],
      toward: across ? "to left" : "to bottom",
      span: [50, 100],
      pivot: pivots.inner,
    },
    outer: {
      pane: "cover",
      rect: outside.rect,
      radii: outside.radii,
      toward: across ? "to right" : "to top",
      span: [0, 100],
      pivot: pivots.outer,
    },
  };
}

/**
 * The page as laid out on a screen: a rough picture of it now, or null where
 * it is out of reach, the one the browser draws once it has, with the bars
 * drawn in where they draw, and a copy of the browser's bars to go over the
 * pictures till then, or where they do not.
 */
export interface Picture {
  shot: HTMLCanvasElement | null;
  painted: Promise<Drawn | null> | null;
  bars: HTMLElement | null;
}

/**
 * A rough picture of the page in `frame` as laid out now on a screen `size`
 * css px, shown in `glass` for the knobs `value`, which it is kept by: the
 * same one again while the page, its pictures and the screen stay as they are.
 */
export function roughOf(
  frame: HTMLIFrameElement,
  glass: HTMLElement,
  value: BarsKnobs,
  size: { width: number; height: number },
  color: string,
): HTMLCanvasElement | null {
  const { device, posture, orientation, browser, edgeToEdge } = value;
  return shootPage(frame, glass, size, color, [device, posture, orientation, browser, edgeToEdge].join(" "));
}

/**
 * The page in `frame` as laid out now on a screen `size` css px, shown in
 * `glass` for the knobs `value`, `copy` of it to draw, and its bars as shown.
 */
export function pictureOf(
  frame: HTMLIFrameElement,
  glass: HTMLElement,
  value: BarsKnobs,
  size: { width: number; height: number },
  color: string,
  copy: Element | null,
): Picture {
  const shown = glass.querySelector<HTMLElement>(":scope > .browser");
  const bars = shown ? document.importNode(shown, true) : null;
  // Drawn in the screen's css px, scaled up by the frame's zoom, which the copy leaves out.
  if (bars) bars.style.transform = "";
  const drawn = shown && copy ? copyBars(shown, value, size) : null;
  return {
    shot: roughOf(frame, glass, value, size, color),
    painted: copy ? withBars(paintPage(frame, glass, size, color, copy), drawn).catch(() => null) : null,
    bars,
  };
}

/** Put `drawn` on a screen with `paint`, and once its bars are in it, take their copy off the screen. */
export function paintDrawn(picture: Picture, drawn: Drawn, paint: (shot: HTMLCanvasElement) => void): void {
  paint(drawn.shot);
  // The bars blur and darken with the page now, as pixels of the same screen.
  if (drawn.bars) picture.bars?.remove();
}

/** Pictures of the page as laid out on each screen. */
export interface Pictures {
  open: Picture;
  closed: Picture;
}

/** Where a share `t` of the way from the hinge to the free edge is on a leaf's stage, in percent. */
function onStage(leaf: Panel, t: number): number {
  const [hinge, free] = leaf.span;
  return Math.round((hinge + (free - hinge) * t) * 100) / 100;
}

/** Show a blurrier picture as `fade` has it, faded in along the stage, or whole where all of it shows all the way. */
function blurTo(leaf: Panel, picture: HTMLElement, fade: BlurFade | null): void {
  picture.style.opacity = fade ? "" : "0";
  if (!fade) return;
  const stops = fade.stops.map(([at, share]) => `rgba(0, 0, 0, ${share}) ${onStage(leaf, at)}%`);
  const mask = fade.stops.every(([, share]) => share >= 1) ? "" : `linear-gradient(${leaf.toward}, ${stops.join(", ")})`;
  picture.style.maskImage = mask;
  picture.style.setProperty("-webkit-mask-image", mask);
}

/**
 * A shade as a background: a gradient from the hinge to the free edge
 * through `stops`, each where it is as a share of the way, and how dark, one
 * dark where it has one stop, and none where it darkens nothing.
 */
function shading(toward: string, stops: Shades): string {
  if (stops.every(([, dark]) => dark <= 0)) return "";
  const [[, only] = [0, 0]] = stops;
  if (stops.length === 1) return `rgba(0, 0, 0, ${only})`;
  const list = stops.map(([at, dark]) => `rgba(0, 0, 0, ${dark}) ${Math.round(at * 1e5) / 1e3}%`);
  return `linear-gradient(${toward}, ${list.join(", ")})`;
}

/** Draw a shade as `background` has it, or take its box off the screen where it has none, so nothing is laid out or painted for it. */
function shadeTo(node: HTMLElement, background: string): void {
  node.style.background = background;
  node.style.display = background ? "" : "none";
}

/**
 * Light and blur the page on a screen of the half that turns as the hinge
 * `open` of the way open has it, and darken it toward the turned screen's
 * free edge, seen `free` of the way from the hinge, or not where WebGL2
 * does, null. Its blur is least at the hinge and most at the turned screen's
 * free edge, seen `out` of the way from the hinge to the picture's. Where
 * WebGL2 shades the screen itself, `lit`, no shade is worked out here but
 * the screen's own light, one dark all over. Which
 * of the two draws the page, and why, is noted for the tuning hook to tell.
 */
export function light(panel: Panel, open: number, free: number | null, out: number, lit = false): void {
  if (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) drew(free === null ? "webgl" : "layers", free === null ? BY_WEBGL : panel.why);
  // A hand has set how wide the blur gets since its pictures were made: they are made again, as wide as it asks.
  const widths = blurWidths();
  const same = widths.length === panel.widths.length && widths.every((width, index) => width === panel.widths[index]);
  if (panel.shot && !same) paintLeaf(panel, panel.shot);
  const shades = lit ? null : paneShades(panel.pane, open, out);
  // The screen's own light stays a dark over it, as over the half that stays, so the two meet in the same shade to the last bit.
  shadeTo(panel.shade, shading(panel.toward, shades ? shades.turned : [[0, screenDim(panel.pane, open)]]));
  shadeTo(panel.flat, shades ? shading(panel.toward, shades.flat) : "");
  shadeTo(panel.edge, free === null ? "" : shading(panel.toward, freeShades(open, free)));
  if (panel.pictures.length < 2) return;
  const blurs = paneBlurs(open, out, panel.pane);
  panel.pictures.slice(1).forEach((picture, index) => blurTo(panel, picture, blurs[index] ?? null));
}

/**
 * Light the page on a screen of the half that turns of a foldable with no
 * Wipe, its face turned `degrees` from facing the viewer, as `plainLook` has
 * it: crisp, one dark all over, nothing on the picture lying flat.
 */
export function lightPlain(panel: Panel, degrees: number): void {
  if (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) drew("layers", panel.why);
  const look = plainLook(degrees);
  shadeTo(panel.shade, shading(panel.toward, look.turned));
  shadeTo(panel.flat, "");
  shadeTo(panel.edge, "");
  for (const picture of panel.pictures.slice(1)) blurTo(panel, picture, null);
}

/**
 * Does WebGL2 shade a glued screen itself: where it draws the page and
 * nothing lies on the stage over its canvas. The copy of the browser's bars
 * does till they are in the picture, and gradients shade it with the page
 * till then.
 */
export function litByGl(glued: Glued): boolean {
  return glued.gl !== null && glued.stage.lastElementChild === glued.gl.canvas;
}

/** A screen of a frame's half that turns, a window onto the page lying flat behind it. */
export interface Glued extends Panel {
  /** Dark, over every frame in the render, cut a little past the turned screen's outline, under the case, so no edge of it lets the mat through, and `over` css px short of the open screen's hinge. */
  node: HTMLElement;
  /** The window in it, cut to the turned screen's outline. */
  cut: HTMLElement;
  /** The part that turns as it lies, in its own css px, laid flat where the page is seen, and its corners. */
  picture: HTMLElement;
  size: { width: number; height: number };
  radii: Corners;
  /** How far short of the hinge the screen stops, in its css px, the half that stays going on under it: not at all on the folded screen, whose hinge side is under its case. */
  over: number;
  /** The page drawn by WebGL2, or null where the pictures are laid over each other instead. */
  gl: ScreenGl | null;
}

/**
 * How far short of the hinge the open screen's half that turns stops, the
 * half that stays going on under it that far and a px more, with the same
 * page: in css px of the screen, and in px of the display where those are
 * the bigger, at most 4 times as far. So the edge of the half that turns and
 * of its dark, which is one edge, and the other half's never meet in one px
 * of the display, where the dark would show between the two as a line down
 * the hinge.
 */
export const OVER = 2;

/** `OVER` for a screen drawn `density` display px a css px. */
export function overOf(density: number): number {
  return OVER / Math.min(1, Math.max(0.25, density));
}

/**
 * The page on a side's screen of the half that turns, seen through a frame:
 * a window over `box`, the render's px every frame lies in, dark, and in it
 * the part that turns, in its own css px, the pictures and the browser's bars
 * as the screen lies, the dark of the picture and the shade of the turned
 * screen, all laid flat. The window is cut to the turned screen, so none of
 * its dark shows past the case. The page is drawn by WebGL2 where it can be,
 * `margin` css px past its ends along the hinge, `density` display px a css px.
 */
export function gluedOf(
  side: Face,
  picture: Picture,
  turning: Turning,
  across: boolean,
  box: Rect,
  margin: number,
  density: number,
): Glued {
  const { rect, radii } = turning;
  const whole = screenOf(side);
  const node = placeAt(div(""), box);
  node.style.background = "#000";
  const cut = fill(div(""));
  node.append(cut);
  const flatly = placeAt(div(""), { ...rect, x: 0, y: 0 });
  flatly.style.transformOrigin = "0 0";
  // Cut at the hinge, but not at the ends along it, where the blurs spread the picture into the dark past it.
  flatly.style.overflowX = across ? "clip" : "visible";
  flatly.style.overflowY = across ? "visible" : "clip";
  const stage = placeAt(div(""), { ...whole.rect, x: whole.rect.x - rect.x, y: whole.rect.y - rect.y });
  if (picture.bars) stage.append(picture.bars);
  // Their dark goes over what the blurs spread past the ends too.
  const darkening = () => {
    const node = fill(div(""));
    node.style[across ? "top" : "left"] = "-100%";
    node.style[across ? "height" : "width"] = "300%";
    return node;
  };
  const flat = darkening();
  const shade = darkening();
  const edge = darkening();
  flatly.append(stage, flat, shade, edge);
  cut.append(flatly);
  const glued: Glued = {
    pane: turning.pane,
    node,
    cut,
    picture: flatly,
    size: { width: rect.width, height: rect.height },
    radii,
    over: turning.pane === "inner" ? overOf(density) : 0,
    stage,
    pictures: [],
    shot: null,
    widths: [],
    why: "",
    wipe: true,
    flat,
    shade,
    edge,
    toward: turning.toward,
    span: turning.span,
    width: side.size.width,
    across,
    gl: null,
  };
  const part = { ...rect, x: rect.x - whole.rect.x, y: rect.y - whole.rect.y };
  const place = { pane: turning.pane, across, stage: side.size, part, margin, density };
  glued.gl = screenGl(place, (why, shot) => {
    glued.gl = null;
    glued.why = why;
    if (shot) paintLeaf(glued, shot);
  });
  // Under the bars.
  if (glued.gl) stage.prepend(glued.gl.canvas);
  if (picture.shot) paintGlued(glued, picture.shot);
  void picture.painted?.then((drawn) => {
    if (drawn && glued.node.isConnected) paintDrawn(picture, drawn, (shot) => paintGlued(glued, shot));
  });
  return glued;
}

/** Put `shot` on a glued screen: drawn by WebGL2, which hands it to the pictures laid over each other where it cannot. */
export function paintGlued(glued: Glued, shot: HTMLCanvasElement): void {
  if (glued.gl) glued.gl.paint(shot);
  else paintLeaf(glued, shot);
}
