import { describe, expect, test } from "bun:test";
import { bezelMock } from "../src/engine/bezels";
import { deviceOf, foldOrientation, screenOf, turn } from "../src/engine/devices";
import { faceEdge, foldFrame, type FoldLayout, foldLayout, type FoldSide, type Point, seenAt, stretchCss, UNSTRETCHED } from "../src/engine/fold";
import { flipMock } from "../src/engine/foldflip";
import {
  mat4Point,
  lipped,
  type Outline,
  outlineAt,
  outlineClip,
  outlineOf,
  outlinePoints,
  slabAt,
  slabMatrix,
  slabOutline,
  slabPoint,
  slabWalls,
  stretchOnto,
  stretchPair,
  type Wall,
  WALL_OVERLAP,
  wallMatrix,
  wallShine,
} from "../src/engine/foldslab";
import { corners } from "../src/engine/mockdraw";
import type { OrientationValue } from "../src/types";

/** A foldable's two sides as `foldDevice` lays them out, held `held` folded: turned half round where it turns them. */
function foldOf(id: string, held: OrientationValue): { layout: FoldLayout; inner: Outline; outer: Outline } {
  const device = deviceOf(id);
  const closed = device && screenOf(device.postures?.closed.id ?? "");
  const open = device && screenOf(device.postures?.open.id ?? "");
  if (!device || !closed || !open) throw new Error(`no foldable ${id}`);
  const horizontal = device.hinge === "horizontal";
  const across = horizontal ? held !== "portrait" : held === "portrait";
  const flip = !across && (horizontal || closed.clockwise === true);
  const side = (id: string, orientation: OrientationValue): FoldSide & { mock: NonNullable<ReturnType<typeof bezelMock>> } => {
    const size = turn(screenOf(id) ?? { width: 0, height: 0 }, orientation);
    const drawn = bezelMock(id, orientation);
    if (!drawn) throw new Error(`no bezel for ${id}`);
    const mock = flip ? flipMock(drawn) : drawn;
    return { mock, body: mock, size, screen: { x: 0, y: 0, ...size } };
  };
  const shut = side(closed.id, held);
  const unfolded = side(open.id, foldOrientation(closed, open, held));
  const layout = foldLayout(shut, unfolded, across, device.thickness, device.wipe !== true);
  const inner = outlineOf(unfolded.mock.body, corners(unfolded.mock.bodyRadius), layout.pivots.inner, across, "inner");
  const outer = outlineOf(shut.mock.body, corners(shut.mock.bodyRadius), layout.pivots.outer, across, "outer");
  return { layout, inner, outer };
}

/** How far `point` lies outside the polygon `round`, and as a negative number how far inside it. */
function beyond(point: Point, round: Point[]): number {
  let inside = false;
  let nearest = Infinity;
  for (let index = 0, last = round.length - 1; index < round.length; last = index++) {
    const a = round[index];
    const b = round[last];
    if (!a || !b) continue;
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    nearest = Math.min(nearest, toSegment(point, a, b));
  }
  return inside ? -nearest : nearest;
}

function toSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const share = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point.x - a.x - share * dx, point.y - a.y - share * dy);
}

/** How far `point` is from the line through `points` in turn. */
function offLine(point: Point, points: Point[]): number {
  let nearest = Infinity;
  for (let index = 0; index + 1 < points.length; index++) {
    const a = points[index];
    const b = points[index + 1];
    if (a && b) nearest = Math.min(nearest, toSegment(point, a, b));
  }
  return nearest;
}

/**
 * The outline of the face that faces the viewer with the half turned
 * `degrees`, as production draws it: its body keeps a static `outlineClip`
 * built once from its own outline (`faces[side]`), then stretches and turns by
 * its css transform, as `seenAt` sees it.
 */
