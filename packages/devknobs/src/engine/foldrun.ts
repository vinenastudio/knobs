import type { PostureValue } from "../types";
import { bezelUrl, decodeFoldShots, endFoldShots, type FoldPictures, foldShots, foldShotsDue } from "./bezels";
import { deviceOf, formOf } from "./devices";
import {
  type FoldFrame,
  foldFrame,
  type FoldLayout,
  foldLayout,
  foldWarm,
  HAND_OVER,
  handOver,
  type Hinge,
  HINGE_STEP,
  hingeDue,
  hingeAfter,
  hingeLinear,
  hingeStep,
  hingeStill,
  openOf,
  type Point,
  RIM,
  roundedPath,
  screenDim,
  seenAt,
  seenShare,
  SHOTS_FADE,
  type Stretch,
  stretchCss,
  UNSTRETCHED,
  shotsDrift,
} from "./fold";
import { flipFace, flipPicture, flipRect, type Room } from "./foldflip";
import { BLEED, pick, pose, type Shots, shotsOf } from "./foldframes";
import {
  ANTENNA,
  lipped,
  mat4Point,
  type Outline,
  outlineClip,
  outlineOf,
  outlineWithin,
  type Slab,
  slabAt,
  slabMatrix,
  slabPoint,
  slabWalls,
  type Vec3,
  type Wall,
  WALL_OVERLAP,
  wallLight,
  wallShine,
} from "./foldslab";
import {
  type Face,
  div,
  fill,
  light,
  lightPlain,
  paintDrawn,
  paintGlued,
  paintLeaf,
  type Panel,
  type Picture,
  type Pictures,
  pictureOf,
  placeAt,
  roughOf,
  round,
  screenOf,
  type Turning,
  turningOf,
} from "./foldpage";
import { backColor, finds, hingeMoved, installTune, tuneLive, watchTune } from "./foldtune";
import type { Mock, Rect } from "./mock";
import { corners, drawMock, UNDER } from "./mockdraw";
import { type Corners, lerp } from "./morph";
import { copyPage, forgetShots } from "./pageshot";
import { coverTo, darken, type TurnScene } from "./turnrun";
import type { ViewportValue } from "./width";

/**
 * Folds a foldable open or shut in view, as the phone does. The frame's own device stays live and sharp: open, as the half
 * of it that stays, and shut, for the last of the way there. A copy of the
 * body of the half that turns turns about the hinge on a layer over it, and
 * its screen is a window onto a picture of the page that lies flat, as
 * Apple's does: the picture is cut to where the turned screen is seen, dark
 * past its edge, blurred a few ever softer ways over the part the wipe
 * reaches, and the turned screen's shade goes over it. The hinge sets how
 * far it has turned and how the screens are lit and blurred: it goes at one
 * speed, start to end, a whole fold in `FOLD_TIME` ms, and through its spring
 * only while a hand holds it. Close
 * to shut and to open the copy fades into the device. Each frame changes only
 * transforms, the window's outline, gradients, masks and opacities. What it
 * needs of the frame comes in a `FoldScene`, so it holds no node of its own.
 *
 * A fold the knobs start waits at rest where it starts, the device shown as
 * it is drawn, till the pictures of the page as the browser draws it are in,
 * and the Duo's frames where it draws them, or `FOLD_WAIT` ms at most: its
 * hinge moves from the next frame, so what turns is sharp from the first. A
 * hand on the hinge ends the wait, and a fold back meanwhile lands where it
 * started. One a hand starts does not wait, as it stays till the hand moves.
 *
 * A fold of the Duo in its bezels decodes the Duo's fold frames round the
 * hinge's angle as it goes, and once the first are in draws the half that
 * turns as the frame nearest that angle instead, rendered from Apple's model,
 * exactly as it was rendered, never warped, and its screen, by that frame's
 * own corners, a window onto the page lying flat, as Apple projects it: its
 * picture, blurs and shades stay still, and the window is dark where it
 * reaches past them. The case of the half that stays is drawn from the same
 * render, over the device's own, whose live page shows through it, so both
 * halves meet at the hinge in the same size and shade. It fades in over the
 * device's bezel picture as the hinge leaves an end, and once the hinge is
 * still at an end the whole render fades out to the device as it is drawn at
 * rest. All of it, the device under it too, is drawn at the angle of the
 * frame shown, not the hinge's, so the whole changes as one picture, a frame
 * at a time, and nothing is written between two. Till the frames are in, or
 * where one fails, it turns the copies. Those a fold from the end it lands
 * at starts with stay decoded while the Duo is shown at rest in its bezels,
 * and all are let go of once it is not.
 */

/** What a foldable folding asks of the frame, as it starts. */
export interface FoldScene extends TurnScene {
  /** Put the layer the fold is drawn on over the device, under the readout. */
  place(layer: HTMLElement): void;
  /** The body drawn around the screen for the knobs. */
  body(value: ViewportValue): Mock | null;
  /** Where the screen would be drawn for the knobs, in the letterbox. */
  screenFor(value: ViewportValue): Rect | null;
}

/** A copy of one side of the half that turns, and the window onto the page its screen is. */
interface Leaf extends Panel {
  /** The copy of the body, turned. */
  node: HTMLElement;
  /** Its screen, dark where the window does not reach. */
  screen: HTMLElement;
  /** The part of the screen that turns, as it lies flat, cut to where the turned one is seen. */
  window: HTMLElement;
  /** The dark in it, under the pictures. */
  dark: HTMLElement;
  /** The dark its ends along the hinge go toward as the half stands. */
  rim: HTMLElement;
  /** The shade's layer, turned with the body over the window. */
  veil: HTMLElement;
  /** The part that turns and its corners, and the point it turns about, in the body's css px. */
  rect: Rect;
  radii: Corners;
  pivot: Point;
}

/** The side wall of the half that turns, drawn onto one 2D canvas under both faces. */
interface WallCanvas {
  canvas: HTMLCanvasElement;
  pen: CanvasRenderingContext2D | null;
  box: Rect;
  density: number;
  /** The Duo's fixed wall pieces, or null where the solid's outline interpolates with the hinge. */
  fixed: Wall[] | null;
  finish: Finish;
}

/** How far past a body's straight sides and free edge its cut goes, in css px, for its buttons, which stand out of it no more. */
const BUTTON_ROOM = 6;

/** The outlines of the half that turns' two faces: the open screen's half, `inner`, and the folded body, `outer`. */
interface Outlines {
  inner: Outline;
  outer: Outline;
}

/** The half that turns as the copies of its two sides, and the side wall between them, under both, round the faces' outlines. */
interface Copies {
  inner: Leaf;
  outer: Leaf;
  walls: HTMLElement;
  wall: WallCanvas;
  outlines: Outlines;
  /** Does it run Apple's Wipe, as the iPhone Duo does, or turn its page with it, crisp? */
  wipe: boolean;
}

/** What a foldable's device says of how its half that turns looks: does it run Apple's Wipe, and its frame's metal. */
interface Finish {
  wipe: boolean;
  metal: readonly [number, number, number];
}

/**
 * The layer a fold is drawn on, the fold's place on it, and the half that
 * turns, as copies or as frames. Nothing marks the hinge on either half.
 */
interface Layer {
  layer: HTMLElement;
  place: HTMLElement;
  turning: Copies | Shots;
}

