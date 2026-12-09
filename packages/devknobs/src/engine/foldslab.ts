import { faceDepth, fine, type FoldLayout, foldShare, foldSink, type Pair, type Point, type Stretch, UNSTRETCHED } from "./fold";
import type { Rect } from "./mock";
import type { Corners } from "./morph";

/**
 * The half of a foldable that turns, as a solid: its open face and its folded
 * one the half's thickness apart, and the side wall between them. Everything
 * here is pure: the frame draws it.
 */

/** A point or a way in space, in css px: x right, y down, z toward the viewer. */
export type Vec3 = readonly [number, number, number];

/** A css 4 by 4 matrix, column by column, as `matrix3d` takes it. */
export type Mat4 = readonly number[];

/** `a` then `b` applied to what `b` is applied to first: the product a b. */
export function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out: number[] = [];
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[col * 4 + k] ?? 0);
      out.push(sum);
    }
  }
  return out;
}

function translate3(x: number, y: number, z: number): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

/** The turn css's `rotateY`, held across, else its `rotateX`, by `degrees`. */
function turn3(degrees: number, across: boolean): Mat4 {
  const angle = (degrees * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return across ? [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1] : [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}

/** A point through a matrix, and where it is then seen on the screen, perspective divided out. */
export function mat4Point(matrix: Mat4, point: Vec3): Point {
  const at = (row: number) =>
    (matrix[row] ?? 0) * point[0] + (matrix[4 + row] ?? 0) * point[1] + (matrix[8 + row] ?? 0) * point[2] + (matrix[12 + row] ?? 0);
  const w = at(3);
  return { x: at(0) / w, y: at(1) / w };
}

/** A way turned by a matrix with no perspective in it, as a normal is. */
function mat4Way(matrix: Mat4, way: Vec3): Vec3 {
  const at = (row: number) => (matrix[row] ?? 0) * way[0] + (matrix[4 + row] ?? 0) * way[1] + (matrix[8 + row] ?? 0) * way[2];
  return [at(0), at(1), at(2)];
}

/**
 * The half that turns as a solid, from the line it turns about, half way
 * through its thickness at the hinge: x right, y down, z toward the viewer
 * with the half lying open. Its open face is half the thickness toward the
 * viewer, and its folded face as far the other way, mirrored across the hinge.
 * Turned `degrees`, 0 open to 180 shut, about the line `faceDepth` has, it is
 * seen in the fold's own css px through this matrix, as each face's
 * transform sees it.
 */
export function slabMatrix(layout: FoldLayout, degrees: number): Mat4 {
  const { x, y } = layout.pivots.inner;
  const view: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / layout.depth, 0, 0, 0, 1];
  const half = layout.thickness / 2;
  // As the open face's transform has it, from that face half the thickness up.
  const { lift } = faceDepth(layout.thickness, layout.onFace, 0);
  const sink = layout.onFace ? foldSink(layout.thickness, degrees) : half;
  return mat4Mul(mat4Mul(translate3(x, y, 0), view), mat4Mul(translate3(0, 0, -sink), mat4Mul(turn3(degrees, layout.across), translate3(0, 0, lift - half))));
}

/**
 * The turning half's outline in the hinge's own terms: how far its free edge
 * is from the hinge, where its sides cross the hinge, from and to, measured
 * along it from the point it turns about, and the radii of its two corners at
 * the free edge, the one at `from` first. Its corners at the hinge are square.
 */
export interface Outline {
  reach: number;
  from: number;
  to: number;
  radii: readonly [number, number];
}

/**
 * A side's outline, its body `rect` with corners `radii`, in the side's own
 * css px, turning about `pivot`: the open screen's half, `inner`, beyond the
 * hinge from the folded body, or the folded body, `outer`, which lies the
 * other side of it.
 */
export function outlineOf(rect: Rect, radii: Corners, pivot: Point, across: boolean, side: "inner" | "outer"): Outline {
  const [topLeft, topRight, bottomRight, bottomLeft] = radii;
  const inner = side === "inner";
  const reach = across
    ? inner
      ? pivot.x - rect.x
      : rect.x + rect.width - pivot.x
    : inner
      ? rect.y + rect.height - pivot.y
      : pivot.y - rect.y;
  const from = across ? rect.y - pivot.y : rect.x - pivot.x;
  const to = from + (across ? rect.height : rect.width);
  const pair = across ? (inner ? [topLeft, bottomLeft] : [topRight, bottomRight]) : inner ? [bottomLeft, bottomRight] : [topLeft, topRight];
  const most = (radius = 0) => Math.max(0, Math.min(radius, reach, (to - from) / 2));
  return { reach: Math.max(0, reach), from, to, radii: [most(pair[0]), most(pair[1])] };
}

/**
 * The solid's outline with the half turned `degrees`, 0 open to 180 shut:
 * the open face's, `inner`, up to a right angle, while that face is the one
 * in sight, the folded face's, `outer`, shut, and between, each part of it
 * as far from the one to the other as `foldShare` has it, so it changes
 * smoothly with the angle, corners too.
 */
export function slabOutline(inner: Outline, outer: Outline, degrees: number): Outline {
  const share = foldShare(degrees);
  const mix = (a: number, b: number) => a + (b - a) * share;
  return {
    reach: mix(inner.reach, outer.reach),
    from: mix(inner.from, outer.from),
    to: mix(inner.to, outer.to),
    radii: [mix(inner.radii[0], outer.radii[0]), mix(inner.radii[1], outer.radii[1])],
  };
}

/** The stretch that lays the outline `own` on `onto`: its free edge on `onto`'s, its sides on `onto`'s, the hinge where it is. */
export function stretchOnto(own: Outline, onto: Outline): Stretch {
  const along = own.to > own.from ? (onto.to - onto.from) / (own.to - own.from) : 1;
  return { out: own.reach > 0 ? onto.reach / own.reach : 1, along, shift: onto.from - own.from * along };
}

/** The solid's outline with the half turned some angle, and how each face of it is stretched then, so both lie on that outline. */
export interface Slab {
  outline: Outline;
  inner: Stretch;
  outer: Stretch;
}

/**
 * The half that turns as a solid `degrees` turned, 0 open to 180 shut: each
 * face stretched onto `slabOutline`, a little, about the point it turns
 * about, so the open face, the folded one and the wall between share one
 * outline at every angle, and each face is cut to it. The open face is its
 * own size and shape up to a right angle, as long as it is in sight, and the
 * folded face shut.
 */
export function slabAt(inner: Outline, outer: Outline, degrees: number): Slab {
  const blended = slabOutline(inner, outer, degrees);
  const stretched = { inner: stretchOnto(inner, blended), outer: stretchOnto(outer, blended) };
  if (degrees <= 90) return { outline: blended, ...stretched };
  // Past a right angle the folded face is the one in sight: no corner of the outline is sharper than its own, stretched, so none of its body falls short of the wall.
  const most = Math.max(stretched.outer.out, stretched.outer.along);
  const round = (corner: 0 | 1) => Math.min(Math.max(blended.radii[corner], outer.radii[corner] * most), blended.reach, (blended.to - blended.from) / 2);
  return { outline: { ...blended, radii: [round(0), round(1)] }, ...stretched };
}

/**
 * The outline inside both `a` and `b`: the nearer free edge, the inner of
 * each side, and the rounder of each corner, so a wall straight between two
 * faces of these outlines reaches past neither. The Duo's wall goes round it.
 */
export function outlineWithin(a: Outline, b: Outline): Outline {
  const reach = Math.min(a.reach, b.reach);
  const from = Math.max(a.from, b.from);
  const to = Math.max(from, Math.min(a.to, b.to));
  const most = (one: number, two: number) => Math.min(Math.max(one, two), reach, (to - from) / 2);
  return { reach, from, to, radii: [most(a.radii[0], b.radii[0]), most(a.radii[1], b.radii[1])] };
}

/** A point of an outline, out from the hinge and along it, as `stretch` lays it. */
export function stretchPair([out, along]: Pair, stretch: Stretch): Pair {
  return [out * stretch.out, along * stretch.along + stretch.shift];
}

/**
 * A point of an outline, out from the hinge and along it, in a face's own
 * css px: the open face's half, `inner`, lies beyond the hinge from the folded
 * body, `outer`, which turns from its own pivot the other way.
 */
export function outlineAt([out, along]: Pair, pivot: Point, across: boolean, side: "inner" | "outer"): Point {
  const sign = side === "inner" ? -1 : 1;
  return across ? { x: pivot.x + sign * out, y: pivot.y + along } : { x: pivot.x + along, y: pivot.y - sign * out };
}

/** A point of an outline as it lay before `stretch` laid it where it is. */
export function unstretchPair([out, along]: Pair, stretch: Stretch): Pair {
  return [out / stretch.out, (along - stretch.shift) / stretch.along];
}

/**
 * A face cut to `outline`, as a css `polygon` in its own css px, the face
 * stretched as `stretch` has it: so once stretched, it is cut to the outline
 * exactly at its corners. Its straight sides and free edge go `room` px
 * further, which holds nothing of the body but its buttons, so they stay on
 * it as it turns. Its hinge side goes `past` px past the hinge.
 */
/** How many segments each rounded corner of a face's css clip path uses: keeps chord error under 0.04 px with far fewer vertices than wall sampling. */
const CLIP_CORNER = 24;

export function outlineClip(
  outline: Outline,
  pivot: Point,
  across: boolean,
  side: "inner" | "outer",
  past: number,
  stretch: Stretch = UNSTRETCHED,
  room = 0,
): string {
  const { reach, from, to, radii } = outline;
  const [first, last] = radii;
  const firstArc: Pair[] = [];
  for (let step = 0; step <= CLIP_CORNER; step++) {
    const angle = (-Math.PI / 2) * (1 - step / CLIP_CORNER);
    firstArc.push([reach - first + first * Math.cos(angle), from + first + first * Math.sin(angle)]);
  }
  const lastArc: Pair[] = [];
  for (let step = 0; step <= CLIP_CORNER; step++) {
    const angle = (Math.PI / 2) * (step / CLIP_CORNER);
    lastArc.push([reach - last + last * Math.cos(angle), to - last + last * Math.sin(angle)]);
  }
  const points: Pair[] = [
    [-past * stretch.out, from - room],
    [0, from - room],
    ...(room > 0 ? [[reach - first, from - room] as Pair] : []),
    ...firstArc,
    ...(room > 0 ? [[reach + room, from + first] as Pair, [reach + room, to - last] as Pair] : []),
    ...lastArc,
    ...(room > 0 ? [[reach - last, to + room] as Pair] : []),
    [0, to + room],
    [-past * stretch.out, to + room],
  ];
  const css = (value: number) => `${Math.round(value * 1000) / 1000}px`;
  return `polygon(${points
    .map((pair) => outlineAt(unstretchPair(pair, stretch), pivot, across, side))
    .map(({ x, y }) => `${css(x)} ${css(y)}`)
    .join(", ")})`;
}

/** How many pieces each part of an outline is sampled in: a side, a corner, the free edge. */
const OUTLINE_SIDE = 6;
const OUTLINE_CORNER = 48;
const OUTLINE_EDGE = 32;

/** How many pieces of wall go round an outline. */
const PIECES = 2 * OUTLINE_SIDE + 2 * OUTLINE_CORNER + OUTLINE_EDGE;

/**
 * The pieces of wall, by their place round the outline, whose middle has an
 * antenna's break across the frame: on each side near the free edge, and on
 * the free edge near each end, as on Samsung's foldables.
 */
export const ANTENNA: readonly number[] = [OUTLINE_SIDE - 2, OUTLINE_SIDE + OUTLINE_CORNER + 2].flatMap((index) => [index, PIECES - 1 - index]);

/**
 * Points round an outline as how far out from the hinge and where along it,
 * from where its `from` side leaves the hinge, round its two corners and its
 * free edge, back to the hinge on its `to` side. Any two outlines have as
 * many, the nth of each at the same place round them, the corners sampled
 * finer than the straight parts.
 */
export function outlinePoints(outline: Outline): Pair[] {
  const { reach, from, to, radii } = outline;
  const [first, last] = radii;
  const points: Pair[] = [];
  for (let step = 0; step < OUTLINE_SIDE; step++) points.push([((reach - first) * step) / OUTLINE_SIDE, from]);
  for (let step = 0; step < OUTLINE_CORNER; step++) {
    const angle = (-Math.PI / 2) * (1 - step / OUTLINE_CORNER);
    points.push([reach - first + first * Math.cos(angle), from + first + first * Math.sin(angle)]);
  }
  for (let step = 0; step < OUTLINE_EDGE; step++) {
    points.push([reach, from + first + ((to - last - from - first) * step) / OUTLINE_EDGE]);
  }
  for (let step = 0; step < OUTLINE_CORNER; step++) {
    const angle = (Math.PI / 2) * (step / OUTLINE_CORNER);
    points.push([reach - last + last * Math.cos(angle), to - last + last * Math.sin(angle)]);
  }
  for (let step = 0; step <= OUTLINE_SIDE; step++) points.push([(reach - last) * (1 - step / OUTLINE_SIDE), to]);
  return points;
}

/**
 * A point of an outline, out from the hinge and along it, in the solid's
 * space, as `stretch` lays it: the half turns from the hinge to the left held
 * across, else down.
 */
export function slabPoint(pair: Pair, z: number, across: boolean, stretch: Stretch = UNSTRETCHED): Vec3 {
  const [out, along] = stretchPair(pair, stretch);
  return across ? [-out, along, z] : [along, out, z];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scaled(a: Vec3, by: number): Vec3 {
  return [a[0] * by, a[1] * by, a[2] * by];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function length(a: Vec3): number {
  return Math.sqrt(dot(a, a));
}

/** How far each piece of the wall reaches over its neighbors, along the outline, in css px, so no seam shows between two. */
export const WALL_OVERLAP = 0.5;

/**
 * One piece of the solid's side wall, from the open face's outline to the
 * folded face's, as a box drawn `width` by `height` css px and laid in the
 * solid's space: its top left on `origin`, its top edge along `along` and
 * its left edge along `down`, so its front, which css draws, faces `normal`,
 * out of the solid.
 */
export interface Wall {
  origin: Vec3;
  along: Vec3;
  down: Vec3;
  normal: Vec3;
  width: number;
  height: number;
}

/**
 * A piece of wall with its rim on the face `rim` names, the one in sight,
 * drawn `lip` px in from the face's edge, in the face, so the wall's edge
 * lies under that face rather than on the face's own edge: two soft edges on
 * one line let what is behind show through as a hairline. Drawn under the
 * faces, the lip is hidden by the face.
 */
export function lipped(wall: Wall, lip: number, rim: "inner" | "outer"): Wall {
  const inward = scaled(wall.normal, -lip);
  const origin = rim === "inner" ? add(wall.origin, inward) : wall.origin;
  const down = rim === "inner" ? sub(wall.down, inward) : add(wall.down, inward);
  return { ...wall, origin, down, height: length(down) };
}

/**
 * The side wall of the half that turns, as the solid between its open face,
 * `inner`, and its folded face, `outer`, `thickness` px apart: a piece
 * between each two points next to each other round the outlines, from the
 * open face's to the folded face's, its rim on the open face's outline
 * exactly. With one outline for both, as `slabAt` has the solid, each piece
 * is a strip square across the thickness. None along the hinge.
 */
export function slabWalls(inner: Outline, outer: Outline, thickness: number, across: boolean): Wall[] {
  const near = outlinePoints(inner);
  const far = outlinePoints(outer);
  const walls: Wall[] = [];
  for (let index = 0; index + 1 < near.length; index++) {
    const [a0, a1, b0, b1] = [near[index], near[index + 1], far[index], far[index + 1]];
    if (!a0 || !a1 || !b0 || !b1) continue;
    const p0 = slabPoint(a0, thickness / 2, across);
    const p1 = slabPoint(a1, thickness / 2, across);
    const q0 = slabPoint(b0, -thickness / 2, across);
    const q1 = slabPoint(b1, -thickness / 2, across);
    const down = scaled(add(sub(q0, p0), sub(q1, p1)), 0.5);
    // A piece is a parallelogram, laid on the open face's outline exactly.
    const [start, end] = [p0, p1];
    const run = sub(end, start);
    const wide = length(run);
    // A corner with no radius has pieces of no length: kept, drawn as nothing, so the pieces stay the same in number at every angle.
    const unit = wide > 1e-6 ? scaled(run, 1 / wide) : scaled(run, 0);
    // Round the outline the inside is on its left, toward the hinge and between its sides: out is the way round to the right of it.
    const out = a1[0] - a0[0] + b1[0] - b0[0];
    const way = a1[1] - a0[1] + b1[1] - b0[1];
    const flat = slabPoint([way, -out], 0, across);
    const normal = scaled(flat, 1 / (length(flat) || 1));
    // Its front faces out: the way along it is turned round where it would face in.
    const forward = dot(cross(run, down), normal) > 0;
    const along = scaled(unit, (forward ? 1 : -1) * (wide + 2 * WALL_OVERLAP));
    const origin = forward ? sub(start, scaled(unit, WALL_OVERLAP)) : add(end, scaled(unit, WALL_OVERLAP));
    walls.push({ origin, along, down, normal, width: wide + 2 * WALL_OVERLAP, height: length(down) });
  }
  return walls;
}

/**
 * Where a piece of wall is drawn with the half turned `degrees`, 0 open to
 * 180 shut, as a css `matrix3d` from its own top left: as the faces are
 * seen, from the same point. Its box is drawn `box` css px, which the matrix
 * lays on the piece whatever its size now.
 */
export function wallMatrix(layout: FoldLayout, wall: Wall, degrees: number, box: { width: number; height: number } = wall): Mat4 {
  const { origin, along, down, normal } = wall;
  const own: Mat4 = [
    ...scaled(along, 1 / box.width), 0,
    ...scaled(down, 1 / box.height), 0,
    ...normal, 0,
    ...origin, 1,
  ];
  return mat4Mul(slabMatrix(layout, degrees), own);
}

/** A matrix as css `matrix3d`, each number to a millionth of its size. */
export function matrix3d(matrix: Mat4): string {
  return `matrix3d(${matrix.map((value) => Number(value.toPrecision(7))).join(", ")})`;
}

/**
 * Where the light on the wall comes from, out of the screen: from the upper
 * left and in front, as a lamp over the shoulder. Its share of light comes
 * on top of what lights every side the same.
 */
const LAMP: Vec3 = [-0.45, -0.55, 0.7];
const AMBIENT = 0.5;
const DIFFUSE = 0.55;
const SHEEN = 0.5;
const GLOSS = 24;

/**
 * How bright a piece of wall is with the half turned `degrees`, 1 as it is
 * drawn: the light that falls on it as it faces now, and a sheen where it
 * throws the lamp's light at the viewer. Laid out turned half round, `over`,
 * the lamp is still at the upper left of what the viewer sees.
 */
export function wallLight(layout: FoldLayout, wall: Wall, degrees: number, over = false): number {
  const facing = seenWay(layout, wall.normal, degrees, over);
  const lamp = scaled(LAMP, 1 / length(LAMP));
  const lit = Math.max(0, dot(facing, lamp));
  const sheen = Math.max(0, dot(facing, glint())) ** GLOSS;
  return fine(AMBIENT + DIFFUSE * lit + SHEEN * sheen);
}

/** A way of the solid as the viewer sees it with the half turned `degrees`, laid out turned half round where `over`. */
function seenWay(layout: FoldLayout, way: Vec3, degrees: number, over: boolean): Vec3 {
  const [x, y, z] = mat4Way(turn3(degrees, layout.across), way);
  return over ? [-x, -y, z] : [x, y, z];
}

/** The way halfway between the lamp's and the viewer's: a surface facing it throws the lamp's light at the viewer. */
function glint(): Vec3 {
  const half = add(scaled(LAMP, 1 / length(LAMP)), [0, 0, 1]);
  return scaled(half, 1 / length(half));
}

/**
 * How round the frame is across its thickness: its surface turns this far,
 * in radians, from facing straight out at its middle to each rim, where it
 * meets the glass of a face.
 */
const RAIL_ROUND = 1.05;
const RAIL_GLOSS = 6;

/**
 * Where the lamp's glint lies across a piece of wall with the half turned
 * `degrees`, as a share of the way from the open face's rim, 0, to the folded
 * face's, 1, and how bright it is there, 0 to 1. The frame is round across, so
 * the glint is where its surface faces halfway between the lamp and the
 * viewer, and it rolls across as the half turns. Past either rim it is off
 * the piece.
 */
export function wallShine(layout: FoldLayout, wall: Wall, degrees: number, over = false): { at: number; strength: number } {
  const half = glint();
  const out = dot(seenWay(layout, wall.normal, degrees, over), half);
  const up = dot(seenWay(layout, [0, 0, 1], degrees, over), half);
  const best = Math.atan2(up, out);
  const turn = Math.max(-RAIL_ROUND, Math.min(RAIL_ROUND, best));
  const strength = Math.max(0, out * Math.cos(turn) + up * Math.sin(turn)) ** RAIL_GLOSS;
  return { at: fine((RAIL_ROUND - best) / (2 * RAIL_ROUND)), strength: fine(strength) };
}
