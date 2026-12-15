import { describe, expect, test } from "bun:test";
import type { Look } from "../src/engine/browserkit";
import { barsOf, type Screen, viewportOf } from "../src/engine/browserui";
import { screenOf } from "../src/engine/devices";
import {
  animatedProperty,
  bandRect,
  bandResidual,
  bandScrollTarget,
  isBodyScroller,
  MIRROR_CSP,
  OVERLAP,
  showsBand,
  syncMirror,
  videoCopyAttributes,
  wholeFonts,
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

describe("the mirror's policy", () => {
  test("lets no script of any kind run: inline handlers, plugins, nested frames and workers included", () => {
    expect(MIRROR_CSP).toContain("script-src 'none'");
    expect(MIRROR_CSP).toContain("object-src 'none'");
    expect(MIRROR_CSP).toContain("frame-src 'none'");
    expect(MIRROR_CSP).toContain("worker-src 'none'");
    expect(MIRROR_CSP).toContain("form-action 'none'");
  });
});

describe("animatedProperty", () => {
  test("names the CSS property a keyframe key animates", () => {
    expect(animatedProperty("marginTop")).toBe("margin-top");
    expect(animatedProperty("transform")).toBe("transform");
    expect(animatedProperty("backgroundColor")).toBe("background-color");
    expect(animatedProperty("cssFloat")).toBe("float");
    expect(animatedProperty("cssOffset")).toBe("offset");
    expect(animatedProperty("--glow")).toBe("--glow");
    expect(animatedProperty("webkitTextStrokeWidth")).toBe("-webkit-text-stroke-width");
  });

  test("skips a keyframe's own keys", () => {
    for (const key of ["offset", "computedOffset", "easing", "composite"]) expect(animatedProperty(key)).toBeNull();
  });
});

describe("videoCopyAttributes", () => {
  const live = [
    ["id", "bare"],
    ["class", "hero clip"],
    ["src", "/clip.webm"],
    ["poster", "/still.png"],
    ["preload", "none"],
    ["autoplay", ""],
    ["muted", ""],
    ["width", "640"],
    ["data-x", "1"],
  ] as const;

  test("a video that shows its poster keeps every attribute but autoplay", () => {
    const out = videoCopyAttributes(live, { shown: false, unloadable: false, still: null });
    expect(out).toEqual(live.filter(([name]) => name !== "autoplay").map(([name, value]) => [name, value]));
  });

  test("a video that shows a frame loads its source, so its size and frame match", () => {
    const out = new Map(videoCopyAttributes(live, { shown: true, unloadable: false, still: null }));
    expect(out.get("preload")).toBe("auto");
    expect(out.get("src")).toBe("/clip.webm");
    expect(out.get("poster")).toBe("/still.png");
    expect(out.has("autoplay")).toBe(false);
    expect(out.get("class")).toBe("hero clip");
  });

  test("a stream or blob the mirror cannot load shows a still of its frame in place of its source", () => {
    const still = "data:image/jpeg;base64,AAAA";
    const out = new Map(videoCopyAttributes(live, { shown: true, unloadable: true, still }));
    expect(out.has("src")).toBe(false);
    expect(out.get("poster")).toBe(still);
    expect(out.get("preload")).toBe("none");
    expect(out.get("id")).toBe("bare");
    expect(out.get("data-x")).toBe("1");
  });

  test("one whose frame taints a canvas keeps its own poster", () => {
    const out = new Map(videoCopyAttributes(live, { shown: true, unloadable: true, still: null }));
    expect(out.get("poster")).toBe("/still.png");
    expect(out.has("src")).toBe(false);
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

describe("the page's fonts in the copy", () => {
  const BASE = "https://a.test/css/tokens/site.css";
  const rule = (cssText: string, cssRules?: CSSRule[]) =>
    (cssRules ? { cssText, cssRules, insertRule() {} } : { cssText }) as unknown as CSSRule;
  const face = (src: string, family = "f") => rule(`@font-face { font-family: "${family}"; src: ${src}; }`);

  test("a relative font address is read from the stylesheet, through braces, escapes and strings", () => {
    expect(wholeFonts(face('url("../a.woff2") format("woff2"), url("b.woff")'), BASE)).toBe(
      '@font-face { font-family: "f"; src: url("https://a.test/css/a.woff2") format("woff2"), url("https://a.test/css/tokens/b.woff"); }',
    );
    expect(wholeFonts(face('local("No } Font"), url("../a.woff2?x={1}")', "a}b"), BASE)).toContain(
      'url("https://a.test/css/a.woff2?x={1}")',
    );
    for (const quote of [String.raw`\"`, String.raw`\22 `]) {
      expect(wholeFonts(face(`url("../q${quote}1.woff2")`), BASE)).toContain('url("https://a.test/css/q%221.woff2")');
    }
    expect(wholeFonts(face(String.raw`url("../a.woff2?v=\\1")`), BASE)).toContain(
      String.raw`url("https://a.test/css/a.woff2?v=\\1")`,
    );
    const named = face('url("DATA:font/woff2,x")', String.raw`url(\"x\")`);
    expect(wholeFonts(named, BASE)).toBe(named.cssText);
    // Firefox writes a name with an escaped quote with no quotes around it.
    const bare = rule(String.raw`@font-face { font-family: a\"b; src: local(a\"b), url("../a.woff2"); }`);
    expect(wholeFonts(bare, BASE)).toContain('url("https://a.test/css/a.woff2")');
    expect(wholeFonts(bare, null)).toBe(bare.cssText);
  });

  test("a font inside other rules is found, and nothing else is touched", () => {
    const font = face('url("../a.woff2")');
    const whole = font.cssText.replace("../a.woff2", "https://a.test/css/a.woff2");
    // A custom property and a condition may hold the very words of the font's rule.
    const words = `.box { --tag: "@font-face {"; clip-path: url("#clip"); --doc: ${font.cssText}; }`;
    // A style rule holds rules too, as a browser has it, but never a font.
    const box = { cssText: words, cssRules: [font], selectorText: ".box" } as unknown as CSSRule;
    expect(wholeFonts(box, BASE)).toBe(words);
    const layer = (inside: string) => `@layer a {\n  ${box.cssText}\n  ${inside}\n  ${box.cssText}\n  ${inside}\n}`;
    const supports = (inside: string) => `@supports (--doc: ${font.cssText}) {\n  ${inside}\n}`;
    const group = rule(supports(layer(font.cssText)), [rule(layer(font.cssText), [box, font, box, font])]);
    expect(wholeFonts(group, BASE)).toBe(supports(layer(whole)));
  });

  test("a big layer's style rules are not written out again to find its fonts", () => {
    const font = face('url("../a.woff2")');
    const whole = font.cssText.replace("../a.woff2", "https://a.test/css/a.woff2");
    let reads = 0;
    const counted = (text: string, more: object) =>
      ({
        ...more,
        get cssText() {
          reads += 1;
          return text;
        },
      }) as unknown as CSSRule;
    const a = counted(".a { color: red; }", { cssRules: [], selectorText: ".a" });
    const tag = counted('.b { --tag: "@font-face"; }', { cssRules: [], selectorText: ".b" });
    const step = counted("0% { color: red; }", { keyText: "0%" });
    // `@keyframes` holds rules too, but no fonts, and a browser gives it no `insertRule`.
    const steps = rule("@keyframes k { 0% { color: red; } }");
    Object.assign(steps, { cssRules: [step], appendRule() {} });
    const A = ".a { color: red; }";
    const TAG = '.b { --tag: "@font-face"; }';
    const layer = (...inside: string[]) => `@layer a {\n  ${inside.join("\n  ")}\n}`;

    expect(wholeFonts(rule(layer(A, font.cssText, A), [a, font, a]), BASE)).toBe(layer(A, whole, A));
    expect(wholeFonts(rule(layer(A, TAG), [a, tag]), BASE)).toBe(layer(A, TAG));
    expect(wholeFonts(rule(layer(TAG, font.cssText, A), [tag, font, a]), BASE)).toBe(layer(TAG, whole, A));
    expect(wholeFonts(rule(layer(steps.cssText, font.cssText), [steps, font]), BASE)).toBe(layer(steps.cssText, whole));
    const named = face('url("../a.woff2")', "@font-face");
    expect(wholeFonts(rule(layer(named.cssText, A), [named, a]), BASE)).toBe(
      layer(named.cssText.replace("../a.woff2", "https://a.test/css/a.woff2"), A),
    );
    expect(reads).toBe(0);
  });
});