/**
 * The frame's own device as it is drawn: in which posture, where its corner
 * is in the letterbox and how it is transformed at rest, and its scale there.
 */
interface Unit {
  posture: PostureValue;
  corner: { x: number; y: number };
  rest: string;
  base: number;
}

/** A fold on its way: its hinge and where it goes, the knobs of each posture, and what draws them. */
interface Going {
  scene: FoldScene;
  layout: FoldLayout;
  hinge: Hinge;
  /**
   * Its sides and pictures of the page, is it the Duo's, and does it wait
   * for the Duo's frames to take over from the copies?
   */
  faces: { open: Face; closed: Face };
  pictures: Pictures;
  duo: boolean;
  waiting: boolean;
  /** How its device says the half that turns looks. */
  finish: Finish;
  /** How far open the fold is drawn: between the hinge's last step and its next, by the time between. */
  open: number;
  target: number;
  /** Does a hand hold the hinge, and the posture the knobs hold, which it lands in let go between the ends? */
  held: boolean;
  home: PostureValue;
  /** Does the hinge go where a hand sent it, not where the knobs did? */
  hand: boolean;
  values: Record<PostureValue, ViewportValue>;
  frame: number;
  /** When the hinge began to step, or last changed hands, how long since, and how many steps it has taken since. */
  begin: number | null;
  elapsed: number;
  steps: number;
  /**
   * Does it wait at rest where it starts before its hinge moves: since when,
   * once a frame has come, and are the pictures of the page as the browser
   * draws it in? Null once it goes, and where a hand started it.
   */
  wait: { since: number | null; painted: boolean } | null;
  parts: Layer;
  unit: Unit;
  /** The letterbox where the fold is laid out turned half round, as `foldflip` has it, else null. */
  flip: Room | null;
  /**
   * How many times the fold was drawn since the frame's own device was last
   * drawn open in the middle of it, while the open screen's picture is still
   * to be looked at again. Null otherwise.
   */
  fresh: number | null;
  /**
   * Under the frames, how far the still half's rendered case has faded in
   * over the device's bezel picture since the hinge left an end, and how far
   * the whole render has faded out to the device since it got still at one,
   * 0 to 1 each.
   */
  still: number;
  out: number;
  /** Under the frames, the frame's angle, the fades and the posture the fold was last drawn by, so it is not again till one changes. */
  drawn: string;
  draw: (value: ViewportValue) => void;
}

let fold: Going | null = null;
/** The knobs the readout should show while a fold temporarily draws another posture for compositing. */
let readoutValue: ViewportValue | null = null;

/** The knobs the top readout should reflect while a fold is running, or null at rest. */
export function foldLabel(): ViewportValue | null {
  return readoutValue ?? (fold ? fold.values[fold.home] : null);
}

/** Why the page is laid over itself in layers on the copies of the half that turns: the Duo's frames are not in, or it is no fold of theirs. */
const COPIES_WAIT = "the Duo's fold frames are not in yet, so copies of the half turn, and WebGL2 draws only under the frames";
const COPIES_ONLY = "only the Duo in its bezels folds as frames, which WebGL2 draws under, and this fold turns copies of the half";

/** What wants to know once a fold is over. */
const watchers = new Set<() => void>();

/** What wants to know where the hinge is drawn each time it is, and whether a hand sent it there. */
const hinges = new Set<(open: number, hand: boolean) => void>();

/** The foldable the frame shows, and the knobs it is drawn by. */
export interface Shown {
  scene: FoldScene;
  value: ViewportValue;
}

/** The foldable the frame shows at rest, or null where it shows none: asked of the frame, which says how here. */
let shown: (() => Shown | null) | null = null;

/** The frame says how to ask it for the foldable it shows, for the tuning hook. */
export function foldableShown(source: (() => Shown | null) | null): void {
  shown = source;
}

/** How far open the hinge is drawn, 0 shut to 1 open: of the fold on its way, else as the foldable rests. Null with none up. */
function hingeOpen(): number | null {
  if (fold) return fold.open;
  const rest = shown?.();
  return rest ? openOf(rest.value.posture) : null;
}

/**
 * The pictures of the page on the screen that shows now, as the browser
 * draws it and then the rough one: those of the fold on its way, of the side
 * that faces the viewer, the open screen while the hinge is more than half
 * open, or, at rest, taken now as a fold would. Else why there is none.
 */
async function pagePictures(): Promise<HTMLCanvasElement[] | string> {
  const going = fold;
  const rest = going ? null : shown?.();
  let picture: Picture;
  if (going) picture = going.pictures[going.open > 0.5 ? "open" : "closed"];
  else if (rest) {
    const { scene, value } = rest;
    const { size } = sideOf(scene, value, scene.screenRect());
    picture = pictureOf(scene.frame, scene.glass, value, size, scene.background(), copyPage(scene.frame));
  } else return "no foldable is up";
  const drawn = await picture.painted;
  const found = [drawn?.shot, picture.shot].filter((canvas): canvas is HTMLCanvasElement => canvas != null);
  return found.length > 0 ? found : "the page is out of reach, so there is no picture of it";
}

// A number of the fold's look set by hand shows at once, on a hinge that rests between its ends too.
if (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) {
  installTune();
  tuneLive({ open: hingeOpen, pictures: pagePictures });
  watchTune(() => {
    if (!fold) return;
    fold.drawn = "";
    show(fold);
  });
}

/** Is a foldable folding? */
export function folding(): boolean {
  return fold !== null;
}

function sideOf(scene: FoldScene, value: ViewportValue, screen: Rect): Face {
  const body = scene.body(value);
  const href = body?.image ? bezelUrl(body.image.file) : null;
  const width = typeof value.width === "number" ? value.width : screen.width;
  const height = typeof value.height === "number" ? value.height : screen.height;
  return { body, href, size: { width, height }, screen };
}

/**
 * A copy of a side's body around its screen, in the screen's css px, as the
 * frame draws it, its screen dark, and the window onto the page, `picture`,
 * that the part of it that turns is: the pictures laid as the screen lies,
 * the browser's `bars` over them, the dark over the picture, then over the
 * window, turned with the body, the dark of the turned screen.
 */
