import { describe, expect, test } from "bun:test";
import type { Look } from "../src/engine/browserkit";
import { barsOf, type Screen, viewportOf } from "../src/engine/browserui";
import { screenOf } from "../src/engine/devices";
import {
  bandRect,
  bandResidual,
  bandScrollTarget,
  isBodyScroller,
  OVERLAP,
  showsBand,
  syncMirror,
} from "../src/engine/underbar";

const PRO = screenOf("iphone-17-pro") as Screen;
const DUO = screenOf("iphone-duo-closed") as Screen;
const WHITE = "rgb(255, 255, 255)";

function look(over: Partial<Look> = {}): Look {
  return {
    background: WHITE,
    top: WHITE,
    bottom: WHITE,
    header: false,
    footer: false,
    under: [],
    dark: false,
    scheme: "light",
    host: "",
    canBack: false,
    canForward: false,
    ...over,
  };
}

describe("bandRect", () => {
  test("runs from the viewport's bottom edge to the screen's, as wide as the page", () => {
    const page = viewportOf(PRO, "portrait", "compact", false, true);
    expect(page.y + page.height).toBe(776);
    expect(bandRect(page, PRO.height)).toEqual({ x: 0, y: 776, width: 402, height: 98 });
  });

  test("Bottom and Top leave their own heights under the viewport", () => {
    const bottom = viewportOf(PRO, "portrait", "bottom", false, true);
    expect(bandRect(bottom, PRO.height)?.height).toBe(158);
    const top = viewportOf(PRO, "portrait", "top", false, true);
    expect(bandRect(top, PRO.height)?.height).toBe(92);
  });

  test("the Duo cover's band keeps clear of its column", () => {
    const page = viewportOf(DUO, "portrait", "compact", false, true);
    const band = bandRect(page, DUO.height);
    expect(band?.x).toBe(page.x);
    expect(band?.width).toBe(page.width);
    expect(band?.width).toBeLessThan(DUO.width);
  });

  test("none where the page reaches the screen's bottom, or there is no page box", () => {
    expect(bandRect({ x: 0, y: 0, width: 402, height: 874 }, 874)).toBeNull();
    expect(bandRect({ x: 0, y: 0, width: 402, height: 873.8 }, 874)).toBeNull();
    expect(bandRect(null, 874)).toBeNull();
  });
});

describe("bandScrollTarget and bandResidual", () => {
  test("targets one viewport below the scroll, shifted up by the upward seam overlap", () => {
    expect(bandScrollTarget(0, 714)).toBe(714);
    expect(bandScrollTarget(300, 714, OVERLAP)).toBe(1013);
  });

  test("residual compensates subpixel scroll rounding and clamping near the end of the page", () => {
    expect(bandResidual(1013, 1013)).toBe(0);
    expect(bandResidual(1204, 1204.33)).toBeCloseTo(-0.33, 5);
    expect(bandResidual(5285, 5713)).toBe(-428);
    expect(bandResidual(5285, 5998)).toBe(-713);
  });
});

describe("showsBand", () => {
  const expanded = barsOf(PRO, "portrait", "compact", false, true);

  test("Safari upright shows the page under its bars", () => {
    expect(showsBand(expanded, look())).toBe(true);
  });

  test("a fixed footer's color is carried down instead", () => {
    expect(showsBand(expanded, look({ footer: true }))).toBe(false);
  });

  test("nothing before the page is read, without bars, or under Chrome's, which hide the page", () => {
    expect(showsBand(expanded, null)).toBe(false);
    expect(showsBand(null, look())).toBe(false);
    const pixel = screenOf("pixel-10") as Screen;
    expect(showsBand(barsOf(pixel, "portrait", "top", false), look())).toBe(false);
  });

  test("an iPhone held sideways has no status bar and no band", () => {
    expect(showsBand(barsOf(PRO, "landscape", "compact", false, false), look())).toBe(false);
  });
});

describe("syncMirror", () => {
  test("a page out of reach returns false cleanly, leaving the solid fill", () => {
    const away = { contentDocument: null, contentWindow: null } as unknown as HTMLIFrameElement;
    expect(syncMirror(away, away)).toBe(false);
  });
});

describe("isBodyScroller", () => {
  test("distinguishes body-scrolled pages from normal documentElement scrolling", () => {
    const viewOf = (overflowY: string) =>
      ({
        innerHeight: 700,
        scrollY: 0,
        scrollX: 0,
        getComputedStyle: () => ({ overflowY }),
      }) as unknown as Window;

    const normalDoc = {
      documentElement: { scrollHeight: 2000 },
      body: { scrollTop: 0, scrollLeft: 0, scrollHeight: 2000 },
    } as unknown as Document;
    expect(isBodyScroller(normalDoc, viewOf("auto"))).toBe(false);

    const bodyDoc = {
      documentElement: { scrollHeight: 700 },
      body: { scrollTop: 0, scrollLeft: 0, scrollHeight: 2000 },
    } as unknown as Document;
    expect(isBodyScroller(bodyDoc, viewOf("auto"))).toBe(true);
    expect(isBodyScroller(bodyDoc, viewOf("hidden"))).toBe(false);

    const scrolledBody = {
      documentElement: { scrollHeight: 1000 },
      body: { scrollTop: 40, scrollLeft: 0, scrollHeight: 1000 },
    } as unknown as Document;
    expect(isBodyScroller(scrolledBody, viewOf("visible"))).toBe(true);
  });
});
