import { describe, expect, test } from "bun:test";
import { bezelMock } from "../src/engine/bezels";
import { deviceOf, foldOrientation, screenOf, turn } from "../src/engine/devices";
import { type FoldLayout, foldLayout, type FoldSide, type Point } from "../src/engine/fold";
import { flipMock } from "../src/engine/foldflip";
import { mat4Point, type Outline, outlineOf, outlinePoints, outlineWithin, slabMatrix, slabPoint, slabWalls, type Wall, wallMatrix } from "../src/engine/foldslab";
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
  const layout = foldLayout(shut, unfolded, across, device.thickness);
  const inner = outlineOf(unfolded.mock.body, corners(unfolded.mock.bodyRadius), layout.pivots.inner, across, "inner");
  const outer = outlineOf(shut.mock.body, corners(shut.mock.bodyRadius), layout.pivots.outer, across, "outer");
  return { layout, inner, outer };
}

/** How far `point` lies outside the polygon `round`, 0 inside it. */
function outside(point: Point, round: Point[]): number {
  let inside = false;
  let nearest = Infinity;
  for (let index = 0, last = round.length - 1; index < round.length; last = index++) {
    const a = round[index];
    const b = round[last];
    if (!a || !b) continue;
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const share = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(point.x - a.x - share * dx, point.y - a.y - share * dy));
  }
  return inside ? 0 : nearest;
}

/** How far the pieces of `walls` that face the viewer reach past the face that does, turned `degrees`, in css px. */
function overhang(layout: FoldLayout, face: { inner: Outline; outer: Outline }, walls: Wall[], degrees: number): number {
  const { across, thickness } = layout;
  const matrix = slabMatrix(layout, degrees);
  const [shown, z] = degrees < 90 ? [face.inner, thickness / 2] : [face.outer, -thickness / 2];
  const round = outlinePoints(shown).map((point) => mat4Point(matrix, slabPoint(point, z, across)));
  let most = 0;
  for (const piece of walls) {
    const drawn = wallMatrix(layout, piece, degrees);
    const box = [[0, 0, 0], [piece.width, 0, 0], [piece.width, piece.height, 0], [0, piece.height, 0]] as const;
    const seen = box.map((corner) => mat4Point(drawn, corner));
    // Its front, the side css draws, faces the viewer where its corners go round as they do drawn flat.
    let area = 0;
    for (let index = 0; index < seen.length; index++) {
      const a = seen[index];
      const b = seen[(index + 1) % seen.length];
      if (a && b) area += a.x * b.y - b.x * a.y;
    }
    if (area <= 0) continue;
    for (const point of seen) most = Math.max(most, outside(point, round));
  }
  return most;
}

const FOLDABLES = ["galaxy-z-fold-7", "galaxy-z-fold-8", "galaxy-z-flip-8", "iphone-duo"];
const HELD: OrientationValue[] = ["portrait", "landscape"];
/** The pieces of wall reach this far past each other along the outline, so no seam shows. */
const OVERLAP = 0.75;

describe("the side wall of the half that turns", () => {
  test("lays the outline inside both faces' outlines", () => {
    const a = { reach: 400, from: -500, to: 480, radii: [20, 40] as const };
    const b = { reach: 410, from: -490, to: 500, radii: [30, 10] as const };
    expect(outlineWithin(a, b)).toEqual({ reach: 400, from: -490, to: 480, radii: [30, 40] });
    expect(outlineWithin(a, { ...b, reach: 25 }).radii).toEqual([25, 25]);
  });

  for (const id of FOLDABLES) {
    for (const held of HELD) {
      test(`${id} folded ${held}: never shows past the face that faces the viewer, near open or shut`, () => {
        const { layout, inner, outer } = foldOf(id, held);
        const both = outlineWithin(inner, outer);
        const walls = slabWalls(both, both, layout.thickness, layout.across);
        for (const degrees of [0.5, 1, 179, 179.5]) {
          expect(overhang(layout, { inner, outer }, walls, degrees)).toBeLessThanOrEqual(OVERLAP);
        }
      });
    }
  }

  test("would show past them slanted from one face's outline to the other's", () => {
    const { layout, inner, outer } = foldOf("galaxy-z-fold-8", "portrait");
    expect(overhang(layout, { inner, outer }, slabWalls(inner, outer, layout.thickness, layout.across), 1)).toBeGreaterThan(5);
  });
});