function leafOf(side: Face, picture: Picture, turning: Turning, across: boolean, wipe: boolean): Leaf {
  const { body, size, href } = side;
  const node = div("face");
  node.style.width = `${body?.width ?? size.width}px`;
  node.style.height = `${body?.height ?? size.height}px`;
  const { rect: whole, radii } = screenOf(side);
  const { rect } = turning;
  const screen = placeAt(div(""), whole);
  screen.style.background = "#000";
  screen.style.borderRadius = round(radii);
  if (href) screen.style.boxShadow = `0 0 0 ${UNDER}px #000`;
  const drawing = body ? drawMock(body, size, href) : null;
  if (drawing) {
    drawing.style.width = "100%";
    drawing.style.height = "100%";
  }
  const opening = placeAt(div(""), rect);
  const dark = div("");
  dark.style.position = "absolute";
  dark.style.inset = wipe ? "-100%" : "0";
  dark.style.background = "#000";
  // Rounded as the screen is, so the pictures, the bars and the rim are too.
  const stage = placeAt(div(""), { ...whole, x: whole.x - rect.x, y: whole.y - rect.y });
  stage.style.borderRadius = round(radii);
  stage.style.overflow = "hidden";
  if (picture.bars) stage.append(picture.bars);
  const rim = fill(div(""));
  const edge = `transparent ${RIM * 100}%, transparent ${(1 - RIM) * 100}%`;
  rim.style.background = `linear-gradient(${across ? "to bottom" : "to right"}, #000, ${edge}, #000)`;
  stage.append(rim);
  const flat = fill(div(""));
  opening.append(dark, stage, flat);
  const veil = div("face");
  veil.style.width = node.style.width;
  veil.style.height = node.style.height;
  const shade = placeAt(div(""), rect);
  shade.style.borderRadius = round(turning.radii);
  // Turned with it, so its free edge's dark is at the turned screen's.
  const freeEdge = placeAt(div(""), rect);
  freeEdge.style.borderRadius = round(turning.radii);
  veil.append(shade, freeEdge);
  // With no Wipe the page turns with the body, inside it, under its drawing, so the cameras and the rim of the opening stay over the screen all the way.
  node.append(screen, ...(wipe ? [] : [opening, veil]), ...(drawing ? [drawing] : []));
  const leaf: Leaf = {
    pane: turning.pane,
    node,
    screen,
    window: opening,
    dark,
    stage,
    pictures: [],
    shot: null,
    widths: [],
    why: "",
    wipe,
    rim,
    flat,
    veil,
    shade,
    edge: freeEdge,
    toward: turning.toward,
    span: turning.span,
    rect,
    radii: turning.radii,
    pivot: turning.pivot,
    width: size.width,
    across,
  };
  if (picture.shot) paintLeaf(leaf, picture.shot);
  // The page as the browser draws it, once it has, over the rough one.
  void picture.painted?.then((drawn) => {
    if (drawn && leaf.node.isConnected) paintDrawn(picture, drawn, (shot) => paintLeaf(leaf, shot));
  });
  return leaf;
}

/** A side's body as the copy of it is cut, its buttons left out, and its corners: the screen's where none is drawn. */
function shellOf(side: Face): { rect: Rect; radii: Corners } {
  const { body } = side;
  return body ? { rect: body.body, radii: corners(body.bodyRadius) } : screenOf(side);
}

/** The outlines of the two faces of the half that turns, each in its own css px from the point it turns about. */
function outlinesOf(layout: FoldLayout, open: Face, closed: Face): Outlines {
  const { across, pivots } = layout;
  const inside = shellOf(open);
  const outside = shellOf(closed);
  return {
    inner: outlineOf(inside.rect, inside.radii, pivots.inner, across, "inner"),
    outer: outlineOf(outside.rect, outside.radii, pivots.outer, across, "outer"),
  };
}

/** A frame's metal where a device does not say: graphite. */
const METAL: readonly [number, number, number] = [72, 72, 78];

/** Largest canvas dimension for the projected side wall, in device px. */
const WALL_MAX_PX = 2048;

/** Padding around the projected wall bounds, in css px. */
const WALL_PAD = 16;

function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function rgbLit(tone: readonly [number, number, number], by: number, lit: number): string {
  const c = (value: number) => Math.max(0, Math.min(255, Math.round(value * by * lit)));
  return `rgb(${c(tone[0])}, ${c(tone[1])}, ${c(tone[2])})`;
}

