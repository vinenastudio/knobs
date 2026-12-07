import { fine, type FoldLayout, type Pair, type Point } from "./fold";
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
 * Turned `degrees`, 0 open to 180 shut, it is seen in the fold's own css px
 * through this matrix, as each face's transform sees it.
 */
export function slabMatrix(layout: FoldLayout, degrees: number): Mat4 {
  const { x, y } = layout.pivots.inner;
  const view: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / layout.depth, 0, 0, 0, 1];
  return mat4Mul(mat4Mul(translate3(x, y, 0), view), mat4Mul(translate3(0, 0, -layout.thickness / 2), turn3(degrees, layout.across)));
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
 * The outline that lies inside both `a` and `b`: the nearer free edge, the
 * inner of each side, and the rounder of each corner, so a wall straight
 * between two faces of these outlines reaches past neither.
 */
export function outlineWithin(a: Outline, b: Outline): Outline {
  const reach = Math.min(a.reach, b.reach);
  const from = Math.max(a.from, b.from);
  const to = Math.max(from, Math.min(a.to, b.to));
  const most = (one: number, two: number) => Math.min(Math.max(one, two), reach, (to - from) / 2);
  return { reach, from, to, radii: [most(a.radii[0], b.radii[0]), most(a.radii[1], b.radii[1])] };
}

/** How many pieces each part of an outline is sampled in: a side, a corner, the free edge. */
const OUTLINE_SIDE = 6;
const OUTLINE_CORNER = 48;
const OUTLINE_EDGE = 32;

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

/** A point of an outline, out from the hinge and along it, in the solid's space: the half turns from the hinge to the left held across, else down. */
export function slabPoint([out, along]: Pair, z: number, across: boolean): Vec3 {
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
const WALL_OVERLAP = 0.5;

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
 * The side wall of the half that turns, as the solid between its open face,
 * `inner`, and its folded face, `outer`, `thickness` px apart: a piece
 * between each two points next to each other round the outlines, from the
 * open face's to the folded face's. None along the hinge.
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
    const run = scaled(add(sub(p1, p0), sub(q1, q0)), 0.5);
    const wide = length(run);
    if (wide < 1e-6) continue;
    const down = scaled(add(sub(q0, p0), sub(q1, p1)), 0.5);
    const middle = scaled(add(add(p0, p1), add(q0, q1)), 0.25);
    // Round the outline the inside is on its left, toward the hinge and between its sides: out is the way round to the right of it.
    const out = a1[0] - a0[0] + b1[0] - b0[0];
    const way = a1[1] - a0[1] + b1[1] - b0[1];
    const flat = slabPoint([way, -out], 0, across);
    const normal = scaled(flat, 1 / (length(flat) || 1));
    // Its front faces out: the way along it is turned round where it would face in.
    const along = scaled(run, (dot(cross(run, down), normal) > 0 ? 1 : -1) * (1 + (2 * WALL_OVERLAP) / wide));
    const origin = sub(sub(middle, scaled(along, 0.5)), scaled(down, 0.5));
    walls.push({ origin, along, down, normal, width: wide + 2 * WALL_OVERLAP, height: length(down) });
  }
  return walls;
}

/**
 * Where a piece of wall is drawn with the half turned `degrees`, 0 open to
 * 180 shut, as a css `matrix3d` from its own top left: as the faces are
 * seen, from the same point.
 */
export function wallMatrix(layout: FoldLayout, wall: Wall, degrees: number): Mat4 {
  const { origin, along, down, normal } = wall;
  const own: Mat4 = [
    ...scaled(along, 1 / wall.width), 0,
    ...scaled(down, 1 / wall.height), 0,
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
  const [x, y, z] = mat4Way(turn3(degrees, layout.across), wall.normal);
  const facing: Vec3 = over ? [-x, -y, z] : [x, y, z];
  const lamp = scaled(LAMP, 1 / length(LAMP));
  const half = add(lamp, [0, 0, 1]);
  const lit = Math.max(0, dot(facing, lamp));
  const sheen = Math.max(0, dot(facing, scaled(half, 1 / length(half)))) ** GLOSS;
  return fine(AMBIENT + DIFFUSE * lit + SHEEN * sheen);
}