function faceSeen(layout: FoldLayout, faces: { inner: Outline; outer: Outline }, degrees: number): Point[] {
  const slab = slabAt(faces.inner, faces.outer, degrees);
  const side = degrees < 90 ? "inner" : "outer";
  const { across, depth, thickness, pivots, shut } = layout;
  const pivot = pivots[side];
  const clip = outlineClip(faces[side], pivot, across, side, 1);
  // Its hinge side, past the hinge, is not round the wall.
  const cut = Array.from(clip.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g), ([, x, y]) => ({ x: Number(x), y: Number(y) })).slice(1, -1);
  const flat = side === "inner" ? { x: 0, y: 0 } : shut;
  return cut.map((point) => {
    const seen = seenAt(point, pivot, side === "inner" ? degrees : degrees - 180, across, depth, thickness, slab[side], layout.onFace);
    return { x: seen.x + flat.x, y: seen.y + flat.y };
  });
}

/** The wall round the solid's outline with the half turned `degrees`, as the frame lays it. */
function wallsAt(layout: FoldLayout, faces: { inner: Outline; outer: Outline }, degrees: number): Wall[] {
  const { outline } = slabAt(faces.inner, faces.outer, degrees);
  return slabWalls(outline, outline, layout.thickness, layout.across);
}

/** Does a piece of wall face the viewer, its corners going round as they do drawn flat? */
function facing(seen: Point[]): boolean {
  let area = 0;
  for (let index = 0; index < seen.length; index++) {
    const a = seen[index];
    const b = seen[(index + 1) % seen.length];
    if (a && b) area += a.x * b.y - b.x * a.y;
  }
  return area > 0;
}

/** A piece's corners as drawn: its rim on the open face, then on the folded one. */
function cornersOf(layout: FoldLayout, wall: Wall, degrees: number): { near: Point[]; far: Point[]; all: Point[] } {
  const matrix = wallMatrix(layout, wall, degrees);
  const at = (x: number, y: number) => mat4Point(matrix, [x, y, 0]);
  const near = [at(0, 0), at(wall.width, 0)];
  const far = [at(wall.width, wall.height), at(0, wall.height)];
  return { near, far, all: [...near, ...far] };
}

const FOLDABLES = ["galaxy-z-fold-7", "galaxy-z-fold-8", "galaxy-z-flip-8", "iphone-duo"];
const SAMSUNG = ["galaxy-z-fold-7", "galaxy-z-fold-8", "galaxy-z-flip-8"];
const HELD: OrientationValue[] = ["portrait", "landscape"];
const ANGLES = [0.5, 1, 45, 75, 82, 90, 98, 105, 113, 135, 179, 179.5];
/** Angles where a face is in sight: at 90 degrees both faces are hidden by `foldFrame`. */
const VISIBLE = ANGLES.filter((degrees) => degrees !== 90);
/** How close, in css px, the wall and the open face in sight must meet. */
const FLUSH = 0.05;
/**
 * How close, in css px, the wall and the folded face in sight must meet with a
 * static outer clip: stretching `outer`'s static corner radii onto the blended
 * slab outline leaves at most ~0.26 px at mid-fold outer angles (e.g. Flip 8
 * at 113 degrees) in trade for never mutating a 3D layer's clip-path per frame.
 */
const STATIC_OUTER_FLUSH = 0.35;

