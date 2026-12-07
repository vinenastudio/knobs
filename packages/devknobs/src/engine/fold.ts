import type { PostureValue } from "../types";
import { openOf } from "./devices";
import { tune } from "./foldlook";
import { finds } from "./foldtune";
import type { Rect, Sides } from "./mock";
import { type Corners, fitCorners, lerp } from "./morph";

export { openOf };

/**
 * A foldable folding open or shut in view, as a book does: the half of the
 * open body on the far side of the hinge from the folded one turns about the
 * hinge toward the viewer, the open screen on its inside and the folded body
 * on its outside, while the other half stays. Measured from Apple's own fold
 * of the iPhone Duo, which drives everything from how far open the hinge is,
 * 0 shut to 1 open: the turn, and the light and blur of the screens, which
 * are Apple's own "Wipe" shader's, written out below. The fold is drawn in the open screen's css px, from the
 * open body's top left, and the whole of it moves from where the folded body
 * is drawn to where the open one is as it opens. Everything here is pure: the
 * frame draws it.
 */

/**
 * The hinge a hand holds is a spring, stepped 60 times a second: Apple's of
 * 0.75 s with a bounce of 0.15, whose stiffness and damping follow from
 * those, of mass 1. Within `reach` of shut or open a magnet takes over,
 * `pull` strong, and snaps it there, so it never goes past. Between them,
 * where the hand holds it, it rests once it is within `rest` of there and all
 * but still. One no hand holds does not spring: it goes at one speed, in
 * `FOLD_TIME`.
 */
export const HINGE = {
  stiffness: (2 * Math.PI / 0.75) ** 2,
  damping: ((1 - 0.15) * 4 * Math.PI) / 0.75,
  step: 1 / 60,
  reach: 0.08,
  pull: { shut: 30, open: 20 },
  rest: 1e-4,
} as const;

/** How long one step of the hinge is, in ms. */
export const HINGE_STEP = HINGE.step * 1000;

/** How many steps the hinge takes in one draw at most, so a draw that comes late slows the fold and skips none of it. */
export const HINGE_CATCH_UP = 3;

/**
 * How long a whole fold takes, shut to open, in ms, where no hand holds the
 * hinge: it goes at one speed from start to end, never faster or slower, and
 * a part of the way takes its share of that.
 */
export const FOLD_TIME = 500;

/** How far open the hinge is, 0 shut to 1 open, and how fast it moves, in openings a second. */
export interface Hinge {
  position: number;
  velocity: number;
}


/** The hinge a hand holds a step on toward `target`: shut, open, or anywhere between, where the hand puts it. */
export function hingeStep(hinge: Hinge, target: number): Hinge {
  const { position, velocity } = hinge;
  const dt = HINGE.step;
  const away = position - target;
  if (away === 0) return { position, velocity: 0 };
  const off = Math.abs(away);
  const end = target === 0 || target === 1;
  if (!end || off > HINGE.reach) {
    const pushed = velocity + (-HINGE.stiffness * away - HINGE.damping * velocity) * dt;
    const next = position + pushed * dt;
    const rests = !end && Math.abs(next - target) < HINGE.rest && Math.abs(pushed) < HINGE.rest;
    return rests ? { position: target, velocity: 0 } : { position: next, velocity: pushed };
  }
  // The magnet keeps the speed, turned toward where it pulls, and pulls the harder the nearer.
  const toward = -Math.sign(away);
  const near = (HINGE.reach * HINGE.reach) / 10;
  const pull = target === 1 ? HINGE.pull.open : HINGE.pull.shut;
  const pulled = Math.abs(velocity) * toward + toward * pull * (near / (off * off)) * dt;
  const next = position + pulled * dt;
  const past = Math.sign(next - target) !== Math.sign(away);
  return past ? { position: target, velocity: 0 } : { position: next, velocity: pulled };
}

/**
 * The hinge no hand holds a step on toward `target`, or the `share` of one
 * a frame between two steps draws it at, at a fold's one speed whichever way
 * and however fast it went, and there exactly, stopped, once it is that far
 * away or less, so it never goes past.
 */
export function hingeLinear(hinge: Hinge, target: number, share = 1): Hinge {
  const stride = (share * HINGE_STEP) / FOLD_TIME;
  const away = target - hinge.position;
  // Within `rest` of a whole step counts as one, so a whole fold's last step lands whatever its sums lost.
  if (Math.abs(away) - stride < HINGE.rest) return { position: target, velocity: 0 };
  const toward = Math.sign(away);
  return { position: hinge.position + toward * stride, velocity: (toward * 1000) / FOLD_TIME };
}

/** The hinge `steps` steps on toward `target`, each as `step` takes it: a hand's spring, unless told. */
export function hingeAfter(hinge: Hinge, target: number, steps: number, step = hingeStep): Hinge {
  let at = hinge;
  for (let taken = 0; taken < steps && !hingeStill(at, target); taken++) at = step(at, target);
  return at;
}

/**
 * The steps the hinge takes in a draw `elapsed` ms into its fold, `taken` of
 * them behind it, and the ms dropped from the fold's time where more were due
 * than one draw takes: it began that much later. It is `lead` steps ahead of
 * its time: a hand's spring one, its first step taken in its first draw,
 * unless told.
 */
export function hingeDue(elapsed: number, taken: number, lead = 1): { steps: number; dropped: number } {
  const steps = Math.floor(elapsed / HINGE_STEP + lead) - taken;
  if (steps <= HINGE_CATCH_UP) return { steps, dropped: 0 };
  return { steps: HINGE_CATCH_UP, dropped: (steps - HINGE_CATCH_UP) * HINGE_STEP };
}

/** Has the hinge got to `target` and stopped there? */
export function hingeStill(hinge: Hinge, target: number): boolean {
  return hinge.position === target && hinge.velocity === 0;
}

/** How far away the fold is seen from, in widths of the open screen. */
const DEPTH = 2.75;

/**
 * Over how much of the way the half that turns, a picture of the page, hands
 * the screen over to the page itself, laid out as it ends up.
 */
export const HAND_OVER = 0.08;

/**
 * How long, in ms, the Duo's fold frames, rendered from its model, hand over
 * to the device's own bezel picture once the hinge is still at an end, both
 * lying flat in the same place: the whole device fades from the one to the
 * other, as their shades differ. As long, the still half's rendered case
 * fades in over the picture as the hinge leaves an end.
 */
export const SHOTS_FADE = 150;

/**
 * How long, in ms, a fold the knobs start waits at most, at rest where it
 * starts, for the pictures of the page as the browser draws it and for the
 * Duo's frames: then it starts with what it has.
 */
export const FOLD_WAIT = 150;

/**
 * Does a fold the knobs start have what it turns, `waited` ms into its wait:
 * the pictures of the page `painted`, and its `frames` in where it draws any,
 * or has it waited long enough?
 */