/** Bounding box in `place`'s css px that covers the turning wall across all angles 0..180. */
function wallBounds(layout: FoldLayout, outlines: Outlines): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const half = layout.thickness / 2;
  const corners: [number, number][] = [];
  for (const outline of [outlines.inner, outlines.outer]) {
    corners.push([0, outline.from], [0, outline.to], [outline.reach, outline.from], [outline.reach, outline.to]);
  }
  for (const degrees of [0, 30, 60, 90, 120, 150, 180]) {
    const matrix = slabMatrix(layout, degrees);
    for (const pair of corners) {
      for (const z of [half, -half]) {
        const pt = mat4Point(matrix, slabPoint(pair, z, layout.across));
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: Math.max(1, layout.open.width), height: Math.max(1, layout.open.height) };
  return {
    x: Math.floor(minX - WALL_PAD),
    y: Math.floor(minY - WALL_PAD),
    width: Math.max(1, Math.ceil(maxX - minX + 2 * WALL_PAD)),
    height: Math.max(1, Math.ceil(maxY - minY + 2 * WALL_PAD)),
  };
}

/**
 * The side wall of the half that turns, drawn onto a single 2D canvas under
 * both faces instead of 140 3D-filtered DOM layers, so Chromium's compositor
 * never allocates per-strip filter render passes or drops tiles mid-fold.
 */
function wallsOf(layout: FoldLayout, outlines: Outlines, finish: Finish): { walls: HTMLElement; wall: WallCanvas } {
  const { across, thickness } = layout;
  const walls = div("");
  walls.style.position = "absolute";
  walls.style.left = "0";
  walls.style.top = "0";
  // Under the copies of both faces, so the rim of each lies over the wall where they meet.
  walls.style.zIndex = "-1";
  const box = wallBounds(layout, outlines);
  const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1;
  const density = Math.min(2, Math.max(1, dpr), WALL_MAX_PX / Math.max(1, box.width, box.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box.width * density));
  canvas.height = Math.max(1, Math.round(box.height * density));
  placeAt(canvas, box);
  canvas.style.display = "block";
  walls.append(canvas);
  const raw = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  const pen = raw && typeof raw.moveTo === "function" && typeof raw.createLinearGradient === "function" ? raw : null;
  // The Duo's wall stays round the outline inside both its faces, its metal plain satin, as Apple's case is drawn.
  const duo = finish.wipe ? outlineWithin(outlines.inner, outlines.outer) : null;
  const fixed = duo
    ? slabWalls(duo, duo, thickness, across).filter((piece) => piece.width - 2 * WALL_OVERLAP >= 1e-6)
    : null;
  return { walls, wall: { canvas, pen, box, density, fixed, finish } };
}

/** Metallic or satin gradient across a wall strip's thickness, lit by `lit`. */
function wallFill(
  pen: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  height: number,
  tone: readonly [number, number, number],
  lit: number,
  satin: boolean,
): CanvasGradient | string {
  const span = Math.hypot(x1 - x0, y1 - y0);
  if (!(span > 0.05) || !Number.isFinite(span)) return satin ? rgbLit([50, 51, 56], 1, lit) : rgbLit(tone, 1, lit);
  const grad = pen.createLinearGradient(x0, y0, x1, y1);
  const at = (px: number) => Math.max(0, Math.min(0.49, px / Math.max(1, height)));
  if (satin) {
    const r0 = at(0.8);
    const r1 = at(2.2);
    grad.addColorStop(0, rgbLit([122, 122, 130], 1, lit));
    grad.addColorStop(r0, rgbLit([76, 76, 83], 1, lit));
    grad.addColorStop(r1, rgbLit([44, 45, 49], 1, lit));
    grad.addColorStop(0.4, rgbLit([54, 55, 60], 1, lit));
    grad.addColorStop(0.62, rgbLit([48, 49, 54], 1, lit));
    grad.addColorStop(1 - r1, rgbLit([44, 45, 49], 1, lit));
    grad.addColorStop(1 - r0, rgbLit([76, 76, 83], 1, lit));
    grad.addColorStop(1, rgbLit([122, 122, 130], 1, lit));
    return grad;
  }
  const p0 = at(0.5);
  const p1 = at(1.1);
  const p2 = at(2);
  grad.addColorStop(0, rgbLit(tone, 1.9, lit));
  grad.addColorStop(p0, rgbLit(tone, 1.25, lit));
  grad.addColorStop(p1, rgbLit(tone, 0.5, lit));
  grad.addColorStop(p2, rgbLit(tone, 1.05, lit));
  grad.addColorStop(0.24, rgbLit(tone, 0.92, lit));
  grad.addColorStop(0.44, rgbLit(tone, 1.12, lit));
  grad.addColorStop(0.58, rgbLit(tone, 1.02, lit));
  grad.addColorStop(0.78, rgbLit(tone, 0.86, lit));
  grad.addColorStop(1 - p2, rgbLit(tone, 1.05, lit));
  grad.addColorStop(1 - p1, rgbLit(tone, 0.5, lit));
  grad.addColorStop(1 - p0, rgbLit(tone, 1.25, lit));
  grad.addColorStop(1, rgbLit(tone, 1.9, lit));
  return grad;
}

/**
 * The copies of the half that turns: its inside, the open screen's half,
 * `inner`, and its outside, the folded body, `outer`, each with the window its
 * screen is, and the side wall between them. The inside's body goes a px past
 * the hinge and its window does not, so its screen's dark stops a px short of
 * the hinge: none of it shows past the window, as a line down the hinge. Each
 * body is cut to its outline, its buttons left out, so it ends where the wall
 * does. Where the page turns with the half, not `finish.wipe`, each window
 * turns with its body about the same point.
 */
function copiesOf(layout: FoldLayout, open: Face, closed: Face, pictures: Pictures, finish: Finish): Copies {
  const { across, pivots } = layout;
  const sides = turningOf(layout, open, closed);
  const inner = leafOf(open, pictures.open, sides.inner, across, finish.wipe);
  const outer = leafOf(closed, pictures.closed, sides.outer, across, finish.wipe);
  const outlines = outlinesOf(layout, open, closed);
  const { walls, wall } = wallsOf(layout, outlines, finish);
  // The Duo's copies stand in for its frames, cut at the hinge only, as Apple's case is drawn; the others are cut to the solid's outline as they turn.
  inner.node.style.clipPath = finish.wipe ? layout.clip : outlineClip(outlines.inner, pivots.inner, across, "inner", 1, undefined, BUTTON_ROOM);
  inner.veil.style.clipPath = layout.clip;
  for (const node of [inner.node, inner.veil]) node.style.transformOrigin = layout.origins.inner;
  if (!finish.wipe) outer.node.style.clipPath = outlineClip(outlines.outer, pivots.outer, across, "outer", 1, undefined, BUTTON_ROOM);
  // With no Wipe each window and veil lie inside their body, where it is, and turn with it.
  for (const node of finish.wipe ? [outer.node, outer.window, outer.veil] : [outer.node]) {
    node.style.left = `${layout.shut.x + (node === outer.window ? sides.outer.rect.x : 0)}px`;
    node.style.top = `${layout.shut.y + (node === outer.window ? sides.outer.rect.y : 0)}px`;
  }
  outer.node.style.transformOrigin = layout.origins.outer;
  outer.veil.style.transformOrigin = layout.origins.outer;
  if (!finish.wipe) {
    for (const leaf of [inner, outer]) leaf.window.style.clipPath = `path("${roundedPath({ ...leaf.rect, x: 0, y: 0 }, leaf.radii, (point) => point)}")`;
  }
  const { rect: whole } = screenOf(open);
  const pad = UNDER + 4;
  const short = (value: number) => Math.round((value + 1) * 100) / 100;
  inner.screen.style.clipPath = layout.across
    ? `inset(${-pad}px ${short(whole.x + whole.width - layout.hinge)}px ${-pad}px ${-pad}px)`
    : `inset(${short(layout.hinge - whole.y)}px ${-pad}px ${-pad}px ${-pad}px)`;
  return { inner, outer, walls, wall, outlines, wipe: finish.wipe };
}

/**
 * Put the half that turns over the frame's own device, as the fold's frames
 * where `found` has them, else as copies.
 */
function build(
  scene: FoldScene,
  layout: FoldLayout,
  open: Face,
  closed: Face,
  pictures: Pictures,
  found: FoldPictures | null,
  flip: Room | null,
  finish: Finish,
): Layer {
  const layer = div("fold");
  // Turned back about the letterbox's middle.
  if (flip) layer.style.transform = "rotate(180deg)";
  const place = div("");
  let turning: Copies | Shots;
  const shots = found && shotsOf(layout, open, closed, pictures, found);
  if (shots) {
    place.append(shots.model);
    turning = shots;
  } else {
    const copies = copiesOf(layout, open, closed, pictures, finish);
    const { inner, outer, walls } = copies;
    if (copies.wipe) place.append(inner.node, inner.window, inner.veil, outer.node, outer.window, outer.veil, walls);
    else place.append(inner.node, outer.node, walls);
    turning = copies;
  }
  layer.append(place);
  scene.place(layer);
  return { layer, place, turning };
}

/** Where the frame's own device is, now that it is drawn `posture`. */
function measure(scene: FoldScene, posture: PostureValue): Unit {
  const box = scene.letterbox.getBoundingClientRect();
  const rect = scene.unit.getBoundingClientRect();
  const rest = scene.unit.style.transform;
  const base = Number(/scale\(([\d.e-]+)\)/.exec(rest)?.[1] ?? 1);
  return { posture, corner: { x: rect.left - box.left, y: rect.top - box.top }, rest, base };
}

/** Draw the frame's own device in a posture, in the middle of a fold, which holds any draw off otherwise. */
function redraw(going: Going, posture: PostureValue): void {
  readoutValue = going.values[going.home];
  fold = null;
  try {
    going.draw(going.values[posture]);
  } finally {
    fold = going;
    readoutValue = null;
  }
  going.unit = measure(going.scene, posture);
  // The folded body is the frame's own only for the last of the way shut, where its picture has all but gone.
  going.fresh = posture === "open" ? 0 : null;
}

/**
 * After how many draws of the fold the open screen's picture is looked at
 * again, counted from the one that drew the frame's own device open: the
 * second, by when the page has heard of its new size, and once more later,
 * for what it had to load for it. Both come before the open screen's half
 * shows, a quarter of a second into an unfold.
 */
const RETAKES = [2, 10];

/**
 * The frame's own device is drawn open in the middle of a fold, so the page
 * lays itself out for the open screen for real now. The picture of that
 * layout a fold starts with was taken ahead in one task, the frame drawn
 * that way a moment, unseen: the page's scripts had not heard of the size
 * yet, and whatever they set for it, a picture picked for it too, was still
 * as the folded screen had it. So it is taken again here where the page has
 * changed since, and put on the half that turns, which then meets the live
 * half at the hinge. A page that stays as it was costs a look, not a picture.
 */
function retake(going: Going): void {
  const { fresh } = going;
  if (fresh === null) return;
  going.fresh = fresh >= Math.max(...RETAKES) ? null : fresh + 1;
  if (!RETAKES.includes(fresh)) return;
  const { scene, values } = going;
  const { size } = going.faces.open;
  const color = scene.background();
  const last = going.pictures.open;
  const rough = roughOf(scene.frame, scene.glass, values.open, size, color);
  // The same rough picture again: the page is as the picture has it.
  if ((going.flip && rough ? flipPicture({ shot: rough, painted: null, bars: null }, size).shot : rough) === last.shot) return;
  const taken = pictureOf(scene.frame, scene.glass, values.open, size, color, copyPage(scene.frame));
  const next = going.flip ? flipPicture(taken, size) : taken;
  going.pictures = { ...going.pictures, open: next };
  const put = (shot: HTMLCanvasElement) => {
    if (fold !== going || going.pictures.open !== next) return;
    const { turning } = going.parts;
    if ("model" in turning) paintGlued(turning.inner, shot);
    else paintLeaf(turning.inner, shot);
  };
  // Only once the browser has drawn it, so a sharp picture never gives way to a rough one, but where it will not.
  const roughly = () => {
    if (next.shot) put(next.shot);
  };
  if (!next.painted) roughly();
  else {
    void next.painted.then((drawn) => {
      if (drawn) paintDrawn(next, drawn, put);
      else roughly();
    });
  }
}

/**
 * Draw the frame's own device the way it should be with the hinge drawn
 * `open` of the way open: open, but for the last of the way to shut, where
 * the folded body hides the rest of it.
 */
function sync(going: Going, open: number): void {
  const posture: PostureValue = open <= HAND_OVER ? "closed" : "open";
  if (going.unit.posture !== posture) redraw(going, posture);
}

/**
 * Show a copy of a side of the half that turns as it stands, turned with
 * `transform` as `frame` has it, lit and blurred as the hinge `open` of the
 * way open has it, its screen `shown` of the way over the frame's own. With
 * no Wipe its page turns with it, crisp, and it is stretched onto the
 * solid's outline and cut to it as `fit` has it; the Duo's is neither.
 */
function stand(
  leaf: Leaf,
  layout: FoldLayout,
  frame: FoldFrame,
  transform: string | null,
  open: number,
  shown: number,
  stretch: Stretch | null,
): void {
  const parts = [leaf.node, leaf.window, leaf.veil];
  for (const part of parts) part.style.visibility = transform ? "" : "hidden";
  if (!transform) return;
  const { rect, pivot } = leaf;
  const { across, depth, thickness, onFace } = layout;
  // Its window and veil are inside the body with no Wipe, so they turn with it.
  // Each body's outline clip stays static once built: mutating a polygon clip-path
  // per frame on a 3D perspective layer drops Chromium GPU compositor tiles, and
  // stretching the static clip aligns its straight edges and free edge with the slab.
  leaf.node.style.transform = stretch ? `${transform} ${stretchCss(stretch, across)}` : transform;
  if (leaf.wipe) leaf.veil.style.transform = transform;
  // Its dark, magenta where a hand looks for what draws a line.
  const back = typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE ? backColor() : "#000";
  leaf.screen.style.background = back;
  leaf.dark.style.background = back;
  if (!leaf.wipe) {
    leaf.rim.style.opacity = "0";
    lightPlain(leaf, frame.degrees);
  } else {
    // The window shows the flat picture only where the turned screen is seen, its corners as round.
    const path = roundedPath(rect, leaf.radii, (point) => {
      const seen = seenAt(point, pivot, frame.degrees, across, depth, thickness, UNSTRETCHED, onFace);
      return { x: seen.x - rect.x, y: seen.y - rect.y };
    });
    leaf.window.style.clipPath = `path("${path}")`;
    leaf.rim.style.opacity = String(frame.lift);
    // Its free edge's dark turns with it, but its blur is of the picture lying flat, as far out as it is seen.
    light(leaf, open, 1, seenShare(rect, pivot, frame.degrees, across, depth, thickness, UNSTRETCHED, onFace));
  }
  // Its body stays whole, so nothing behind the device shows through it.
  // With no Wipe, `window` already paints an opaque screen backing; fading `screen` behind it double-darkens the handover.
  const fade = shown < 1 ? String(shown) : "";
  leaf.screen.style.opacity = !leaf.wipe && shown < 1 ? "0" : fade;
  leaf.window.style.opacity = fade;
  leaf.veil.style.opacity = fade;
}

/**
 * Draw the side wall of the half that turns onto its single 2D canvas with the
 * hinge `open` of the way open, round the solid's outline `slab` has then:
 * each front-facing piece lit as it faces now, its glint rolled across it,
 * laid out turned half round where `over`. None of it shows lying flat.
 */
function raise(copies: Copies, layout: FoldLayout, open: number, over: boolean, slab: Slab | null): void {
  const flat = open <= 0 || open >= 1;
  copies.walls.style.visibility = flat ? "hidden" : "";
  if (flat) return;
  const { pen, box, density, fixed, finish } = copies.wall;
  if (!pen) return;
  const degrees = 180 * (1 - open);
  const laid = slab ? slabWalls(slab.outline, slab.outline, layout.thickness, layout.across) : (fixed ?? []);
  const matrix = slabMatrix(layout, degrees);
  pen.setTransform(density, 0, 0, density, -box.x * density, -box.y * density);
  pen.clearRect(box.x, box.y, box.width, box.height);
  const rim = degrees < 90 ? "inner" : "outer";
  laid.forEach((piece, index) => {
    const drawn = slab ? lipped(piece, 1, rim) : piece;
    if (drawn.width <= 1e-6 || drawn.height <= 1e-6) return;
    const p0 = drawn.origin;
    const p1 = add3(p0, drawn.along);
    const q1 = add3(p1, drawn.down);
    const q0 = add3(p0, drawn.down);
    const a = mat4Point(matrix, p0);
    const b = mat4Point(matrix, p1);
    const c = mat4Point(matrix, q1);
    const d = mat4Point(matrix, q0);
    if (![a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y].every(Number.isFinite)) return;
    // Front-facing check matching css `backface-visibility: hidden` (positive shoelace area).
    const area = a.x * b.y - b.x * a.y + b.x * c.y - c.x * b.y + c.x * d.y - d.x * c.y + d.x * a.y - a.x * d.y;
    if (area <= 0) return;
    const lit = wallLight(layout, piece, degrees, over);
    const mx0 = (a.x + b.x) / 2;
    const my0 = (a.y + b.y) / 2;
    const mx1 = (d.x + c.x) / 2;
    const my1 = (d.y + c.y) / 2;
    pen.beginPath();
    pen.moveTo(a.x, a.y);
    pen.lineTo(b.x, b.y);
    pen.lineTo(c.x, c.y);
    pen.lineTo(d.x, d.y);
    pen.closePath();
    pen.fillStyle = wallFill(pen, mx0, my0, mx1, my1, drawn.height, finish.metal, lit, !slab);
    pen.fill();
    if (!slab) return;
    if (ANTENNA.includes(index)) {
      const half = Math.min(0.45, 0.8 / Math.max(1, drawn.width));
      const t0 = 0.5 - half;
      const t1 = 0.5 + half;
      const mix = (u: Point, v: Point, t: number): Point => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
      const a0 = mix(a, b, t0);
      const a1 = mix(a, b, t1);
      const d1 = mix(d, c, t1);
      const d0 = mix(d, c, t0);
      pen.beginPath();
      pen.moveTo(a0.x, a0.y);
      pen.lineTo(a1.x, a1.y);
      pen.lineTo(d1.x, d1.y);
      pen.lineTo(d0.x, d0.y);
      pen.closePath();
      const tone = finish.metal;
      const ch = (value: number) => Math.max(0, Math.min(255, Math.round(value * 0.55 * lit)));
      pen.fillStyle = `rgba(${ch(tone[0])}, ${ch(tone[1])}, ${ch(tone[2])}, 0.92)`;
      pen.fill();
    }
    const shine = wallShine(layout, piece, degrees, over);
    if (shine.strength >= 0.01 && Math.hypot(mx1 - mx0, my1 - my0) > 0.05) {
      const spread = 0.16;
      const s0 = Math.max(0, Math.min(1, shine.at - spread));
      const s1 = Math.max(0, Math.min(1, shine.at));
      const s2 = Math.max(0, Math.min(1, shine.at + spread));
      const bright = Math.round(shine.strength * 0.6 * 1000) / 1000;
      const glint = pen.createLinearGradient(mx0, my0, mx1, my1);
      glint.addColorStop(s0, "rgba(255, 255, 255, 0)");
      glint.addColorStop(s1, `rgba(255, 255, 255, ${bright})`);
      glint.addColorStop(s2, "rgba(255, 255, 255, 0)");
      pen.beginPath();
      pen.moveTo(a.x, a.y);
      pen.lineTo(b.x, b.y);
      pen.lineTo(c.x, c.y);
      pen.lineTo(d.x, d.y);
      pen.closePath();
      pen.fillStyle = glint;
      pen.fill();
    }
  });
}

/** Which way the hinge goes along the frames: toward shut, 1, toward open, -1, or neither, 0. */
function towardOf(going: Going): number {
  return Math.sign(going.open - going.target);
}

/** Draw the fold with the hinge where it has got to, under the frames at the angle of the one shown. */
function show(going: Going): void {
  if (going.duo) decodeFoldShots(going.open, towardOf(going));
  const found = going.waiting ? foldShots() : null;
  // The frames came in as it folds: they take over from the copies, once.
  if (found) {
    going.waiting = false;
    const { open, closed } = going.faces;
    drop(going.parts);
    going.parts = build(going.scene, going.layout, open, closed, going.pictures, found, going.flip, going.finish);
    going.drawn = "";
  }
  const { layout, parts } = going;
  const { turning } = parts;
  const shots = "model" in turning ? turning : null;
  // Under the frames every layer is drawn at the angle of the frame shown, so the device changes as one picture, a frame at a time.
  const open = shots ? pick(shots, going.open) : going.open;
  sync(going, open);
  retake(going);
  const { unit, scene } = going;
  const drawn = shots ? `${open} ${going.out} ${going.still} ${unit.posture}` : "";
  if (drawn && drawn === going.drawn) {
    for (const watcher of Array.from(hinges)) watcher(going.open, going.hand);
    if (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) hingeMoved();
    return;
  }
  going.drawn = drawn;
  const frame = foldFrame(layout, open);
  const hand = shots ? going.out : handOver(open, unit.posture);
  const { x, y, scale } = frame.place;
  parts.place.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  if ("model" in turning) pose(turning, layout, open, 1 - hand, going.still);
  else {
    // Only the fold's frames have a screen WebGL2 draws: a copy's is always layers.
    turning.inner.why = turning.outer.why = going.waiting ? COPIES_WAIT : COPIES_ONLY;
    const { inner, outer } = turning.outlines;
    // The Duo's copies stand in for its frames as they were: neither stretched nor cut but at the hinge.
    const slab = turning.wipe ? null : slabAt(inner, outer, 180 * (1 - open));
    raise(turning, layout, open, going.flip !== null, slab);
    stand(turning.inner, layout, frame, frame.inner, open, 1 - hand, slab ? slab.inner : null);
    stand(turning.outer, layout, frame, frame.outer, open, 1 - hand, slab ? slab.outer : null);
  }
  // The frame's own device moves with the fold, its folded body onto where it lies shut, and under the frames with them.
  const opened = unit.posture === "open";
  const own = opened ? layout.unfolded.scale : layout.folded.scale;
  const drift = shots
    ? shotsDrift(shots.shots, layout, shots.inside, shots.outside, open, unit.posture)
    : { wide: 1, tall: 1, x: 0, y: 0 };
  const body = opened ? { x: 0, y: 0, ...layout.open } : layout.shut;
  const laid = {
    x: x + (drift.wide * body.x + drift.x) * scale,
    y: y + (drift.tall * body.y + drift.y) * scale,
    width: body.width * drift.wide * scale,
    height: body.height * drift.tall * scale,
  };
  // Laid out turned over, the device is drawn where that puts it, the right way up.
  const to = going.flip ? flipRect(laid, going.flip) : laid;
  const by = { x: to.x - unit.corner.x, y: to.y - unit.corner.y };
  const size = (unit.base * scale) / own;
  scene.unit.style.transform = `translate(${by.x}px, ${by.y}px) scale(${size * drift.wide}, ${size * drift.tall})`;
  scene.unit.style.clipPath = opened && hand === 0 ? stillClip(going, shots, frame.inner !== null, own) : "";
  // The half that stays, but where a hand looks for what draws a line.
  scene.unit.style.visibility = (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) && finds.stillOn < 0.5 ? "hidden" : "";
  // Apple's Wipe dims the screen the frame draws as the hinge turns; a foldable with none stays as bright.
  darken(scene.cover, going.finish.wipe ? screenDim(opened ? "inner" : "cover", open) : 0);
  for (const watcher of Array.from(hinges)) watcher(going.open, going.hand);
  if (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) hingeMoved();
}

/**
 * What of the frame's own device shows open, in its own css px: the half
 * that stays, till the copy of the other fades into it. It goes a px of the
 * screen under the inside of the half that turns, while that shows, so their
 * edges at the hinge leave no seam, and under the frames a px further than
 * the dark under their open screen stops short of the hinge, twice as far as
 * the screen does. Under the frames, once the still half's
 * rendered case is all in, only its screen shows, `BLEED` px further out, under
 * that case, so none of the bezel picture shows past the render's.
 */
function stillClip(going: Going, shots: Shots | null, inside: boolean, own: number): string {
  const { layout, unit } = going;
  const at = (value: number) => (value * own) / unit.base;
  const under = inside ? 1 + 2 * (shots?.inner.over ?? 0) : 0;
  const hinge = at(layout.hinge + (layout.across ? -under : under));
  // Laid out turned over, the device's own is the right way up: its corners half round the open body.
  const { width, height } = layout.open;
  const pad = Math.max(at(width), at(height), 64);
  const [minX, maxX, minY, maxY] = [-pad, at(width) + pad, -pad, at(height) + pad];
  const placed = ([px, py]: [number, number]): [number, number] => (going.flip ? [at(width) - px, at(height) - py] : [px, py]);
  const points = (corners: [number, number][]) => `polygon(${corners.map(placed).map(([px, py]) => `${px}px ${py}px`).join(", ")})`;
  if (!shots || going.still < 1) {
    return layout.across
      ? points([[hinge, minY], [maxX, minY], [maxX, maxY], [hinge, maxY]])
      : points([[minX, minY], [maxX, minY], [maxX, hinge], [minX, hinge]]);
  }
  const { inside: screen } = shots;
  const left = at(screen.x - BLEED);
  const top = at(screen.y - BLEED);
  const right = at(screen.x + screen.width + BLEED);
  const bottom = at(screen.y + screen.height + BLEED);
  return layout.across
    ? points([[hinge, top], [right, top], [right, bottom], [hinge, bottom]])
    : points([[left, top], [right, top], [right, hinge], [left, hinge]]);
}

/** Take a fold's layer away, and let go of what draws its screens. */
function drop(parts: Layer): void {
  parts.layer.remove();
  if (!("model" in parts.turning)) return;
  for (const glued of [parts.turning.inner, parts.turning.outer]) {
    glued.gl?.release();
    glued.gl = null;
  }
}

/** Take the fold's layer away, and leave the frame's own device as it is drawn. */
function clear(last: Going): void {
  window.cancelAnimationFrame(last.frame);
  window.removeEventListener("resize", settle);
  drop(last.parts);
  last.scene.unit.style.clipPath = "";
  last.scene.unit.style.visibility = "";
  darken(last.scene.cover, 0);
  if (last.duo) endFoldShots();
  for (const watcher of Array.from(watchers)) watcher();
  if (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) hingeMoved();
}

/** Is the hinge shut or open there? */
function isEnd(open: number): boolean {
  return open === 0 || open === 1;
}

/**
 * The fold is over: the device is drawn the way the knobs say, and the layer
 * goes in the same frame. Let go at an end, that end's knobs, else, held or
 * left between, those of the posture the knobs hold.
 */
function land(): void {
  const last = fold;
  fold = null;
  if (!last) return;
  const ended = !last.held && isEnd(last.target);
  last.draw(last.values[ended ? (last.target === 1 ? "open" : "closed") : last.home]);
  clear(last);
}

/** The window changed size while a hand left the hinge between the ends: it lands as the knobs have it. */
function settle(): void {
  if (foldRest() !== null) land();
}

/** The hinge got where a hand holds it, or left it between the ends: drawn there, it stops stepping till it moves on. */
function rest(going: Going): void {
  going.frame = 0;
  going.begin = null;
  going.elapsed = 0;
  going.steps = 0;
  going.open = going.target;
  show(going);
  if (!going.held) window.addEventListener("resize", settle);
}

/** Step a hinge that rests again, now that it goes somewhere else. */
function wake(going: Going): void {
  if (going.frame === 0 && fold === going) swing(going);
}

/**
 * Under the frames, fade the render `ms` on: out to the device where the
 * hinge is still at an end, else the still half's case in over it, from none
 * again where the render had faded out.
 */
function fadeOn(going: Going, ms: number, flat: boolean): void {
  if (!("model" in going.parts.turning)) return;
  if (flat) {
    going.out = Math.min(1, going.out + ms / SHOTS_FADE);
    return;
  }
  if (going.out > 0) going.still = 0;
  going.out = 0;
  going.still = Math.min(1, going.still + ms / SHOTS_FADE);
}

/** Has the render done fading, the hinge still at an end or not? Always without the frames. */
function faded(going: Going, flat: boolean): boolean {
  if (!("model" in going.parts.turning)) return true;
  return flat ? going.out >= 1 : going.still >= 1;
}

/**
 * Has a fold that waits where it starts got what it turns by the frame at
 * `now`, or waited long enough, or nowhere to go? Always where it does not wait.
 */
function warm(going: Going, now: number): boolean {
  const { wait } = going;
  if (!wait || hingeStill(going.hinge, going.target)) return true;
  wait.since ??= now;
  const frames = !going.waiting || foldShots() !== null || !foldShotsDue();
  return foldWarm(wait.painted, frames, now - wait.since);
}

/**
 * The hinge changes hands, or turns round: it goes on from where the fold is
 * drawn, as fast as its last step was, and its steps are counted again from
 * the frame that drew it there, so the next frame draws it no further off
 * than its own time takes it. `held`, a hand has it from now.
 */
function passOn(going: Going, held: boolean): void {
  going.held = held;
  going.hinge = { position: going.open, velocity: going.hinge.velocity };
  if (going.begin === null) return;
  going.begin += going.elapsed;
  going.elapsed = 0;
  // A hand's spring is a step ahead of its time, and this one is drawn.
  going.steps = held ? 1 : 0;
}

/**
 * Step the hinge sixty times a second from the click's next frame, or where
 * the fold waits, from the frame it has what it turns, which draws it at rest
 * still, the last time, till it lands, and while the render fades. Each step
 * is as far as the last, so the fold never speeds up or slows down, and a
 * frame is as far on as the time since the one before takes it, at any rate.
 * Under a hand the spring steps it after the hand, its first step drawn in
 * its first frame, and a frame between two steps draws it between them.
 */
function swing(going: Going): void {
  const tick = (now: number) => {
    if (fold !== going) return;
    // Drawn at rest where it starts, which decodes the Duo's frames for there, till it goes.
    if (!warm(going, now)) {
      show(going);
      going.frame = window.requestAnimationFrame(tick);
      return;
    }
    going.wait = null;
    going.begin ??= now;
    // A draw that comes late takes a few steps only, and the fold goes on from there.
    const lead = going.held ? 1 : 0;
    going.begin += hingeDue(now - going.begin, going.steps, lead).dropped;
    const elapsed = now - going.begin;
    const due = elapsed / HINGE_STEP + lead;
    const steps = Math.floor(due);
    const step = going.held ? hingeStep : hingeLinear;
    going.hinge = hingeAfter(going.hinge, going.target, steps - going.steps, step);
    going.steps = Math.max(going.steps, steps);
    // At one speed it is as far past its last step as the time since takes it, and there once that reaches.
    const on = going.held ? going.hinge : hingeLinear(going.hinge, going.target, due - steps);
    if (hingeStill(on, going.target)) going.hinge = on;
    const still = hingeStill(going.hinge, going.target);
    const flat = still && isEnd(going.target);
    fadeOn(going, elapsed - going.elapsed, flat);
    going.elapsed = elapsed;
    if (still && faded(going, flat)) {
      if (!going.held && isEnd(going.target)) land();
      else rest(going);
      return;
    }
    const next = hingeStep(going.hinge, going.target).position;
    going.open = still ? going.target : going.held ? lerp(going.hinge.position, next, due - steps) : on.position;
    show(going);
    going.frame = window.requestAnimationFrame(tick);
  };
  going.frame = window.requestAnimationFrame(tick);
}

/**
 * Fold the device drawn as `from` to the posture `value` has, in view, and
 * `draw` the knobs once it is there. It waits at rest where it starts till
 * it has what it turns, `FOLD_WAIT` ms at most, then folds at one speed. A
 * fold back while it folds turns round at once where it got to and goes back
 * as fast, or lands where it started while it waits, and a hand on the hinge
 * lets go of it.
 * Without a scene or a place to go, the knobs are drawn at
 * once. `held`, a hand takes the hinge instead, of the fold on its way or of
 * one toward `value` that stays where it is till the hand moves it, with no
 * wait, and nothing is drawn where there is none. True where it folds in view.
 */
export function foldDevice(
  from: ViewportValue,
  value: ViewportValue,
  scene: FoldScene | null,
  draw: (value: ViewportValue) => void,
  held = false,
): boolean {
  const going = fold;
  if (going && held) {
    if (!going.held) passOn(going, true);
    going.hand = true;
    going.wait = null;
    return true;
  }
  if (going) {
    // The knobs take the hinge from a hand that holds it, or that sent it somewhere else.
    if (going.held || going.target !== openOf(value.posture)) going.hand = false;
    passOn(going, false);
    going.home = value.posture;
    going.target = openOf(value.posture);
    going.values[value.posture] = value;
    show(going);
    wake(going);
    return true;
  }
  const to = scene?.screenFor(value);
  if (!scene || !to) {
    if (!held) draw(value);
    return false;
  }
  // A turn's dark lifting off the page stops, and the dim goes over the bars too.
  coverTo(scene.cover, 0);
  scene.glass.append(scene.cover);
  const color = scene.background();
  const opening = value.posture === "open";
  const horizontal = deviceOf(from.device)?.hinge === "horizontal";
  const closedPortrait = (opening ? from : value).orientation === "portrait";
  const across = horizontal ? !closedPortrait : closedPortrait;
  // A clamshell folds its top half down over its bottom half (hinge on the closed
  // cover's top), and a clockwise book cover held across has its hinge on top too:
  // both lay out turned half round so the hinge sits on the top edge in view.
  const { letterbox } = scene;
  const flip =
    !across && (horizontal || formOf(from.device, "closed")?.clockwise === true)
      ? { width: letterbox.clientWidth, height: letterbox.clientHeight }
      : null;
  const turn = (face: Face) => (flip ? flipFace(face, flip) : face);
  const now = turn(sideOf(scene, from, scene.screenRect()));
  const next = turn(sideOf(scene, value, to));
  // Pictures of the page as it is, and as laid out for the other screen, for
  // which the frame is drawn that way a moment, unseen. Each from a copy of
  // its own, as a copy's media queries are decided by the frame's size then.
  const turnPicture = (picture: Picture, size: Room) => (flip ? flipPicture(picture, size) : picture);
  const before = turnPicture(pictureOf(scene.frame, scene.glass, from, now.size, color, copyPage(scene.frame)), now.size);
  readoutValue = held ? from : value;
  let after: Picture;
  try {
    draw(value);
    after = turnPicture(pictureOf(scene.frame, scene.glass, value, next.size, color, copyPage(scene.frame)), next.size);
    draw(from);
  } finally {
    readoutValue = null;
  }
  const closed = opening ? now : next;
  const open = opening ? next : now;
  const device = deviceOf(from.device);
  // A foldable with no Wipe turns about its open screen's edge at the hinge, so its page meets the half that stays; the Duo, as its frames were rendered.
  const layout = foldLayout(closed, open, across, device?.thickness, device?.wipe !== true);
  const finish: Finish = { wipe: device?.wipe === true, metal: device?.metal ?? METAL };
  // The fold's frames are the Duo's, drawn to go with its bezels, which a body has once they have loaded.
  const duo = [open, closed].every((side) => side.body?.image?.file.startsWith("iphone-duo-"));
  const pictures = opening ? { open: after, closed: before } : { open: before, closed: after };
  const values = { [from.posture]: from, [value.posture]: value } as Record<PostureValue, ViewportValue>;
  const start = openOf(from.posture);
  const target = openOf((held ? from : value).posture);
  if (duo) decodeFoldShots(start, Math.sign(start - target));
  const parts = build(scene, layout, open, closed, pictures, duo ? foldShots() : null, flip, finish);
  const wait = held ? null : { since: null, painted: !before.painted && !after.painted };
  // Only told so: the fold goes at its next frame, if it still waits then.
  if (wait && !wait.painted) {
    void Promise.all([before.painted, after.painted]).then(() => {
      wait.painted = true;
    });
  }
  fold = {
    scene,
    layout,
    faces: { open, closed },
    pictures,
    duo,
    waiting: duo && !("model" in parts.turning),
    finish,
    hinge: { position: start, velocity: 0 },
    open: start,
    target,
    held,
    home: (held ? from : value).posture,
    hand: held,
    values,
    frame: 0,
    begin: null,
    elapsed: 0,
    steps: 0,
    wait,
    parts,
    unit: measure(scene, from.posture),
    flip,
    fresh: null,
    // At rest the device shows as it is drawn, till the hinge moves.
    still: 0,
    out: 1,
    drawn: "",
    draw,
  };
  show(fold);
  swing(fold);
  return true;
}

/** Where the hand holding the hinge moves it to, 0 shut to 1 open, through the spring. False where none holds it. */
export function scrubFold(target: number): boolean {
  if (!fold?.held) return false;
  fold.target = target;
  wake(fold);
  return true;
}

/** The hand lets go of the hinge, which goes on to `stop` from where it is at a fold's one speed, at once where `snap`. False where there is no fold. */
export function releaseFold(stop: number, snap: boolean): boolean {
  const going = fold;
  if (!going) return false;
  going.hand = true;
  going.wait = null;
  going.target = stop;
  // With less motion it lands at once, without fading.
  if (!snap) passOn(going, false);
  else {
    going.held = false;
    going.hinge = { position: stop, velocity: 0 };
    going.open = stop;
    going.out = isEnd(stop) ? 1 : 0;
    going.still = 1;
  }
  wake(going);
  return true;
}

/** Does a hand hold the hinge? */
export function holdingHinge(): boolean {
  return fold?.held ?? false;
}

/** Where a hand left the hinge between the ends, on its way there or resting, else null. */
export function foldRest(): number | null {
  return fold && !fold.held && !isEnd(fold.target) ? fold.target : null;
}

/** Hear when a fold is over, whichever way. Returns the way to stop. */
export function watchFold(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

/** Hear where the hinge is drawn, 0 shut to 1 open, each time it is, and whether a hand sent it there. Returns the way to stop. */
export function watchHinge(watcher: (open: number, hand: boolean) => void): () => void {
  hinges.add(watcher);
  return () => {
    hinges.delete(watcher);
  };
}

/**
 * The fold goes on, and the frame takes these knobs once it is there. One a
 * hand left between the ends lands as the knobs have it, as the frame cannot
 * draw anything else about it while it stays.
 */
export function holdFold(value: ViewportValue): void {
  if (!fold) return;
  fold.values[value.posture] = value;
  if (foldRest() !== null) land();
}

/** Land a fold where it goes, at once. */
export function finishFold(): void {
  land();
}

/** Stop a fold where it is, and show the device as it is drawn. */
export function stopFold(): void {
  const last = fold;
  fold = null;
  if (!last) return;
  clear(last);
  last.scene.unit.style.transform = last.unit.rest;
}

/** The frame is gone, and the fold with it. */
export function forgetFold(): void {
  if (fold) {
    window.cancelAnimationFrame(fold.frame);
    drop(fold.parts);
  }
  window.removeEventListener("resize", settle);
  fold = null;
  readoutValue = null;
  for (const watcher of Array.from(watchers)) watcher();
  if (typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) hingeMoved();
  forgetShots();
  endFoldShots(true);
}