describe("the half that turns as one solid", () => {
  test("blends its outline from the open face's to the folded face's as it turns, and stretches each face onto it", () => {
    const inner = { reach: 460, from: -510, to: 510, radii: [20, 20] as const };
    const outer = { reach: 452, from: -501, to: 499, radii: [22, 18] as const };
    expect(slabOutline(inner, outer, 0)).toEqual(inner);
    expect(slabOutline(inner, outer, 60)).toEqual(inner);
    expect(slabOutline(inner, outer, 90)).toEqual(inner);
    expect(slabOutline(inner, outer, 135)).toEqual({ reach: 456, from: -505.5, to: 504.5, radii: [21, 19] });
    expect(slabOutline(inner, outer, 180)).toEqual(outer);
    const onto = stretchOnto(inner, outer);
    expect(stretchPair([460, -510], onto)).toEqual([452, -501]);
    const [, to] = stretchPair([460, 510], onto);
    expect(to).toBeCloseTo(499, 9);
    expect(slabAt(inner, outer, 0).inner).toEqual(UNSTRETCHED);
    expect(slabAt(inner, outer, 180).outer).toEqual(UNSTRETCHED);
  });

  test("draws a face's stretch in css as seenAt sees it", () => {
    const stretch = { out: 1.02, along: 0.985, shift: -1.25 };
    expect(stretchCss(stretch, true)).toBe("translate(0px, -1.25px) scale(1.02, 0.985)");
    expect(stretchCss(stretch, false)).toBe("translate(-1.25px, 0px) scale(0.985, 1.02)");
    const pivot = { x: 400, y: 300 };
    for (const across of [true, false]) {
      // Flat and seen from far off, a point lands where the stretch puts it.
      const seen = seenAt({ x: 100, y: 500 }, pivot, 0, across, 1e12, 20, stretch);
      const [x, y] = across ? [-300 * 1.02, 200 * 0.985 - 1.25] : [-300 * 0.985 - 1.25, 200 * 1.02];
      expect(seen.x - pivot.x).toBeCloseTo(x, 6);
      expect(seen.y - pivot.y).toBeCloseTo(y, 6);
    }
  });

  for (const id of SAMSUNG) {
    for (const held of HELD) {
      const { layout, inner, outer } = foldOf(id, held);
      const faces = { inner, outer };

      test(`${id} folded ${held}: each face is as drawn at its own end, its corners as round as its own`, () => {
        expect(slabAt(inner, outer, 0).inner).toEqual(UNSTRETCHED);
        expect(slabAt(inner, outer, 180).outer).toEqual(UNSTRETCHED);
        expect(slabAt(inner, outer, 0).outline).toEqual(inner);
        expect(slabAt(inner, outer, 180).outline).toEqual(outer);
      });

      test(`${id} folded ${held}: keeps the open face its own size, its edge at the hinge on the half that stays, all the way to a right angle`, () => {
        const { across, depth, thickness, pivots } = layout;
        for (let degrees = 1; degrees <= 89; degrees++) {
          expect(slabAt(inner, outer, degrees).inner).toEqual(UNSTRETCHED);
          const matrix = slabMatrix(layout, degrees);
          // The open face's two corners at the hinge, as the half that stays has them.
          for (const along of [inner.from, inner.to]) {
            const still = outlineAt([0, along], pivots.inner, across, "inner");
            const css = seenAt(still, pivots.inner, degrees, across, depth, thickness, UNSTRETCHED, true);
            const solid = mat4Point(matrix, slabPoint([0, along], thickness / 2, across));
            for (const seen of [css, solid]) {
              expect(Math.abs(seen.x - still.x)).toBeLessThanOrEqual(FLUSH);
              expect(Math.abs(seen.y - still.y)).toBeLessThanOrEqual(FLUSH);
            }
          }
        }
      });

      test(`${id} folded ${held}: hands over from the open face to the folded one at a right angle with no jump in reach and sides`, () => {
        const [before, after] = [slabAt(inner, outer, 90 - 1e-6), slabAt(inner, outer, 90 + 1e-6)];
        expect(after.outline.reach).toBeCloseTo(before.outline.reach, 6);
        expect(after.outline.from).toBeCloseTo(before.outline.from, 6);
        expect(after.outline.to).toBeCloseTo(before.outline.to, 6);
        for (const point of outlinePoints(before.outline).filter((_, index) => index % 9 === 0)) {
          for (const z of [layout.thickness / 2, -layout.thickness / 2]) {
            const a = mat4Point(slabMatrix(layout, 90 - 1e-6), slabPoint(point, z, layout.across));
            const b = mat4Point(slabMatrix(layout, 90 + 1e-6), slabPoint(point, z, layout.across));
            expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-3);
          }
        }
      });

      test(`${id} folded ${held}: steps its corner radii at a right angle by under 3 px, where neither face is in view, only the wall`, () => {
        const [before, after] = [slabAt(inner, outer, 90 - 1e-6), slabAt(inner, outer, 90 + 1e-6)];
        for (const index of [0, 1]) expect(Math.abs(after.outline.radii[index] - before.outline.radii[index])).toBeLessThan(3);
        // Each face leaves sight before the step and comes back only after it.
        const at = (degrees: number) => foldFrame(layout, 1 - degrees / 180);
        expect(at(90).inner).toBeNull();
        expect(at(90).outer).toBeNull();
        expect(180 - faceEdge(layout)).toBeGreaterThan(90);
      });

      test(`${id} folded ${held}: sees each face where its css transform, stretched, puts it`, () => {
        const { across, depth, thickness, pivots, shut } = layout;
        for (const degrees of [20, 75, 105, 160]) {
          const side = degrees < 90 ? "inner" : "outer";
          const outline = side === "inner" ? inner : outer;
          const stretch = slabAt(inner, outer, degrees)[side];
          const pivot = pivots[side];
          const turned = side === "inner" ? degrees : degrees - 180;
          const flat = side === "inner" ? { x: 0, y: 0 } : shut;
          for (const pair of outlinePoints(outline).filter((_, index) => index % 17 === 0)) {
            const own = outlineAt(pair, pivot, across, side);
            const css = seenAt(own, pivot, turned, across, depth, thickness, stretch, layout.onFace);
            const solid = mat4Point(slabMatrix(layout, degrees), slabPoint(pair, side === "inner" ? thickness / 2 : -thickness / 2, across, stretch));
            expect(css.x + flat.x).toBeCloseTo(solid.x, 6);
            expect(css.y + flat.y).toBeCloseTo(solid.y, 6);
          }
        }
      });

      test(`${id} folded ${held}: meets the face in sight on one outline, with no step, at every visible angle`, () => {
        for (const degrees of VISIBLE) {
          const side = degrees < 90 ? "inner" : "outer";
          const limit = side === "inner" ? FLUSH : STATIC_OUTER_FLUSH;
          const face = faceSeen(layout, faces, degrees);
          const rims: Point[][] = [];
          for (const wall of wallsAt(layout, faces, degrees)) {
            if (wall.width <= 2 * WALL_OVERLAP + 1e-9) continue;
            const matrix = wallMatrix(layout, wall, degrees);
            // Its rim on the face in sight, the overlap with its neighbors left out.
            const y = side === "inner" ? 0 : wall.height;
            const rim = [mat4Point(matrix, [WALL_OVERLAP, y, 0]), mat4Point(matrix, [wall.width - WALL_OVERLAP, y, 0])];
            for (const point of rim) expect(offLine(point, face)).toBeLessThanOrEqual(limit);
            rims.push(rim);
          }
          // And the face reaches nowhere past the wall's rim: every point of its outline is on it.
          for (const point of face) expect(Math.min(...rims.map((rim) => offLine(point, rim)))).toBeLessThanOrEqual(limit);
        }
      });

      test(`${id} folded ${held}: cuts the face in sight inside its own body, stretched, so no gap shows between face and wall`, () => {
        for (const degrees of [...ANGLES, ...Array.from({ length: 45 }, (_, step) => 91 + 2 * step)]) {
          const slab = slabAt(inner, outer, degrees);
          // Square to the screen neither face is in sight, and the open face is the last that was.
          const side = degrees <= 90 ? "inner" : "outer";
          const own = outlinePoints(faces[side]).map((pair) => {
            const [x, y] = stretchPair(pair, slab[side]);
            return { x, y };
          });
          // Closed along the hinge, so the outline is a shape.
          for (const [x, y] of outlinePoints(slab.outline)) expect(beyond({ x, y }, own)).toBeLessThanOrEqual(1e-4);
        }
      });

      test(`${id} folded ${held}: draws the wall's lip, past its rim, under the face in sight only`, () => {
        for (const degrees of [20, 45, 75, 105, 135, 160]) {
          const rim = degrees < 90 ? "inner" : "outer";
          const face = faceSeen(layout, faces, degrees);
          for (const wall of wallsAt(layout, faces, degrees)) {
            // A piece turned away is not drawn, its lip with it.
            if (wall.width <= 2 * WALL_OVERLAP + 1e-9 || !facing(cornersOf(layout, wall, degrees).all)) continue;
            const lip = lipped(wall, 1, rim);
            const matrix = wallMatrix(layout, lip, degrees);
            // The lip's edge, the overlap with its neighbors left out.
            const y = rim === "inner" ? 0 : lip.height;
            for (const x of [WALL_OVERLAP, wall.width / 2, wall.width - WALL_OVERLAP]) expect(beyond(mat4Point(matrix, [x, y, 0]), face)).toBeLessThanOrEqual(FLUSH);
          }
        }
      });

      test(`${id} folded ${held}: the wall in sight never cuts into the face in sight, as a solid's does not`, () => {
        for (const degrees of VISIBLE) {
          const limit = degrees < 90 ? FLUSH : STATIC_OUTER_FLUSH;
          const face = faceSeen(layout, faces, degrees);
          for (const wall of wallsAt(layout, faces, degrees)) {
            const { all } = cornersOf(layout, wall, degrees);
            if (!facing(all)) continue;
            for (const point of all) expect(beyond(point, face)).toBeGreaterThanOrEqual(-limit);
          }
        }
      });

      test(`${id} folded ${held}: shows the wall no wider past the face than the half's edge near open or shut`, () => {
        for (const degrees of [0.5, 1, 179, 179.5]) {
          const face = faceSeen(layout, faces, degrees);
          const edge = layout.thickness * Math.sin((Math.min(degrees, 180 - degrees) * Math.PI) / 180) + WALL_OVERLAP;
          for (const wall of wallsAt(layout, faces, degrees)) {
            const { all } = cornersOf(layout, wall, degrees);
            if (!facing(all)) continue;
            for (const point of all) expect(beyond(point, face)).toBeLessThanOrEqual(edge);
          }
        }
      });
    }
  }

  test("would leave the folded face jutting past the wall, as a flange, were it not stretched onto the solid's outline", () => {
    const { layout, inner, outer } = foldOf("galaxy-z-fold-7", "portrait");
    const degrees = 120;
    const walls = wallsAt(layout, { inner, outer }, degrees);
    const matrix = slabMatrix(layout, degrees);
    const own = outlinePoints(outer).map((point) => mat4Point(matrix, slabPoint(point, -layout.thickness / 2, layout.across)));
    const rims = walls.map((wall) => cornersOf(layout, wall, degrees).far);
    const most = Math.max(...own.map((point) => Math.min(...rims.map((rim) => offLine(point, rim)))));
    expect(most).toBeGreaterThan(3);
  });

  for (const id of SAMSUNG) {
    test(`${id}: stretches its faces a few percent at most, the measured bodies being that close`, () => {
      for (const held of HELD) {
        const { inner, outer } = foldOf(id, held);
        for (const degrees of [45, 90, 135]) {
          const slab = slabAt(inner, outer, degrees);
          for (const stretch of [slab.inner, slab.outer]) {
            expect(Math.abs(stretch.out - 1)).toBeLessThan(0.04);
            expect(Math.abs(stretch.along - 1)).toBeLessThan(0.04);
          }
        }
      }
    });
  }
});

describe("the frame's glint", () => {
  const { layout, inner, outer } = foldOf("galaxy-z-fold-7", "portrait");
  const walls = wallsAt(layout, { inner, outer }, 60);
  const free = walls.find((wall) => wall.normal[0] < -0.999);
  if (!free) throw new Error("no free edge");

  test("rolls across the free edge's frame as the half turns", () => {
    const places = [20, 40, 60, 80].map((degrees) => wallShine(layout, free, degrees).at);
    for (let index = 1; index < places.length; index++) expect(places[index]).not.toBe(places[index - 1]);
    const seen = [20, 40, 60, 80].map((degrees) => wallShine(layout, free, degrees)).filter((shine) => shine.at >= 0 && shine.at <= 1);
    expect(seen.length).toBeGreaterThan(0);
    for (const shine of seen) expect(shine.strength).toBeGreaterThan(0);
  });
});