export function foldWarm(painted: boolean, frames: boolean, waited: number): boolean {
  return (painted && frames) || waited >= FOLD_WAIT;
}

/** A point, in css px. */
export interface Point {
  x: number;
  y: number;
}

/** One posture's side of a fold. */
export interface FoldSide {
  /** The room the body takes around the screen and its size, or null where none is drawn. */
  body: { width: number; height: number; inset: Sides } | null;
  /** The screen's css size. */
  size: { width: number; height: number };
  /** Where the screen is drawn in the letterbox. */
  screen: Rect;
}

/** Where the fold is drawn in the letterbox: its top left, and its scale. */
export interface Place {
  x: number;
  y: number;
  scale: number;
}

/** A fold laid out, in the open screen's css px from the open body's top left. */
export interface FoldLayout {
  /** The hinge runs up and down the open screen, held across, else along it. */
  across: boolean;
  /** The open body's size. */
  open: { width: number; height: number };
  /** Where the folded body lies on the open one once shut. */
  shut: Rect;
  /** The hinge's line: x held across, else y. */
  hinge: number;
  /** What the half that turns keeps of the open body, a px past the hinge. */
  clip: string;
  /** The point each side of the turning half turns about: the hinge, in the middle of the screens. */
  origins: { inner: string; outer: string };
  /** The same points, in each side's own css px. */
  pivots: { inner: Point; outer: Point };
  /** The fold shut, and open. */
  folded: Place;
  unfolded: Place;
  /** The perspective, in px. */
  depth: number;
  /** How thick the half that turns is, in px: its open face and its folded one this far apart. */
  thickness: number;
  /** The half turns about its open face's edge at the hinge, as `faceDepth` has it, not about its middle as the Duo's does. */
  onFace: boolean;
}

/**
 * How thick a foldable's half is open, as a share of the open body's length
 * along the hinge, where the device does not say.
 */
export const THICKNESS = 0.03;

