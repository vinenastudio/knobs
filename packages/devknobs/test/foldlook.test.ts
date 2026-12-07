import { describe, expect, test } from "bun:test";
import { DEVICES } from "../src/engine/devices";
import { plainLook, TILT_SHADE } from "../src/engine/fold";
import { type Panel, paintLeaf } from "../src/engine/foldpage";

const FOLDABLES = DEVICES.filter((device) => device.postures);

/** An element, as far as a leaf's stage and pictures are touched by painting. */
class FakeNode {
  style: Record<string, string> & { setProperty: (name: string, value: string) => void } = Object.assign(Object.create(null), {
    setProperty: () => undefined,
  });
  children: FakeNode[] = [];
  removed = false;
  prepend(...nodes: FakeNode[]): void {
    this.children.unshift(...nodes);
  }
  remove(): void {
    this.removed = true;
  }
}

/** A panel of the half that turns, with no Wipe as `wipe` says. */
function panelOf(wipe: boolean): { panel: Panel; stage: FakeNode } {
  const stage = new FakeNode();
  const element = (node: FakeNode) => node as unknown as HTMLElement;
  const panel: Panel = {
    pane: "inner",
    stage: element(stage),
    pictures: [],
    shot: null,
    widths: [],
    why: "",
    wipe,
    flat: element(new FakeNode()),
    shade: element(new FakeNode()),
    edge: element(new FakeNode()),
    toward: "to left",
    span: [0, 100],
    width: 400,
    across: true,
  };
  return { panel, stage };
}

describe("how the screen of the half that turns looks", () => {
  test("is Apple's Wipe on the iPhone Duo only, as its device says", () => {
    expect(FOLDABLES.filter((device) => device.wipe === true).map((device) => device.id)).toEqual(["iphone-duo"]);
    expect(FOLDABLES.map((device) => device.id)).toEqual(expect.arrayContaining(["galaxy-z-fold-7", "galaxy-z-fold-8", "galaxy-z-flip-8"]));
  });

  test("is never blurred with no Wipe, and only a little darker turned away, at every angle", () => {
    for (let degrees = -180; degrees <= 180; degrees += 2.5) {
      const look = plainLook(degrees);
      expect(look.blurs.every((blur) => blur === null)).toBe(true);
      expect(look.flat).toEqual([[0, 0]]);
      expect(look.turned).toHaveLength(1);
      expect(look.turned[0]?.[1] ?? 1).toBeLessThanOrEqual(TILT_SHADE);
    }
  });

  test("darkens a plain screen the more it is turned from the viewer, none facing it", () => {
    expect(plainLook(0).turned).toEqual([[0, 0]]);
    expect(plainLook(-30).turned[0]?.[1]).toBeCloseTo(plainLook(30).turned[0]?.[1] ?? 0, 9);
    expect(plainLook(80).turned[0]?.[1] ?? 0).toBeGreaterThan(plainLook(30).turned[0]?.[1] ?? 0);
  });

  test("puts the page alone on the stage with no Wipe: one sharp picture and no blurred ones", () => {
    const { panel, stage } = panelOf(false);
    const shot = new FakeNode();
    paintLeaf(panel, shot as unknown as HTMLCanvasElement);
    expect(stage.children).toEqual([shot]);
    expect(panel.pictures).toHaveLength(1);
    expect(panel.widths).toHaveLength(1);
    expect(shot.style.position).toBe("absolute");
  });
});