function num(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A share of light or blur, to a thousandth. */
export function fine(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** The body of a side, or the bare screen where none is drawn. */
function boxOf(side: FoldSide): { width: number; height: number; inset: Sides } {
  return side.body ?? { ...side.size, inset: { top: 0, right: 0, bottom: 0, left: 0 } };
}

/** Where a side's body is drawn: its top left in the letterbox, at the scale its screen is. */
function placeOf(side: FoldSide): Place {
  const { inset } = boxOf(side);
  const scale = side.size.width > 0 ? side.screen.width / side.size.width : 1;
  return { x: side.screen.x - inset.left * scale, y: side.screen.y - inset.top * scale, scale };
}

/**
 * Lay a fold out between a foldable's folded and open sides. The hinge runs
 * through the middle of the open screen. Folded upright, the hinge is on the
 * body's left, so held across open, the folded body lies right of it, and
 * held upright open, as it is turned a quarter anticlockwise, above it. The
 * screens' middles line up along the hinge. The half that turns is `thick`
 * of the open body's length along the hinge thick.
 */
export function foldLayout(closed: FoldSide, open: FoldSide, across: boolean, thick = THICKNESS, onFace = false): FoldLayout {
  const shutBox = boxOf(closed);
  const openBox = boxOf(open);
  const middle = {
    x: openBox.inset.left + open.size.width / 2,
    y: openBox.inset.top + open.size.height / 2,
  };
  const shutMiddle = {
    x: shutBox.inset.left + closed.size.width / 2,
    y: shutBox.inset.top + closed.size.height / 2,
  };
  const { width, height } = openBox;
  const shut = across
    ? { x: middle.x, y: middle.y - shutMiddle.y, width: shutBox.width, height: shutBox.height }
    : {
        x: middle.x - shutMiddle.x,
        y: middle.y - shutBox.height,
        width: shutBox.width,
        height: shutBox.height,
      };
  const at = placeOf(closed);
  const pivots = {
    inner: middle,
    outer: across ? { x: 0, y: shutMiddle.y } : { x: shutMiddle.x, y: shutBox.height },
  };
  return {
    across,
    open: { width, height },
    shut,
    hinge: across ? middle.x : middle.y,
    clip: across ? `inset(0 ${num(width - middle.x - 1)}px 0 0)` : `inset(${num(middle.y - 1)}px 0 0 0)`,
    origins: {
      inner: `${num(pivots.inner.x)}px ${num(pivots.inner.y)}px`,
      outer: `${num(pivots.outer.x)}px ${num(pivots.outer.y)}px`,
    },
    pivots,
    folded: { x: at.x - shut.x * at.scale, y: at.y - shut.y * at.scale, scale: at.scale },
    unfolded: placeOf(open),
    depth: DEPTH * (across ? open.size.width : open.size.height),
    thickness: thick * (across ? height : width),
    onFace,
  };
}

/** How a fold is drawn with its hinge `open` of the way open. */
export interface FoldFrame {
  /** Where the fold is in the letterbox, on its way from where it is drawn shut to where open. */
  place: Place;
  /** The turning half's inside, the open screen's, while it faces the viewer, as a transform. */
  inner: string | null;
  /** Its outside, the folded body, while that faces the viewer. */
  outer: string | null;
  /** How far the turning half stands off the screen, 0 flat to 1 square to it. */
  lift: number;
  /** How far the side that faces the viewer is turned, in degrees. */
  degrees: number;
}

/** How a fold laid out as `layout` is drawn with its hinge `open` of the way open. */
export function foldFrame(layout: FoldLayout, open: number): FoldFrame {
  const angle = 180 * (1 - open);
  const { folded, unfolded } = layout;
  const turn = layout.across ? "rotateY" : "rotateX";
  const view = `perspective(${num(layout.depth)}px)`;
  const leaf = (degrees: number) => {
    const { lift, sink } = faceDepth(layout.thickness, layout.onFace, degrees);
    return `${view} translateZ(${-num(sink)}px) ${turn}(${num(degrees)}deg) translateZ(${num(lift)}px)`;
  };
  const edge = faceEdge(layout);
  return {
    place: {
      x: lerp(folded.x, unfolded.x, open),
      y: lerp(folded.y, unfolded.y, open),
      scale: lerp(folded.scale, unfolded.scale, open),
    },
    inner: angle < (layout.onFace ? 90 : edge) ? leaf(angle) : null,
    outer: angle >= 180 - edge ? leaf(angle - 180) : null,
    lift: num(Math.sin((angle * Math.PI) / 180)),
    degrees: num(angle < 90 ? angle : angle - 180),
  };
}

/**
 * How far the half has gone from standing square to the screen toward shut,
 * 0 up to a right angle to 1 shut, smoothly, with the hinge turned `angle`
 * degrees, 0 open to 180 shut. Up to a right angle the half turns about its
 * open face's edge at the hinge and keeps that face its own size, so it
 * meets the half that does not turn exactly; past it, as only its folded
 * face can be seen, it sinks and grows to the folded body.
 */
export function foldShare(angle: number): number {
  return smoothstep(90, 180, angle);
}

/** How far the half `thickness` px thick has sunk into the screen with the hinge turned `angle` degrees, 0 open to 180 shut: none up to a right angle, its thickness shut. */
export function foldSink(thickness: number, angle: number): number {
  return thickness * foldShare(angle);
}

/**
 * Where a face of the half `thickness` px thick lies about the line it turns
 * about, turned `degrees`, the open face up from 0 and the folded one down
 * from 0: `lift` px out from the line, toward the viewer lying flat, and the
 * line `sink` px into the screen. The Duo's half turns about its middle, each
 * face half the thickness out. Turned `onFace`, it turns about its open
 * face's edge at the hinge, which stays where it lies, and the folded face,
 * the thickness behind, sinks as `foldSink` has it, so it lies on the screen
 * shut.
 */
export function faceDepth(thickness: number, onFace: boolean, degrees: number): { lift: number; sink: number } {
  if (!onFace) return { lift: thickness / 2, sink: thickness / 2 };
  return degrees < 0 ? { lift: thickness, sink: foldSink(thickness, 180 + degrees) } : { lift: 0, sink: 0 };
}

/**
 * How far the half turns, in degrees, before a face of it turns its back on
 * the viewer: a right angle where it has no thickness, a little less where
 * that face stands out from the line it turns about. Its open face faces the
 * viewer that far from open, its folded face as far from shut; turned
 * `onFace`, its open face up to a right angle, its edge on the line. Between
 * the two only its side wall does.
 */
export function faceEdge(layout: FoldLayout): number {
  const { thickness, depth } = layout;
  if (!layout.onFace) return (Math.acos(thickness / 2 / (depth + thickness / 2)) * 180) / Math.PI;
  // Seen while the way it faces still points at the viewer: -cos > thickness / (depth + sink), which only grows with the angle.
  const faces = (angle: number) => -Math.cos((angle * Math.PI) / 180) * (depth + foldSink(thickness, angle)) > thickness;
  let [low, high] = [90, 180];
  for (let step = 0; step < 48; step++) {
    const middle = (low + high) / 2;
    if (faces(middle)) high = middle;
    else low = middle;
  }
  return 180 - high;
}

/**
 * How a face of the half that turns is stretched about the point it turns
 * about, so its outline is the solid's at that angle: `out` times as far from
 * the hinge, `along` times as far along it, then moved `shift` px along it.
 */
export interface Stretch {
  out: number;
  along: number;
  shift: number;
}

/** A face as it is drawn, not stretched. */
export const UNSTRETCHED: Stretch = { out: 1, along: 1, shift: 0 };

/** A point of a face as `stretch` has it, from the point it turns about, `x` and `y` in css px, the hinge running down held `across`. */
export function stretchedFrom(x: number, y: number, stretch: Stretch, across: boolean): [number, number] {
  return across ? [x * stretch.out, y * stretch.along + stretch.shift] : [x * stretch.along + stretch.shift, y * stretch.out];
}

/** `stretch` as css transform functions, about the face's transform origin, the point it turns about. */
export function stretchCss(stretch: Stretch, across: boolean): string {
  const shift = num(stretch.shift);
  const [x, y] = across ? [0, shift] : [shift, 0];
  const [wide, tall] = across ? [stretch.out, stretch.along] : [stretch.along, stretch.out];
  return `translate(${x}px, ${y}px) scale(${Number(wide.toFixed(6))}, ${Number(tall.toFixed(6))})`;
}

/**
 * Where a point of the turning half, in its own css px, is seen with it
 * turned `degrees` about `pivot` as `foldFrame` turns it: about the hinge
 * running up and down, held `across`, else along, from `depth` px away. The
 * half is `thickness` px thick; the open face is turned `degrees` up from 0,
 * the folded one down from 0, each lying about the line it turns about as
 * `faceDepth` has it, `onFace` or about its middle. The face is stretched as
 * `stretch` has it before it turns.
 */
export function seenAt(
  point: Point,
  pivot: Point,
  degrees: number,
  across: boolean,
  depth: number,
  thickness = 0,
  stretch: Stretch = UNSTRETCHED,
  onFace = false,
): Point {
  const angle = (degrees * Math.PI) / 180;
  const [x, y] = stretchedFrom(point.x - pivot.x, point.y - pivot.y, stretch, across);
  const { lift: behind, sink } = faceDepth(thickness, onFace, degrees);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  // How far it comes toward the viewer, and how much bigger that makes it.
  const near = (across ? -x * sin : y * sin) + behind * cos - sink;
  const grow = 1 / (1 - near / depth);
  return across
    ? { x: pivot.x + (x * cos + behind * sin) * grow, y: pivot.y + y * grow }
    : { x: pivot.x + x * grow, y: pivot.y + (y * cos - behind * sin) * grow };
}

/**
 * How far out from the hinge the turned half `rect` is seen turned `degrees`
 * about `pivot` as `seenAt` sees it, as a share of the way to its free edge.
 */
export function seenShare(
  rect: Rect,
  pivot: Point,
  degrees: number,
  across: boolean,
  depth: number,
  thickness = 0,
  stretch: Stretch = UNSTRETCHED,
  onFace = false,
): number {
  const [from, to] = across ? [rect.x, rect.x + rect.width] : [rect.y, rect.y + rect.height];
  const at = across ? pivot.x : pivot.y;
  const far = Math.abs(from - at) > Math.abs(to - at) ? from : to;
  if (far === at) return 1;
  const seen = seenAt(across ? { x: far, y: pivot.y } : { x: pivot.x, y: far }, pivot, degrees, across, depth, thickness, stretch, onFace);
  return clamp(((across ? seen.x : seen.y) - at) / (far - at));
}

/** A point as two numbers, x and y. */
export type Pair = readonly [x: number, y: number];

/** The corners of a four sided shape, from the top left round by the right. */
export type Quad = readonly [Pair, Pair, Pair, Pair];

/**
 * A piece of a frame: where it lies in the frame, left, top, width and
 * height, and its left and top in the frame's file, all in the file's px.
 */
export type Piece = readonly [x: number, y: number, width: number, height: number, fileX: number, fileY: number];

/**
 * A picture of the iPhone Duo's case rendered offline from Apple's model by
 * scripts/render-duo-fold, its screens see-through, as seen from the fold's
 * own distance: where it lies in the render, in the render's px, and the
 * pieces of it its file holds.
 */
export interface FoldStill {
  file: string;
  /** Where it lies in the render: left, top, right, bottom. */
  box: readonly [number, number, number, number];
  /** The pieces of it its file holds: all of it but its clear middle. */
  pieces: readonly Piece[];
}

/** One frame of the Duo's turning half. Everything but its pieces is in the render's px. */
export interface FoldShot extends FoldStill {
  /** How far the half has turned, 0 open to 180 shut. */
  deg: number;
  /** Where the open screen's turning half is seen, and the folded body's screen, each as it faces the viewer. */
  inner: Quad;
  cover: Quad;
  /** The half that stays at this angle, by its place among the fold's `stills`. */
  still: number;
}

/** The frames of a fold, from open to shut, where the open screen lies in them, and the half that stays. */
export interface FoldShots {
  /** The open screen: left, top, width, height. */
  open: readonly [number, number, number, number];
  /** The files' px per px of the render. */
  scale: number;
  frames: readonly FoldShot[];
  /**
   * The half that stays, from the same render as each frame, so both halves
   * meet at the hinge: one for each render of it that differs, which the
   * frames name.
   */
  stills: readonly FoldStill[];
}

/** How far open a frame shows the hinge, 0 shut to 1 open. */
export function shotOpen(shot: FoldShot): number {
  return 1 - shot.deg / 180;
}

/**
 * The frame shown with the hinge `open` of the way open, the nearest to it
 * of those `ready` has, by its place among the frames, and how far open every
 * layer is drawn under it: at that frame's own angle, so nothing moves
 * between two frames and all of it moves at one. Where none is ready, no
 * frame, and the hinge's own angle.
 */
export function shownAt(shots: FoldShots, ready: readonly unknown[], open: number): { at: number | null; open: number } {
  const at = nearestReady(ready, shotAt(shots, open));
  const shot = at === null ? null : shots.frames[at];
  return shot ? { at, open: shotOpen(shot) } : { at: null, open };
}

/** The frame nearest how far the hinge is open, by its place among the frames: the more open of two as near. */
export function shotAt(shots: FoldShots, open: number): number {
  const deg = 180 * (1 - open);
  let best = 0;
  shots.frames.forEach((shot, index) => {
    const far = Math.abs(shot.deg - deg);
    // Not by a rounding of the angle either, so two as near never flicker.
    if (far < Math.abs((shots.frames[best]?.deg ?? 0) - deg) - 1e-9) best = index;
  });
  return best;
}

/** The frame nearest `at` whose picture `ready` has, by its place among the frames, or null where none is ready. */
export function nearestReady(ready: readonly unknown[], at: number): number | null {
  for (let off = 0; off < ready.length; off++) {
    if (ready[at - off]) return at - off;
    if (ready[at + off]) return at + off;
  }
  return null;
}

/**
 * How many frames either side of the hinge's are decoded, and how many more
 * ahead of it as it goes, with the halves that stay they name: a degree each,
 * about 55 MB decoded at most.
 */
export const SHOTS_AROUND = 10;
export const SHOTS_AHEAD = 10;

/**
 * The frames decoded with the hinge at frame `at` of `count`, going `toward`
 * the shut end, 1, the open one, -1, or neither, 0: from `SHOTS_AROUND`
 * before it to as many past it and `SHOTS_AHEAD` more ahead, first and last.
 */
export function shotsWindow(count: number, at: number, toward: number): [number, number] {
  const ahead = SHOTS_AROUND + SHOTS_AHEAD;
  const from = at - (toward < 0 ? ahead : SHOTS_AROUND);
  const to = at + (toward > 0 ? ahead : SHOTS_AROUND);
  return [Math.max(0, from), Math.min(count - 1, to)];
}

/** Which way a fold from the end the hinge rests at, 0 shut or 1 open, goes along the frames: toward shut, 1, or toward open, -1. */
export function towardFrom(rest: number): number {
  return rest > 0 ? 1 : -1;
}

/**
 * Which screen of the half that turns faces the viewer in a frame: the one
 * whose corners go round as they do lying flat. One does in each of the
 * Duo's frames, the inside up to a right angle and the outside past it.
 */
export function shotPane(shots: FoldShots, shot: FoldShot): Pane | null {
  const panes: Pane[] = ["inner", "cover"];
  // Its own corners, as seen from behind the other's are round the other way, also lying flat.
  return panes.find((pane) => Math.sign(quadArea(pane === "inner" ? shot.inner : shot.cover)) === faceOf(shots, pane)) ?? null;
}

/**
 * Where a frame sees a screen of the half that turns. Lying flat, open or
 * shut, it is the rect its corners bound, as the device draws its screen,
 * so the fold ends exactly where the device lies.
 */
export function shotQuad(shot: FoldShot, pane: Pane): Quad {
  const quad = pane === "inner" ? shot.inner : shot.cover;
  if (shot.deg % 180 !== 0) return quad;
  const { x, y, width, height } = boundsOf(quad);
  return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
}

/** Which way a screen's corners go round as it faces the viewer: as they do lying flat, open or shut. */
function faceOf(shots: FoldShots, pane: Pane): number {
  const shot = pane === "inner" ? shots.frames[0] : shots.frames.at(-1);
  return shot ? Math.sign(quadArea(shotQuad(shot, pane))) : 0;
}

/** A quad's area, above 0 where its corners go round clockwise as the page is drawn, y down. */
export function quadArea(quad: Quad): number {
  return quad.reduce((sum, [x, y], index) => {
    const [nx, ny] = quad[(index + 1) % 4] ?? [x, y];
    return sum + x * ny - nx * y;
  }, 0) / 2;
}

/** A Quad's bounds, as a rect. */
function boundsOf(quad: Quad): Rect {
  const xs = quad.map(([x]) => x);
  const ys = quad.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * How a rendered frame lies on the fold: its x scaled by `wide` and its y by
 * `tall`, then moved, and turned a quarter held upright.
 */
interface Fit {
  wide: number;
  tall: number;
  x: number;
  y: number;
}

/**
 * Lay the render's rect `from` on the layout's `to`, exactly, each way
 * scaled to it: the render's screens are a few tenths of a px off the
 * device's along the hinge. Held upright the render, made held across, turns
 * a quarter anticlockwise, as the folded body does: its x goes up the layout.
 */
function fitOf(from: Rect, to: Rect, across: boolean): Fit {
  const wide = across ? to.width / from.width : to.height / from.width;
  const tall = across ? to.height / from.height : to.width / from.height;
  const middle = { x: (from.x + from.width / 2) * wide, y: (from.y + from.height / 2) * tall };
  const turned = across ? middle : { x: middle.y, y: -middle.x };
  return { wide, tall, x: to.x + to.width / 2 - turned.x, y: to.y + to.height / 2 - turned.y };
}

/**
 * Where the frames are drawn on a fold laid out as `layout`, as a css
 * transform from the render's px to the open body's css px, with the hinge
 * `open` of the way open. The open screen lies on `inside`, the open
 * screen's place in the layout, open, and the last frame's folded screen on
 * `outside`, the folded screen's, shut, so each end lies exactly where the
 * device is drawn; between, the one goes over to the other.
 */
export function shotsTransform(shots: FoldShots, layout: FoldLayout, inside: Rect, outside: Rect, open: number): string {
  const fit = shotsFit(shots, layout, inside, outside, open);
  const exact = (value: number) => Math.round(value * 1e6) / 1e6;
  const wide = exact(fit.wide);
  const tall = exact(fit.tall);
  const e = num(fit.x);
  const f = num(fit.y);
  return layout.across ? `matrix(${wide}, 0, 0, ${tall}, ${e}, ${f})` : `matrix(0, ${-wide}, ${tall}, 0, ${e}, ${f})`;
}

/** How the frames lie on the fold with the hinge `open` of the way open, as `shotsTransform` lays them. */
function shotsFit(shots: FoldShots, layout: FoldLayout, inside: Rect, outside: Rect, open: number): Fit {
  const [x, y, width, height] = shots.open;
  const last = shots.frames.at(-1);
  const opened = fitOf({ x, y, width, height }, inside, layout.across);
  const shut = last ? fitOf(boundsOf(last.cover), outside, layout.across) : opened;
  return {
    wide: lerp(shut.wide, opened.wide, open),
    tall: lerp(shut.tall, opened.tall, open),
    x: lerp(shut.x, opened.x, open),
    y: lerp(shut.y, opened.y, open),
  };
}

/** A point of the layout scaled by `wide` and `tall` and then moved by `x` and `y`. */
export interface Drift {
  wide: number;
  tall: number;
  x: number;
  y: number;
}

/**
 * How the device drawn in `posture` moves on the layout with the hinge `open`
 * of the way open, so it stays on the frames: the frames lie on it exactly at
 * that posture's end, and between the ends they shrink a little toward the
 * folded screen's size in the render, which is about 1% smaller than the
 * device's. None at that end.
 */
export function shotsDrift(
  shots: FoldShots,
  layout: FoldLayout,
  inside: Rect,
  outside: Rect,
  open: number,
  posture: PostureValue,
): Drift {
  const now = shotsFit(shots, layout, inside, outside, open);
  const end = shotsFit(shots, layout, inside, outside, openOf(posture));
  // Held upright the render's x goes up the layout, so its height scales the layout's x.
  const wide = layout.across ? now.wide / end.wide : now.tall / end.tall;
  const tall = layout.across ? now.tall / end.tall : now.wide / end.wide;
  return { wide, tall, x: now.x - wide * end.x, y: now.y - tall * end.y };
}

/**
 * A frame's quad of a screen, from the corner that is its own top left as
 * the layout shows it: held upright, its top left was the render's top right.
 */
export function quadFacing(quad: Quad, across: boolean): Quad {
  const [a, b, c, d] = quad;
  return across ? quad : [b, c, d, a];
}

/** A plane's projective map, row by row: x, y and w from x, y and 1. */
type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

/** The map that lays the square of side 1 onto `quad`, corner on corner. Null where the quad has no room, seen edge on. */
function squareTo(quad: Quad): Mat3 | null {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
  const area = (x0 * y1 - x1 * y0 + x1 * y2 - x2 * y1 + x2 * y3 - x3 * y2 + x3 * y0 - x0 * y3) / 2;
  if (Math.abs(area) < 1) return null;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

/**
 * Where a point of the rect `from` is seen with the rect laid onto the quad
 * `to`, corner on corner, each straight line staying straight, as a flat
 * screen is seen in perspective. Null where the quad has no room, seen edge on.
 */
export function quadMap(from: Rect, to: Quad): ((point: Point) => Point) | null {
  const square = squareTo(to);
  if (!square || from.width <= 0 || from.height <= 0) return null;
  const [a, b, c, d, e, f, g, h, i] = square;
  return ({ x, y }) => {
    const u = (x - from.x) / from.width;
    const v = (y - from.y) / from.height;
    const w = g * u + h * v + i;
    return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w };
  };
}

/**
 * Where the page on a screen of the half that turns lies in a frame, in the
 * render's px, as Apple projects it and jadon7/iphone-duo after it: flat, as
 * seen from the front, so it stays still as the half turns and the turned
 * screen, `quad`, is a window onto it. The open screen's lies where its half
 * past the hinge lies open. The folded screen's is as big as that screen
 * lies shut, slid along so its hinge side stays on the turned screen's.
 */
export function shotPicture(shots: FoldShots, pane: Pane, quad: Quad): Rect {
  if (pane === "inner") {
    const [x, y, width, height] = shots.open;
    return { x, y, width: width / 2, height };
  }
  const last = shots.frames.at(-1);
  const shut = boundsOf(last ? last.cover : quad);
  return { ...shut, x: quad[0][0] };
}

/**
 * A frame's turned screen, `quad`, as the window onto its `picture`. The open
 * screen's hinge side is put on the picture's, as the frames have it a px or
 * two off the hinge, which would leave a dark line down it.
 */
export function shotWindow(quad: Quad, pane: Pane, picture: Rect): Quad {
  if (pane !== "inner") return quad;
  const hinge = picture.x + picture.width;
  const [a, [, top], [, bottom], d] = quad;
  return [a, [hinge, top], [hinge, bottom], d];
}

/**
 * How far the window, `quad`, reaches past its `picture` at the turned
 * screen's free edge, above and below, in the render's px: the dark there,
 * which grows as the free edge comes nearer, and is none lying flat.
 */
export function darkAt(quad: Quad, pane: Pane, picture: Rect): { top: number; bottom: number } {
  const [top, bottom] = pane === "inner" ? [quad[0], quad[3]] : [quad[1], quad[2]];
  return {
    top: Math.max(0, picture.y - top[1]),
    bottom: Math.max(0, bottom[1] - (picture.y + picture.height)),
  };
}

/**
 * The css `matrix` that lays a screen `size` css px, from its top left at
 * 0 0, flat onto `picture`, turned a quarter held upright as `quadFacing`
 * turns a frame's screen: no perspective, so the page never turns.
 */
export function flatMatrix(size: { width: number; height: number }, picture: Rect, across: boolean): string {
  const exact = (value: number) => Math.round(value * 1e6) / 1e6;
  const { x, y, width, height } = picture;
  if (across) return `matrix(${exact(width / size.width)}, 0, 0, ${exact(height / size.height)}, ${exact(x)}, ${exact(y)})`;
  return `matrix(0, ${exact(height / size.width)}, ${exact(-width / size.height)}, 0, ${exact(x + width)}, ${exact(y)})`;
}

/** How far along its tangents a cubic's handles sit to draw a quarter circle, in radii. */
const KAPPA = 0.5523;

/**
 * The outline of a rect with its corners rounded by `radii`, from the top left
 * round by the right, as css path data, each point put where `seen` puts it:
 * its sides as lines, and each corner as a quarter circle's cubic through its
 * handles, so it stays as round as a border radius in perspective.
 */
export function roundedPath(rect: Rect, radii: Corners, seen: (point: Point) => Point): string {
  const { x, y, width, height } = rect;
  const [a, b, c, d] = fitCorners(rect, radii);
  const at = (px: number, py: number) => {
    const point = seen({ x: px, y: py });
    return `${num(point.x)} ${num(point.y)}`;
  };
  // A corner from where it leaves one side, by its two handles, to where it meets the next.
  const corner = (radius: number, from: Point, to: Point, tip: Point) => {
    if (radius <= 0) return `L${at(tip.x, tip.y)}`;
    const handle = (end: Point) => at(end.x + (tip.x - end.x) * KAPPA, end.y + (tip.y - end.y) * KAPPA);
    return `L${at(from.x, from.y)}C${handle(from)} ${handle(to)} ${at(to.x, to.y)}`;
  };
  const right = x + width;
  const bottom = y + height;
  return [
    `M${at(x + a, y)}`,
    corner(b, { x: right - b, y }, { x: right, y: y + b }, { x: right, y }),
    corner(c, { x: right, y: bottom - c }, { x: right - c, y: bottom }, { x: right, y: bottom }),
    corner(d, { x: x + d, y: bottom }, { x, y: bottom - d }, { x, y: bottom }),
    corner(a, { x, y: y + a }, { x: x + a, y }, { x, y }),
    "Z",
  ].join("");
}

/**
 * Apple's "Wipe" shader lights each screen of the fold, as the hinge sets it.
 * Across the screen, from 0 to 1 the way its texture runs, light falls off
 * with the distance from the wipe's line, `at`: from the open screen's far
 * side, so the half that stays is lit all over and the half that turns
 * darkens toward its free edge, and from the folded screen's hinge, so it
 * darkens toward its free edge too. Before the screen is drawn its picture is
 * blurred twice, each time the more the further it is from the line past
 * `blur`, out to a mip level 8 times `blurArea`, and darkened where it is
 * blurred most. The picture itself lies flat behind the glass, so a half that
 * turns is a window onto it: what it shows does not turn with it, and past
 * the picture's edge, where the half comes nearer than the screen it stood
 * in, it is dark, a wedge at each end that grows toward the free edge.
 */
export const WIPE = {
  /** The open screen: Apple's inner texture, 2853 px across, the wipe's line on the side that stays. */
  inner: { at: 1, shade: [0.5, 1], blur: [0.45, 1], texture: 2853 },
  /** The folded body's screen: its texture as wide as its opening in Apple's picture of it. */
  cover: { at: 0, shade: [0, 1], blur: [0, 0.9], texture: 1398 },
} as const;

/** Which of the turning half's screens: the open screen's half, or the folded body's whole. */
export type Pane = keyof typeof WIPE;

/** Apple shows the middle of each texture, 1.12 times smaller than the whole. */
export const FRAMING = 1.12;

/** The screen's light is worked out unlit by the display: shown, it goes through this gamma. */
const GAMMA = 2.2;

function smoothstep(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

/** How strong the wipe is on a screen, 0 to 1, with the hinge `open` of the way open, as Apple's uniforms record it. */
export function wipeAmount(pane: Pane, open: number): number {
  return pane === "inner" ? clamp(1.2 * (1 - open)) : clamp(1 - 2 * Math.abs(open - 0.5)) / 2;
}

/**
 * How bright the open screen is set, 0 to 1: 0.15 shut, a quarter a third of
 * the way open, then evenly up to all of it, as recorded. The folded screen's
 * stays 1.
 */
export function brightness(pane: Pane, open: number): number {
  if (pane === "cover") return 1;
  return open < 1 / 3 ? 0.15 + 0.3 * open : 0.25 + 1.125 * (open - 1 / 3);
}

/** Where a point `t` of the way from the hinge to the free edge of the half that turns is, across its texture. */
export function uvOf(pane: Pane, t: number): number {
  return pane === "inner" ? 0.5 - t / 2 : t;
}

/** How much light the wipe leaves at `uv`, 0 to 1. */
export function wipeLight(pane: Pane, uv: number, amount: number): number {
  const { at, shade } = WIPE[pane];
  return 1 - clamp(smoothstep(shade[0], shade[1], Math.abs(uv - at)) * amount * tune.wipeShade);
}

/** Apple's `blurArea` at `uv` before it is held to its range, which runs evenly along the half. */
export function rawArea(pane: Pane, uv: number, amount: number): number {
  const { at, blur } = WIPE[pane];
  return (((Math.abs(uv - at) - blur[0]) / (blur[1] - blur[0])) * amount * 2.5) / 0.75;
}

/** How blurred the picture is at `uv`: Apple's `blurArea`, 0 to 4/3, a mip level 8 times it. */
export function blurArea(pane: Pane, uv: number, amount: number): number {
  return Math.min(4 / 3, Math.max(0, rawArea(pane, uv, amount)));
}

/** How much light each of the two blurs leaves where it blurs `area`, both of them together. */
export function blurLight(area: number): number {
  return smoothstep(1.3, 0.9, area) ** 2;
}

/**
 * The extra shadow of the open screen's far side, which deepens as the wipe
 * does, over the outer half of the half that turns. The folded screen has none.
 */
export function edgeLight(pane: Pane, uv: number, amount: number): number {
  if (pane === "cover") return 1;
  return lerp(1, smoothstep(0.05, 0.5, uv), clamp(tune.farShade * smoothstep(0, 0.55, amount)));
}

/**
 * The dark at the free edge of the half that turns, on top of the wipe,
 * measured from Apple's frames of the Duo's fold against those lying flat:
 * Apple's camera swings round as the hinge turns, so its turned screen shows
 * the picture's dark far side out to its own free edge, which a fold seen
 * from the front does not. It is deepest with the half square to the
 * screen, `darkMost` of the light there, and falls off as how far the hinge
 * is from that to the `darkPower`, so it is none open and shut. Across the
 * turned screen, `darkBroad` of it comes on evenly from `darkFrom` of the way
 * out, the rest over its last `darkBand`. Neither the hinge's side nor the
 * half that stays darkens. Its numbers are `tune`'s.
 */
export function freeDepth(open: number): number {
  return tune.darkMost * clamp(1 - 2 * Math.abs(open - 0.5)) ** tune.darkPower;
}

/** How much of the free edge's dark there is `t` of the way across the turned screen from the hinge to its free edge, 0 to 1. */
export function freeBand(t: number): number {
  const { darkFrom: from, darkBand: band, darkBroad: broad } = tune;
  return broad * smoothstep(from, 1, t) + (1 - broad) * smoothstep(1 - band, 1, t);
}

/** The share of dark at the free edge, `t` of the way across the turned screen, with the hinge `open` of the way open. */
export function freeDark(t: number, open: number): number {
  return freeDepth(open) * freeBand(t);
}

/**
 * The free edge's dark as gradient stops over the picture lying flat, from
 * the hinge to its free edge: where each is, as a share of the way, and how
 * dark. The turned screen is seen out to `free` of the way, so its free edge,
 * and its dark, is there. None where there is no dark, or the shades are off.
 */
export function freeShades(open: number, free: number): Shades {
  if (!shadesOn() || freeDepth(open) <= 0 || free <= 0) return [];
  return shadeStops((at) => freeDark(at / free, open), free);
}

/**
 * How much of its peak the blur has `share` of the way from lying flat to
 * the peak's angle: by `blurStand`'s power, or, `blurEase` on, as
 * jadon7/iphone-duo's rises, slow at both ends.
 */
function blurRising(share: number): number {
  return tune.blurEase >= 0.5 ? smoothstep(0, 1, share) : clamp(share) ** tune.blurStand;
}

/**
 * The blur of the half that turns, by hand: least at the hinge, where the
 * picture meets the page itself on the half that stays, and most at the free
 * edge with the half standing at `blurAngle`, a right angle as it ships. None
 * lying flat, open or shut. Its numbers are `tune`'s.
 *
 * `blurHold` keeps it at the peak past that angle, on the side away from
 * where the screen of `pane` lies flat in sight: the open screen's rests
 * open, so its far side is toward shut, the hinge less open than the peak,
 * and the folded body's rests shut, so its is toward open. At 1 it stays
 * all of the peak there, as jadon7/iphone-duo's does, and between it is
 * that share of the way from the fall to the peak. A screen has turned its
 * back by the end of its far side, the other one facing the viewer from a
 * right angle on, so a blur held there is never seen at rest. Without a
 * hold both screens blur the same, so the pane changes nothing.
 */
export function turnBlur(open: number, pane: Pane = "inner"): number {
  const at = tune.blurAngle / 180;
  const fromShut = at > 0 ? open / at : 1;
  const fromOpen = at < 1 ? (1 - open) / (1 - at) : 1;
  const [near, far] = pane === "inner" ? [fromOpen, fromShut] : [fromShut, fromOpen];
  if (near <= 1) return tune.blurMost * blurRising(near);
  return tune.blurMost * lerp(blurRising(far), 1, tune.blurHold);
}

/** How much of the free edge's blur there is `across` of the way over the turned screen from the hinge to its free edge. */
export function blurShare(across: number): number {
  return tune.blurHinge + (1 - tune.blurHinge) * clamp(across) ** tune.blurRise;
}

/** How far over the turned screen from the hinge the blur is `share` of the free edge's: `blurShare` the other way round. */
export function blurReach(share: number): number {
  if (tune.blurHinge >= 1) return 0;
  return clamp((share - tune.blurHinge) / (1 - tune.blurHinge)) ** (1 / tune.blurRise);
}

/** How light a shown screen is, 0 to 1, for a light of `light` as Apple's shader works it out. */
export function shown(light: number): number {
  return clamp(light) ** (1 / GAMMA);
}

/**
 * How much of the screen, at each end along the hinge, the picture darkens
 * toward its edge over as the half stands, so the dark past it comes on
 * softly: as much as Apple's texture goes past what the screen shows of it.
 */
export const RIM = (FRAMING - 1) / 2;

/** How dim the screen the frame draws is, 0 to 1, with the hinge `open` of the way open: the half that stays, or the folded screen. */
export function screenDim(pane: Pane, open: number): number {
  return fine(1 - shown(smoothstep(0.1, 1, brightness(pane, open))));
}

/**
 * A shade from the hinge to the free edge as gradient stops: where each is,
 * as a share of the way, and how dark. One stop where it is as dark all the
 * way.
 */
export type Shades = [at: number, dark: number][];

/**
 * A gradient through stops bends at each, and the eye sees a line where it
 * bends sharply. How sharply one may: the change in the dark's slope there,
 * per whole way from the hinge to the free edge, as a share of the light
 * left there.
 */
export const SMOOTH = 0.1;

/** The least light a bend is measured against: in less, near black, no line is seen. */
const DIM = 0.2;

/** How many pieces a shade starts in, how many times a piece next to too sharp a bend is halved, and how many stops there are at most. */
const PIECES = 16;
const HALVINGS = 4;
const STOPS = 64;

/** The narrowest piece that is halved, as a share of the way: narrower, where its stops are rounded to shows. */
const LEAST = 1 / 200;

/** A share of dark, or of the way, to a hundred thousandth: stops this close together bend by their rounding otherwise. */
function finer(value: number): number {
  return Math.round(value * 1e5) / 1e5;
}

/** How sharply the gradient through `stops` bends at stop `index`, as `SMOOTH` measures it. */
function bendAt(stops: Shades, index: number): number {
  const [before, here, after] = [stops[index - 1], stops[index], stops[index + 1]];
  if (!before || !here || !after) return 0;
  const into = (here[1] - before[1]) / (here[0] - before[0]);
  const out = (after[1] - here[1]) / (after[0] - here[0]);
  return Math.abs(out - into) / Math.max(DIM, 1 - here[1]);
}

/** The sharpest bend of the gradient through `stops`, as `SMOOTH` measures it. */
export function sharpest(stops: Shades): number {
  return stops.reduce((most, _stop, index) => Math.max(most, bendAt(stops, index)), 0);
}

/**
 * The shade `dark` has at each share of the way, as stops from the hinge out
 * to `to` of the way: evenly spaced, then closer together wherever the
 * gradient through them would bend more sharply than `SMOOTH`.
 */
export function shadeStops(dark: (t: number) => number, to = 1): Shades {
  const stop = (t: number): [number, number] => [finer(t), finer(dark(t))];
  if (!(to > 0)) return [stop(0)];
  let stops: Shades = Array.from({ length: PIECES + 1 }, (_, step) => stop((to * step) / PIECES));
  for (let halving = 0; halving < HALVINGS; halving++) {
    const next: Shades = [];
    let room = STOPS - stops.length;
    stops.forEach((here, index) => {
      const before = stops[index - 1];
      const wide = before && here[0] - before[0] > LEAST;
      if (before && wide && room > 0 && Math.max(bendAt(stops, index - 1), bendAt(stops, index)) > SMOOTH) {
        next.push(stop((before[0] + here[0]) / 2));
        room--;
      }
      next.push(here);
    });
    if (next.length === stops.length) break;
    stops = next;
  }
  return stops;
}

/**
 * A blurrier picture fading in over the ones under it, from the hinge to the
 * free edge: how much of it shows at each of `stops`, a share of the way
 * there. Nearer the hinge than the first it shows as much as at it, and past
 * the last as much as at that.
 */
export interface BlurFade {
  stops: [at: number, share: number][];
}

/** How the half that turns is lit. */
export interface PaneShades {
  /** How dark the half is as it turns, from the hinge to the free edge: the screen's light, as dark all the way, and the wipe where it is on. */
  turned: Shades;
  /** How dark the picture is as it lies flat, out to where it is seen: its blurs' dark and the far side's shadow. */
  flat: Shades;
}

/** How the half that turns is lit and blurred. */
export interface PaneLook extends PaneShades {
  /** Where each blurrier picture fades in, or null where it does not show. */
  blurs: (BlurFade | null)[];
}

/** How wide a blur the sharp picture counts as, in css px: under it none is seen. */
const SHARP = 2;

/** At most this many pictures, the sharp one with them, however wide a blur a hand sets. */
export const BLUR_LAYERS = 8;

/** How many straight pieces a picture's fade is drawn in, so it bends as the blur rises. */
const FADE_STEPS = 6;

/**
 * The pictures of the page laid over each other where WebGL2 does not draw
 * it, by how wide their blur is in css px: the sharp one first, then each
 * twice as wide as the one under it, and the last as wide as the blur gets,
 * `most`. Each fades in over the one under it as the blur goes from that
 * one's width to its own, so two that differ no more than WebGL2's own
 * mipmaps do are ever mixed. Where that takes more than `limit` pictures,
 * they are spread evenly further apart instead.
 */
export function blurWidths(most = tune.blurMost, limit = BLUR_LAYERS): number[] {
  if (!(most > SHARP)) return [SHARP];
  const doublings = Math.ceil(Math.log2(most / SHARP) - 1e-9);
  const steps = Math.min(doublings, Math.max(1, limit - 1));
  const between = steps < doublings ? (most / SHARP) ** (1 / steps) : 2;
  const widths = Array.from({ length: steps }, (_, step) => SHARP * between ** step);
  return [...widths, most];
}

/** How much of a picture blurred `width` wide shows over the one under it, blurred `low` wide, where the blur is `wide`: evenly as it doubles. */
function blurMix(low: number, width: number, wide: number): number {
  return wide > low ? clamp(Math.log2(wide / low) / Math.log2(width / low)) : 0;
}

/**
 * Where the picture blurred `width` wide fades in over the one under it,
 * blurred `low` wide, the blur `peak` wide at the turned screen's free edge,
 * seen `free` of the way out: none of it where the blur is the lower one's,
 * all of it where it is its own. So the one under it is all in wherever any
 * of this one shows, and nothing under the two shows through them.
 */
function blurFade(low: number, width: number, peak: number, free: number): BlurFade | null {
  if (peak <= low) return null;
  const hinge = peak * blurShare(0);
  const from = blurReach(Math.max(low, hinge) / peak);
  const to = blurReach(Math.min(width, peak) / peak);
  const steps = to > from ? FADE_STEPS : 1;
  const stops = Array.from({ length: steps + 1 }, (_, step): [number, number] => {
    const across = from + ((to - from) * step) / steps;
    // The ends by their widths, so the first is none of it and the last all of it, to the last digit.
    const wide = step === 0 ? Math.max(low, hinge) : step === steps ? Math.min(width, peak) : peak * blurShare(across);
    return [fine(across * free), fine(blurMix(low, width, wide))];
  });
  return { stops };
}

/** Are the shades over the half that turns drawn, and is it blurred: both, but where a hand looks for what draws a line. */
export function shadesOn(): boolean {
  return !(typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) || finds.shadeOn >= 0.5;
}

export function blurOn(): boolean {
  return !(typeof DEVKNOBS_TUNE === "undefined" || DEVKNOBS_TUNE) || finds.blurOn >= 0.5;
}

/**
 * The numbers the half that turns, of `pane`, is lit by with the hinge
 * `open` of the way open, seen out to `free` of the way: the screen's light,
 * how strong the wipe is, how fast Apple's blur area rises, and how deep the
 * far side's shadow is. Each of the last three is 0 where it darkens nothing
 * in sight, so none of its work is done.
 */
export function shadeOf(pane: Pane, open: number, free = 1): [light: number, wipe: number, area: number, far: number] {
  const light = smoothstep(0.1, 1, brightness(pane, open));
  const amount = wipeAmount(pane, open);
  if (!shadesOn() || amount <= 0) return [light, 0, 0, 0];
  // Apple's blurs darken only where their area is past 0.9, which is furthest out.
  const blurred = rawArea(pane, uvOf(pane, free), amount) > 0.9;
  const far = pane === "inner" ? clamp(tune.farShade * smoothstep(0, 0.55, amount)) : 0;
  return [light, amount * tune.wipeShade, blurred ? (amount * 2.5) / 0.75 : 0, far];
}

/**
 * How the half that turns, of `pane`, is lit with the hinge `open` of the
 * way open, seen out to `free` of the way from the hinge to the picture's
 * free edge. A shade that darkens nothing is one stop, and none of it is
 * worked out.
 */
export function paneShades(pane: Pane, open: number, free = 1): PaneShades {
  const [light, wipe, area, far] = shadeOf(pane, open, free);
  const amount = wipeAmount(pane, open);
  const turned: Shades =
    wipe > 0
      ? shadeStops((t) => 1 - shown(light * wipeLight(pane, uvOf(pane, t), amount)))
      : [[0, fine(1 - shown(light))]];
  const flat: Shades =
    area > 0 || far > 0
      ? shadeStops((t) => {
          const uv = uvOf(pane, t);
          return 1 - shown(blurLight(blurArea(pane, uv, amount)) * edgeLight(pane, uv, amount));
        }, free)
      : [[0, 0]];
  return { turned, flat };
}

/**
 * Where each blurrier picture fades in on the screen of `pane` with the
 * hinge `open` of the way open, the turned screen seen out to `free` of the
 * way, or null where it does not show: none does with the blur off.
 */
export function paneBlurs(open: number, free = 1, pane: Pane = "inner"): (BlurFade | null)[] {
  const peak = blurOn() ? turnBlur(open, pane) : 0;
  const widths = blurWidths();
  return widths.slice(1).map((width, index) => blurFade(widths[index] ?? width, width, peak, free));
}

/**
 * How the half that turns, of `pane`, looks with the hinge `open` of the way
 * open, seen out to `free` of the way from the hinge to the picture's free
 * edge.
 */
export function paneLook(pane: Pane, open: number, free = 1): PaneLook {
  return { ...paneShades(pane, open, free), blurs: paneBlurs(open, free, pane) };
}

/** How dark a screen that turns with no Wipe gets turned edge on to the viewer: it faces away from the light over the viewer's shoulder. */
export const TILT_SHADE = 0.35;

/**
 * How the half that turns of a foldable with no Wipe looks, its face turned
 * `degrees` from facing the viewer: its page crisp, none of it blurred, and
 * one dark all over, more the further it is turned from the viewer.
 */
export function plainLook(degrees: number): PaneLook {
  const dark = fine(TILT_SHADE * (1 - Math.abs(Math.cos((degrees * Math.PI) / 180))));
  return { turned: [[0, dark]], flat: [[0, 0]], blurs: blurWidths().slice(1).map(() => null) };
}

/**
 * How far the page itself has taken over from the picture of it on the half
 * that turns, 0 to 1, with the frame laid out `drawn`: in the last `span`
 * of the way to that posture, where the half lies all but flat.
 */
export function handOver(open: number, drawn: PostureValue, span = HAND_OVER): number {
  return fine(clamp(drawn === "open" ? (open - (1 - span)) / span : (span - open) / span));
}
