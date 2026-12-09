import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { SCREENS, turn } from "../src/engine/devices";
import { type ColumnEdge, DOCK_WIDTH, setDockWidth, watchColumn } from "../src/engine/dock";
import { FOLD_TIME } from "../src/engine/fold";
import { letGo, moveHinge, takeHinge } from "../src/engine/foldhand";
import * as frameModule from "../src/engine/frame";
import { UNFRAMED } from "../src/engine/frame";
import type { FrameRefusal } from "../src/engine/native";
import { FRESH_ATTRIBUTE, FRESH_RELOAD_KEY } from "../src/engine/fresh";
import { patchedAs } from "../src/engine/identity";
import { mockOf } from "../src/engine/mock";
import { RING, UNDER } from "../src/engine/mockdraw";
import { holeAt, holePath, MORPH_TIME, rounded, windowRect } from "../src/engine/morph";
import { evenHole } from "../src/engine/morphrun";
import { keepDrawing, SNAPSHOT_KEY } from "../src/engine/placeholder";
import { DEFAULT_STATE, merge } from "../src/engine/store";
import { oldKey } from "../src/engine/storekeys";
import { type Mark, MARK_EVENT } from "../src/engine/touchmark";
import * as turnModule from "../src/engine/turnrun";
import {
  apply,
  fit,
  FRAME_API_WAIT,
  idle as caughtUp,
  label,
  onFramed,
  onLoader,
  onRefused,
  onZoom,
  origin,
  panelSized,
  reset,
  RIDE_SLOW,
  COVER_CAP,
  STRIP,
  sync,
  zoomKey,
} from "../src/engine/width";
import type { ZoomValue } from "../src/types";

/** A letterbox that leaves 1200 by 800 under its readout strip. */
const BOX = { width: 1200, height: 800 + STRIP };
const ROOM = { width: 1200, height: 800 };
const FULL = { width: "full", height: "full", zoom: "fit" } as const;
const PHONE = { width: 402, height: 874, zoom: "fit" } as const;
const DESKTOP = { width: 1920, height: 1080, zoom: "fit" } as const;
/** What the open panel covers of the right edge. */
const PANEL = 261;

describe("fit", () => {
  test("keeps a frame that fits at its own size, under the strip, with a margin across", () => {
    expect(fit({ ...FULL, width: 390 }, BOX)).toEqual({
      width: 390,
      height: 800,
      zoom: 1,
      scale: 1,
      fit: 1,
      transform: 1,
      box: { width: 438, height: 800 },
      left: 24,
      top: 0,
    });
  });

  test("is the whole window at full size, with no strip and no margin", () => {
    expect(fit(FULL, BOX)).toMatchObject({
      width: 1200,
      height: 800 + STRIP,
      scale: 1,
      box: { width: 1200, height: 800 + STRIP },
      left: 0,
      top: 0,
    });
  });

  test("scales a wider frame down inside its margins, and makes it taller by as much", () => {
    const place = fit({ ...FULL, width: 1600 }, BOX);
    expect(place.scale).toBe(0.72);
    expect(place.width).toBe(1600);
    expect(place.height * place.scale).toBeCloseTo(800);
    expect(place.box.width).toBeCloseTo(1200);
  });

  test("keeps a height that fits, and a margin all round", () => {
    expect(fit({ ...PHONE, height: 600 }, BOX)).toMatchObject({
      width: 402,
      height: 600,
      scale: 752 / 600,
      box: { width: 402 * (752 / 600) + 48, height: 800 },
      left: 24,
      top: 24,
    });
  });

  test("grows a device past 100% to fill the window, mock and readout strip included", () => {
    const mock = { top: 20, right: 24, bottom: 20, left: 24 };
    // 1000 by 1300, the strip over it: the height is the tighter axis.
    const big = fit(PHONE, { width: 1000, height: 1300 }, { mock });
    expect(big.scale).toBeCloseTo((1300 - STRIP - 48) / (874 + 40));
    expect(big.scale).toBeGreaterThan(1.3);
    expect(big.box.height).toBeCloseTo(1300 - STRIP);
    // 1440 by 900 and a phone window of 390 by 844 stay under 100%.
    expect(fit(PHONE, { width: 1440, height: 900 }, { mock }).scale).toBeCloseTo(
      (900 - STRIP - 48) / 914,
    );
    const phone = fit(PHONE, { width: 390, height: 844 }, { mock });
    expect(phone.scale).toBeCloseTo((390 - 48) / 450);
    expect(phone.box.width).toBeCloseTo(390);
    // A tablet grows by its tighter axis, a desktop bigger than the window shrinks.
    const tablet = fit({ width: 820, height: 1180, zoom: "fit" }, { width: 2000, height: 1600 + STRIP });
    expect(tablet.scale).toBeCloseTo(1552 / 1180);
    expect(fit(DESKTOP, { width: 1000, height: 1300 }).scale).toBeCloseTo(952 / 1920);
    // Without a strip of its own the height counts in whole; a set zoom stays as picked.
    expect(fit({ ...PHONE, zoom: 1 }, { width: 1000, height: 1300 }).fit).toBeGreaterThan(1);
    expect(fit({ ...PHONE, zoom: 1.25 }, { width: 1000, height: 1300 }).scale).toBe(1.25);
  });

  test("never grows a frame of the window's height or a width alone past 100%", () => {
    expect(fit({ ...FULL, width: 390 }, BOX).scale).toBe(1);
    expect(fit(FULL, BOX).scale).toBe(1);
  });

  test("scales by the tighter axis, inside the margins", () => {
    const wide = fit(DESKTOP, BOX);
    expect(wide.scale).toBe(0.6);
    expect(wide.box.width).toBeCloseTo(1200);
    expect(wide.box.height).toBeCloseTo(696);
    const tall = fit({ width: 1032, height: 1376, zoom: "fit" }, BOX);
    expect(tall.scale).toBeCloseTo(752 / 1376);
    expect(tall.box.height).toBeCloseTo(800);
  });

  test("shows every device whole with a margin, either way up, in any window", () => {
    const windows = [
      { width: 1200, height: 805 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
      { width: 800, height: 600 },
      { width: 390, height: 700 },
    ];
    for (const device of SCREENS) {
      for (const way of ["portrait", "landscape"] as const) {
        const size = turn(device, way);
        for (const letterbox of windows) {
          for (const aside of [0, PANEL]) {
            const place = fit({ ...size, zoom: "fit" }, letterbox, { aside });
            expect(place.box.width).toBeLessThanOrEqual(letterbox.width + 1e-9);
            expect(place.box.height).toBeLessThanOrEqual(letterbox.height - STRIP + 1e-9);
            expect(place.left).toBeGreaterThan(0);
            expect(place.top).toBeGreaterThan(0);
            expect(place.width * place.scale + 2 * place.left).toBeLessThanOrEqual(
              place.box.width + 1e-9,
            );
            expect(place.height * place.scale + 2 * place.top).toBeCloseTo(place.box.height);
          }
        }
      }
    }
  });

  test("draws the frame at the zoom picked, at the same css size, in a box that scrolls", () => {
    const place = fit({ ...PHONE, zoom: 1.5 }, BOX);
    expect(place).toMatchObject({ width: 402, height: 874, scale: 1.5, transform: 1.5 });
    expect(place.fit).toBeCloseTo(752 / 874);
    expect(place.box.width).toBeCloseTo(402 * 1.5 + 48);
    expect(place.box.height).toBeCloseTo(874 * 1.5 + 48);
    expect(fit({ ...PHONE, zoom: 0.5 }, BOX).box).toEqual({ width: 249, height: 485 });
  });

  test("keeps the css height of a frame without one of its own at any zoom", () => {
    const fitted = fit({ ...FULL, width: 1600 }, BOX);
    for (const zoom of [0.5, 1, 1.25]) {
      const place = fit({ ...FULL, width: 1600, zoom }, BOX);
      expect(place.height).toBe(fitted.height);
      expect(place.box.height).toBeCloseTo(fitted.height * zoom);
    }
  });

  test("reads out a zoom at full size too, under the strip", () => {
    expect(fit({ ...FULL, zoom: 0.5 }, BOX)).toMatchObject({
      width: 1200,
      height: 800,
      scale: 0.5,
      box: { width: 600, height: 400 },
    });
  });

  test("undoes the device pixel ratio's zoom in the wrapper, and keeps the css size", () => {
    const place = fit({ ...FULL, width: 390 }, BOX, { frameZoom: 1.5 });
    expect(place).toMatchObject({ width: 390, height: 800, zoom: 1.5, scale: 1 });
    expect(place.transform * place.zoom).toBe(1);
    const wide = fit(DESKTOP, BOX, { frameZoom: 0.5 });
    expect(wide.transform).toBeCloseTo(1.2);
    expect(wide.width * wide.zoom * wide.transform).toBeCloseTo(1152);
    expect(wide.height * wide.zoom * wide.transform).toBeCloseTo(648);
  });

  test("fits a frame the open panel would cover into the room left of it", () => {
    const place = fit(DESKTOP, BOX, { aside: PANEL });
    expect(place.scale).toBeCloseTo((1200 - PANEL - 48) / 1920);
    expect(place.fit).toBe(place.scale);
    expect(place.box.width).toBeCloseTo(1200);
    expect(place.width * place.scale + 2 * place.left).toBeCloseTo(1200 - PANEL);
  });

  test("fits a frame a panel on the left would cover into the room right of it", () => {
    const right = fit(DESKTOP, BOX, { aside: PANEL });
    const left = fit(DESKTOP, BOX, { aside: PANEL, side: "left" });
    expect(left).toEqual({ ...right, left: right.left + PANEL });
    expect(left.box.width - (left.left + left.width * left.scale)).toBeCloseTo(right.left);
    expect(fit(PHONE, BOX, { aside: PANEL, side: "left" })).toEqual(fit(PHONE, BOX));
    expect(fit({ ...DESKTOP, zoom: 1 }, BOX, { aside: PANEL, side: "left" })).toEqual(
      fit({ ...DESKTOP, zoom: 1 }, BOX, { aside: PANEL }),
    );
  });

  test("leaves a frame clear of the panel where it is, a zoom too", () => {
    expect(fit(PHONE, BOX, { aside: PANEL })).toEqual(fit(PHONE, BOX));
    expect(fit({ ...DESKTOP, zoom: 1 }, BOX, { aside: PANEL }).box.width).toBe(1968);
    expect(fit({ ...FULL, height: 600 }, BOX, { aside: PANEL })).toEqual(
      fit({ ...FULL, height: 600 }, BOX),
    );
  });

  test("lets a panel over most of the room cover the frame", () => {
    const narrow = { width: 500, height: 900 };
    expect(fit(DESKTOP, narrow, { aside: PANEL })).toEqual(fit(DESKTOP, narrow));
  });

  test("fits the whole mock, and places the frame inside it at its css size", () => {
    const mock = { top: 12, right: 14, bottom: 12, left: 14 };
    const place = fit(PHONE, BOX, { mock });
    expect(place).toMatchObject({ width: 402, height: 874 });
    expect(place.scale).toBeCloseTo(752 / 898);
    expect(place.box.height).toBeCloseTo(800);
    expect(place.box.width).toBeCloseTo(430 * place.scale + 48);
    expect(place.left).toBeCloseTo(24 + 14 * place.scale);
    expect(place.top).toBeCloseTo(24 + 12 * place.scale);
    const zoomed = fit({ ...PHONE, zoom: 1 }, BOX, { mock });
    expect(zoomed.box).toEqual({ width: 430 + 48, height: 898 + 48 });
    expect(zoomed).toMatchObject({ left: 38, top: 36 });
  });

  test("fits the iPhone SE's tall forehead and chin, its frame still at its css size", () => {
    const mock = mockOf("iphone-se", "portrait");
    const inset = mock?.inset;
    const place = fit({ width: 375, height: 667, zoom: "fit" }, BOX, { mock: inset });
    expect(place).toMatchObject({ width: 375, height: 667 });
    expect(place.scale).toBeCloseTo(752 / (mock?.height ?? 0));
    expect(place.top).toBeCloseTo(24 + 110.2 * place.scale);
    const margin = (place.box.width - (mock?.width ?? 0) * place.scale) / 2;
    expect(place.left).toBeCloseTo(margin + (inset?.left ?? 0) * place.scale);
    const zoomed = fit({ width: 375, height: 667, zoom: 1 }, BOX, { mock: inset });
    expect(zoomed.box.height).toBeCloseTo(887.5 + 48);
    expect(zoomed.left).toBeCloseTo(24 + 28.1 + 2.6);
  });

  test("shows every mock whole with a margin, either way up, beside the panel too", () => {
    const windows = [
      { width: 1200, height: 805 },
      { width: 1440, height: 900 },
      { width: 800, height: 600 },
      { width: 390, height: 700 },
    ];
    for (const device of SCREENS) {
      for (const way of ["portrait", "landscape"] as const) {
        const mock = mockOf(device.id, way);
        if (!mock) continue;
        const size = turn(device, way);
        for (const letterbox of windows) {
          for (const aside of [0, PANEL]) {
            const place = fit({ ...size, zoom: "fit" }, letterbox, { aside, mock: mock.inset });
            const margin = place.left - mock.inset.left * place.scale;
            expect(place.box.width).toBeLessThanOrEqual(letterbox.width + 1e-9);
            expect(place.box.height).toBeLessThanOrEqual(letterbox.height - STRIP + 1e-9);
            expect(margin).toBeGreaterThan(0);
            expect(mock.width * place.scale + 2 * margin).toBeLessThanOrEqual(
              place.box.width + 1e-9,
            );
            const top = place.top - mock.inset.top * place.scale;
            expect(mock.height * place.scale + 2 * top).toBeCloseTo(place.box.height);
          }
        }
      }
    }
  });

  test("keeps a mocked frame clear of the open panel", () => {
    const mock = mockOf("ipad-pro-13", "landscape")?.inset;
    const size = turn({ width: 1032, height: 1376 }, "landscape");
    const place = fit({ ...size, zoom: "fit" }, BOX, { aside: PANEL, mock });
    const right = place.left + (size.width + (mock?.right ?? 0)) * place.scale;
    expect(right + 24).toBeLessThanOrEqual(1200 - PANEL + 1e-9);
  });

  test("leaves the scale alone when there is no room to measure", () => {
    expect(fit(FULL, { width: 0, height: 0 }).scale).toBe(1);
    expect(fit({ ...FULL, width: 390, height: 844 }, { width: 0, height: 0 }).scale).toBe(1);
  });
});

describe("origin", () => {
  test("centers a box smaller than the room, margins and all", () => {
    const place = fit({ ...PHONE, zoom: 0.5 }, BOX);
    expect(origin(place, ROOM)).toEqual({ x: (1200 - 249) / 2 + 24, y: (800 - 485) / 2 + 24 });
  });

  test("starts a box bigger than the room at its edge, so all of it scrolls into view", () => {
    expect(origin(fit({ ...DESKTOP, zoom: 1 }, BOX), ROOM)).toEqual({ x: 24, y: 24 });
    expect(origin(fit({ ...PHONE, zoom: 1.5 }, BOX), ROOM)).toEqual({ x: 298.5, y: 24 });
  });
});

const NO_DEVICE = { dpr: "system", height: "full", device: "none" } as const;

describe("label", () => {
  test("names the width and the ratio, and leaves the scale to the zoom control", () => {
    expect(label(fit({ ...FULL, width: 390 }, BOX), NO_DEVICE)).toBe("390");
    expect(label(fit({ ...FULL, width: 1920 }, BOX), NO_DEVICE)).toBe("1920");
    expect(label(fit({ ...FULL, width: 1920 }, BOX), { ...NO_DEVICE, dpr: 3 })).toBe("1920 · 3x");
  });

  test("names a height of its own, and the device", () => {
    const tall = fit({ ...FULL, width: 390, height: 700 }, BOX);
    expect(label(tall, { ...NO_DEVICE, height: 700 })).toBe("390 × 700");
    const phone = { dpr: 3, height: 874, device: "iphone-16-pro" };
    expect(label(fit(PHONE, BOX), phone)).toBe("iPhone 16 Pro · 402 × 874 · 3x");
    const desk = { dpr: 1, height: 1080, device: "desktop" };
    expect(label(fit(DESKTOP, BOX), desk)).toBe("desktop · 1920 × 1080 · 1x");
  });

  test("names the page a phone's browser leaves, with the device", () => {
    const phone = { dpr: 3, height: 874, device: "iphone-16-pro" };
    const page = { width: 402, height: 714 };
    expect(label(fit(PHONE, BOX), phone, page)).toBe("iPhone 16 Pro · 402 × 714 · 3x");
  });
});

/** A style declaration, as far as the frame reads and writes one. */
class FakeStyle {
  private readonly values = new Map<string, { value: string; priority: string }>();

  getPropertyValue(name: string): string {
    return this.values.get(name)?.value ?? "";
  }

  getPropertyPriority(name: string): string {
    return this.values.get(name)?.priority ?? "";
  }

  setProperty(name: string, value: string, priority = ""): void {
    this.values.set(name, { value, priority });
  }

  removeProperty(name: string): void {
    this.values.delete(name);
  }
}

/** Just enough of an element for the frame to come up over a page and go again. */
class FakeElement extends EventTarget {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  shadowRoot: FakeElement | null = null;
  readonly style = new FakeStyle();
  textContent = "";
  readonly dataset: Record<string, string> = {};
  private readonly classes = new Set<string>();
  readonly classList = {
    add: (name: string) => this.classes.add(name),
    toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)),
    contains: (name: string) => this.classes.has(name),
  };
  clientWidth = 0;
  clientHeight = 0;

  constructor(readonly tagName = "DIV") {
    super();
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  /** Attribute selectors such as `[data-knobs],[data-devknobs]`, the only kind the frame asks for. */
  closest(selector: string): FakeElement | null {
    const names = selector.split(",").map((one) => one.trim().slice(1, -1));
    for (let node: FakeElement | null = this; node; node = node.parent) {
      if (names.some((name) => node.hasAttribute(name))) return node;
    }
    return null;
  }

  matches(selector: string): boolean {
    return this.closest(selector) === this;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.children.length = 0;
    this.append(...nodes);
  }

  prepend(node: FakeElement): void {
    node.parent = this;
    this.children.unshift(node);
  }

  replaceWith(node: FakeElement): void {
    const siblings = this.parent?.children;
    if (!siblings) return;
    node.parent = this.parent;
    siblings.splice(siblings.indexOf(this), 1, node);
    this.parent = null;
  }

  insertBefore(node: FakeElement, before: FakeElement | null): FakeElement {
    node.remove();
    node.parent = this;
    const at = before ? this.children.indexOf(before) : -1;
    if (at < 0) this.children.push(node);
    else this.children.splice(at, 0, node);
    return node;
  }

  appendChild(node: FakeElement): FakeElement {
    this.append(node);
    return node;
  }

  after(node: FakeElement): void {
    const siblings = this.parent?.children;
    this.parent?.insertBefore(node, siblings?.[siblings.indexOf(this) + 1] ?? null);
  }

  /** A copy with the same attributes, and copies of the children when `deep`. */
  cloneNode(deep = false): FakeElement {
    const copy = new FakeElement(this.tagName);
    for (const [name, value] of this.attributes) copy.setAttribute(name, value);
    if (deep) copy.append(...this.children.map((child) => child.cloneNode(true)));
    return copy;
  }

  /** A tag name such as `pattern`, the only kind the mat's splash asks for. */
  querySelector(selector: string): FakeElement | null {
    return [...this.descendants()].find((node) => node.tagName === selector) ?? null;
  }

  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }

  /** An animation that runs until it is cancelled. */
  animate(_keyframes?: Keyframe[]): {
    finished: Promise<void>;
    currentTime: number;
    cancel: () => void;
  } {
    return { finished: new Promise(() => {}), currentTime: 0, cancel: () => {} };
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  /** A class selector such as `.domain`, the only kind the browser's bars ask for. */
  querySelectorAll(selector: string): FakeElement[] {
    const name = selector.slice(1);
    return [...this.descendants()].filter((node) =>
      String(Reflect.get(node, "className") ?? node.getAttribute("class")).split(" ").includes(name),
    );
  }

  attachShadow(): FakeElement {
    this.shadowRoot = new FakeElement("#shadow-root");
    return this.shadowRoot;
  }

  /** Every element under this one, through shadow roots too. */
  *descendants(): Generator<FakeElement> {
    for (const child of this.children) {
      yield child;
      if (child.shadowRoot) yield* child.shadowRoot.descendants();
      yield* child.descendants();
    }
  }
}

/** A dialog. `showModal` on its prototype stands in for the browser's own. */
class FakeDialog extends FakeElement {
  open = false;
  modal = false;

  constructor() {
    super("DIALOG");
  }

  show(): void {
    this.open = true;
  }

  showModal(): void {
    this.open = true;
    this.modal = true;
  }

  close(): void {
    this.open = false;
    this.modal = false;
  }
}

class FakeObserver {
  observe(): void {}
  disconnect(): void {}
}

const PAGE = "http://localhost:3000/settings";
const FRAMED = "http://localhost:3000/settings/billing";
const EARLIER = "http://localhost:3000/";
const SCROLL_Y = 600;
const KNOBS = {
  ...UNFRAMED,
  scheme: "system",
  device: "none",
  orientation: "portrait",
  posture: "closed",
  mock: true,
  browser: "auto",
  bars: "auto",
  edgeToEdge: true,
  zoom: "fit",
  mat: "blue",
  panel: { open: false, side: "right", docked: false },
} as const;
const VIEWPORT = { ...KNOBS, width: 390 } as const;
const NATIVE_SHOW_MODAL = FakeDialog.prototype.showModal;

let body: FakeElement;
let head: FakeElement;
let location: { href: string; origin: string; assign: (url: string) => void };
/** Where the window was sent, and every `scrollTo`. */
let assigned: string[];
/** How many times the frame's page was reloaded, and stopped loading. */
let reloads: number;
let stops: number;
let scrolls: ScrollToOptions[];

function define(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, { configurable: true, value });
}

function everything(): FakeElement[] {
  return [...head.descendants(), ...body.descendants()];
}

function frameElement(): FakeElement {
  const frame = everything().find((element) => element.tagName === "IFRAME");
  if (!frame) throw new Error("no frame");
  return frame;
}

function widthStyle(): FakeElement | undefined {
  return head.children.find((element) => element.getAttribute("data-devknobs") === "width");
}

/** An element's attributes and inline style, as a page that hydrates it would compare them. */
function snapshot(element: FakeElement): unknown {
  const style: unknown = Reflect.get(element.style, "values");
  return {
    attributes: [...element.attributes],
    style: style instanceof Map ? [...style] : [],
    dataset: { ...element.dataset },
  };
}

/** A document in the frame, as far as the frame and the patches read one. */
function fakeDocument(href: string) {
  return {
    URL: href,
    title: "billing",
    head: new FakeElement("HEAD"),
    documentElement: new FakeElement("HTML"),
    querySelector: () => null,
    createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
  };
}

/**
 * The frame's window as the page above holds it: one object for good, where
 * each new page brings its own listeners, navigation and patches, as a real
 * page's window does. The first page takes the blank one over, patches and
 * all. A page on another origin cannot be read or listened to.
 */
class FakeView extends EventTarget {
  location = { href: "about:blank", reload: () => reloads++ };
  navigator = {};
  history = { pushState: () => {}, replaceState: () => {} };
  navigation: EventTarget | undefined = new EventTarget();
  /** Another origin's page is in the frame. */
  foreign = false;
  private page = fakeDocument("about:blank");
  private listeners: [string, EventListenerOrEventListenerObject | null][] = [];

  constructor(private readonly withNavigation = true) {
    super();
    if (!withNavigation) this.navigation = undefined;
  }

  get document() {
    if (this.foreign) throw new Error("SecurityError");
    return this.page;
  }

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    if (this.foreign) throw new Error("SecurityError");
    this.listeners.push([type, listener]);
    super.addEventListener(type, listener, options);
  }

  matchMedia(query: string) {
    return { matches: false, media: query };
  }

  postMessage(): void {}

  stop(): void {
    stops++;
  }

  /** The page sets off for `href`, a cross-document navigation unless `same`. */
  navigate(href: string, same = false): void {
    const event = Object.assign(new Event("navigate", { cancelable: true }), {
      destination: { url: href, sameDocument: same },
      downloadRequest: null,
    });
    if (this.navigation) this.navigation.dispatchEvent(event);
    else if (!same) this.dispatchEvent(new Event("beforeunload"));
  }

  /** The next page takes over at `href`. Off this origin, nothing of it can be read. */
  commit(href: string, origin: "same" | "other" = "same"): void {
    const blank = this.location.href === "about:blank";
    if (!blank && !this.foreign) this.dispatchEvent(new Event("pagehide"));
    if (!blank) {
      for (const [type, listener] of this.listeners) super.removeEventListener(type, listener);
      this.listeners = [];
      for (const key of Object.getOwnPropertySymbols(this)) Reflect.deleteProperty(this, key);
      Reflect.deleteProperty(this, "ontouchstart");
      this.navigator = {};
      if (this.withNavigation) this.navigation = new EventTarget();
    }
    this.foreign = origin === "other";
    this.location.href = href;
    this.page = fakeDocument(href);
  }
}

let view: FakeView;

/** The frame's window, blank, in the frame that just came up. */
function attach(withNavigation = true): FakeView {
  const frame = frameElement();
  view = new FakeView(withNavigation);
  Object.defineProperty(frame, "contentWindow", { configurable: true, value: view });
  Object.defineProperty(frame, "contentDocument", {
    configurable: true,
    get: () => (view.foreign ? null : view.document),
  });
  return view;
}

/** The frame's page comes in at `href`, runs its scripts a task later, and loads. */
async function load(href: string, origin: "same" | "other" = "same"): Promise<void> {
  if (!Reflect.get(frameElement(), "contentWindow")) attach();
  view.commit(href, origin);
  await Bun.sleep(1);
  frameElement().dispatchEvent(new Event("load"));
}

beforeEach(() => {
  body = new FakeElement("BODY");
  head = new FakeElement("HEAD");
  assigned = [];
  scrolls = [];
  reloads = 0;
  stops = 0;
  location = { href: PAGE, origin: "http://localhost:3000", assign: (url) => assigned.push(url) };
  define("window", {
    location,
    history: { state: null },
    scrollX: 0,
    scrollY: SCROLL_Y,
    devicePixelRatio: 1,
    scrollTo: (options: ScrollToOptions) => scrolls.push(options),
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  define("document", {
    body,
    head,
    title: "settings",
    createElement: (tag: string) =>
      tag === "dialog" ? new FakeDialog() : new FakeElement(tag.toUpperCase()),
    createElementNS: (_namespace: string, tag: string) => new FakeElement(tag),
    querySelector: (selector: string) =>
      selector === 'style[data-devknobs="width"]' ? (widthStyle() ?? null) : null,
    querySelectorAll: (selector: string) =>
      selector === "dialog:modal"
        ? everything().filter((element) => element instanceof FakeDialog && element.modal)
        : [],
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  define("History", class {
    replaceState(_state: unknown, _title: string, url: string): void {
      location.href = url;
    }
  });
  define("HTMLElement", FakeElement);
  define("SVGElement", class {});
  define("HTMLDialogElement", FakeDialog);
  define("MutationObserver", FakeObserver);
});

afterEach(() => {
  reset();
  onZoom(null);
  onRefused(null);
  onFramed(null);
  onLoader(null);
  FakeDialog.prototype.showModal = NATIVE_SHOW_MODAL;
  for (const name of [
    "window",
    "document",
    "History",
    "HTMLElement",
    "SVGElement",
    "HTMLDialogElement",
    "MutationObserver",
    "Element",
    "getComputedStyle",
    "CSS",
  ]) {
    Reflect.deleteProperty(globalThis, name);
  }
});

describe("the frame over the page", () => {
  test("gives the page underneath plain dialogs, and its own showModal back after", () => {
    const open = new FakeDialog();
    const ours = new FakeDialog();
    const panel = new FakeElement();
    panel.setAttribute("data-devknobs", "panel");
    panel.append(ours);
    body.append(open, panel);
    open.showModal();
    ours.showModal();
    apply(VIEWPORT);
    expect(open).toMatchObject({ open: true, modal: false });
    expect(ours.modal).toBe(true);
    const later = new FakeDialog();
    body.append(later);
    later.showModal();
    expect(later).toMatchObject({ open: true, modal: false });
    reset();
    expect(FakeDialog.prototype.showModal).toBe(NATIVE_SHOW_MODAL);
    later.close();
    later.showModal();
    expect(later.modal).toBe(true);
  });

  test("hides the page's popovers until it goes", () => {
    apply(VIEWPORT);
    expect(widthStyle()?.textContent).toContain(
      ":popover-open:not([data-knobs],[data-devknobs]){display:none!important}",
    );
    reset();
    expect(widthStyle()).toBeUndefined();
  });

  test("gives the frame no sandbox, which a page on this origin could take off anyway", () => {
    apply(VIEWPORT);
    expect(frameElement().hasAttribute("sandbox")).toBe(false);
  });

  test("hides the page by a rule alone, and leaves every page node as it was", () => {
    const main = new FakeElement("MAIN");
    main.setAttribute("class", "app");
    main.style.setProperty("color", "red");
    const portal = new FakeElement();
    body.append(main, portal);
    const before = [main, portal].map(snapshot);
    apply(VIEWPORT);
    // What the page adds while covered is hidden by the same rule.
    const later = new FakeElement();
    body.append(later);
    expect([main, portal].map(snapshot)).toEqual(before);
    expect(snapshot(later)).toEqual(snapshot(new FakeElement()));
    expect(widthStyle()?.textContent).toContain(
      "body>:not([data-knobs],[data-devknobs]){content-visibility:hidden!important;visibility:hidden!important;pointer-events:none!important;interactivity:inert!important}",
    );
    reset();
    expect(widthStyle()).toBeUndefined();
    expect([main, portal].map(snapshot)).toEqual(before);
  });

  test("takes the focus off a page node, and leaves it on the body or on knobs", () => {
    const blurred: string[] = [];
    const focus = (element: FakeElement | null) => {
      if (element) Object.assign(element, { blur: () => blurred.push(element.tagName) });
      Reflect.set(document, "activeElement", element);
    };
    const field = new FakeElement("INPUT");
    body.append(field);
    focus(field);
    apply(VIEWPORT);
    expect(blurred).toEqual(["INPUT"]);
    reset();
    focus(body);
    apply(VIEWPORT);
    reset();
    const panel = new FakeElement("SECTION");
    panel.setAttribute("data-devknobs", "panel");
    body.append(panel);
    focus(panel);
    apply(VIEWPORT);
    expect(blurred).toEqual(["INPUT"]);
  });

  test("where css cannot make the page inert, hands a page node's focus to the frame as it takes it, and leaves knobs' own", () => {
    const listeners = new Map<string, EventListener>();
    Object.assign(document, {
      addEventListener: (type: string, listener: EventListener, capture?: boolean) => {
        if (capture === true) listeners.set(type, listener);
      },
      removeEventListener: (type: string, listener: EventListener, capture?: boolean) => {
        if (capture === true && listeners.get(type) === listener) listeners.delete(type);
      },
    });
    define("Element", FakeElement);
    let inert = false;
    define("CSS", {
      supports: (property: string, value: string) => inert && property === "interactivity" && value === "inert",
    });
    const blurred: string[] = [];
    const focusable = (tagName: string) =>
      Object.assign(new FakeElement(tagName), { blur: () => blurred.push(tagName) });
    const skip = focusable("A");
    const panel = new FakeElement("SECTION");
    panel.setAttribute("data-devknobs", "panel");
    const field = focusable("INPUT");
    panel.append(field);
    body.append(skip, panel);
    const focusin = (path: FakeElement[]) =>
      listeners.get("focusin")?.(Object.assign(new Event("focusin"), { composedPath: () => path }));
    apply(VIEWPORT);
    const focused: string[] = [];
    const frame = frameElement();
    Object.assign(frame, { focus: () => focused.push(frame.tagName) });
    focusin([skip, body]);
    focusin([field, panel, body]);
    expect(focused).toEqual(["IFRAME"]);
    expect(blurred).toEqual([]);
    reset();
    expect(listeners.has("focusin")).toBe(false);
    inert = true;
    apply(VIEWPORT);
    expect(listeners.has("focusin")).toBe(false);
  });

  test("keeps the window from a script's move to another document while the frame is up", () => {
    const navigation = new EventTarget();
    Reflect.set(window, "navigation", navigation);
    const bust = () => {
      const event = Object.assign(new Event("navigate", { cancelable: true }), {
        navigationType: "push",
        userInitiated: false,
        destination: { url: EARLIER, sameDocument: false },
        downloadRequest: null,
      });
      navigation.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(bust()).toBe(false);
    apply(VIEWPORT);
    expect(bust()).toBe(true);
    reset();
    expect(bust()).toBe(false);
  });

  test("comes up for a height alone, that tall, and reads it out", () => {
    apply({ ...KNOBS, height: 700 });
    expect(Reflect.get(frameElement().style, "height")).toBe("700px");
    const readout = everything().find((element) => Reflect.get(element, "className") === "size");
    expect(readout && Reflect.get(readout, "hidden")).toBe(false);
  });

  test("asks the host why a page was refused, says it under the notice, and loads the page again for more", async () => {
    const asked: string[] = [];
    let watched = 0;
    onRefused(async (url) => {
      asked.push(url);
      return watched === 0
        ? { why: "not watched", retry: { label: "find out why", run: async () => void (watched += 1) } }
        : { why: "x.com answered 200 with X-Frame-Options: DENY", details: "{}" };
    });
    apply(VIEWPORT);
    await load(PAGE, "other");
    await Bun.sleep(1);
    const named = (name: string) =>
      everything().find((element) => Reflect.get(element, "className") === name) ?? new FakeElement();
    const notice = named("blocked");
    const why = named("why");
    expect(Reflect.get(notice, "hidden")).toBe(false);
    expect(asked).toEqual([PAGE]);
    expect(why.children[0]?.textContent).toBe("not watched");
    const retry = why.children.find((node) => Reflect.get(node, "className") === "retry");
    retry?.dispatchEvent(new Event("click"));
    await Bun.sleep(1);
    expect(watched).toBe(1);
    expect(Reflect.get(notice, "hidden")).toBe(true);
    expect(Reflect.get(frameElement(), "src")).toBe(PAGE);
    await load(PAGE, "other");
    await Bun.sleep(1);
    expect(why.children.map((node) => node.textContent)).toEqual([
      "x.com answered 200 with X-Frame-Options: DENY",
      "copy details",
    ]);
    await load(PAGE);
    expect(Reflect.get(notice, "hidden")).toBe(true);
  });

  test("tells the host the frame opened and went, and loads the page again at once where the host says so", async () => {
    const heard: boolean[] = [];
    onFramed((open) => {
      heard.push(open);
    });
    let runs = 0;
    onRefused(async () =>
      runs === 0
        ? { why: "past the worker", retry: { label: "load again", now: true, run: async () => void (runs += 1) } }
        : { why: "still refused" },
    );
    apply(VIEWPORT);
    expect(heard).toEqual([true]);
    await load(PAGE, "other");
    await Bun.sleep(1);
    const named = (name: string) =>
      everything().find((element) => Reflect.get(element, "className") === name) ?? new FakeElement();
    expect(runs).toBe(1);
    expect(Reflect.get(named("blocked"), "hidden")).toBe(true);
    await load(PAGE, "other");
    await Bun.sleep(1);
    expect(runs).toBe(1);
    expect(Reflect.get(named("blocked"), "hidden")).toBe(false);
    expect(named("why").children[0]?.textContent).toBe("still refused");
    reset();
    expect(heard).toEqual([true, false]);
  });

  test("keeps the notice hidden while the host answers, and through a load again it runs at once", async () => {
    let answer = (_refusal: FrameRefusal | null) => {};
    let finish = () => {};
    onRefused(() => new Promise((resolve) => (answer = resolve)));
    apply(VIEWPORT);
    await load(PAGE, "other");
    const named = (name: string) =>
      everything().find((element) => Reflect.get(element, "className") === name) ?? new FakeElement();
    expect(Reflect.get(named("blocked"), "hidden")).toBe(true);
    answer({ why: "waiting", retry: { label: "load again", now: true, run: () => new Promise((resolve) => (finish = resolve)) } });
    await Bun.sleep(1);
    expect(Reflect.get(named("blocked"), "hidden")).toBe(true);
    expect(named("why").children).toEqual([]);
    Reflect.set(frameElement(), "src", "");
    finish();
    await Bun.sleep(1);
    expect(Reflect.get(frameElement(), "src")).toBe(PAGE);
    expect(Reflect.get(named("blocked"), "hidden")).toBe(true);
  });

  test("shows the notice where the host cannot say, or its load again fails, and keeps it hidden after a good load", async () => {
    const named = (name: string) =>
      everything().find((element) => Reflect.get(element, "className") === name) ?? new FakeElement();
    onRefused(async () => {
      throw new Error("no host");
    });
    apply(VIEWPORT);
    await load(PAGE, "other");
    await Bun.sleep(1);
    expect(Reflect.get(named("blocked"), "hidden")).toBe(false);
    onRefused(async () => ({
      why: "waiting",
      retry: { label: "load again", now: true, run: async () => Promise.reject(new Error("could not load again")) },
    }));
    await load(PAGE, "other");
    await Bun.sleep(1);
    expect(Reflect.get(named("blocked"), "hidden")).toBe(false);
    expect(named("why").children[0]?.textContent).toBe("could not load again");
    let answer = (_refusal: FrameRefusal | null) => {};
    onRefused(() => new Promise((resolve) => (answer = resolve)));
    await load(PAGE, "other");
    await load(PAGE);
    answer({ why: "too late" });
    await Bun.sleep(1);
    expect(Reflect.get(named("blocked"), "hidden")).toBe(true);
  });

  test("shows the notice once the host has not answered in time", async () => {
    const timers: (() => void)[] = [];
    const delays: number[] = [];
    Reflect.set(window, "setTimeout", (run: () => void, delay: number) => {
      delays.push(delay);
      return timers.push(run);
    });
    onRefused(() => new Promise(() => {}));
    apply(VIEWPORT);
    await load(PAGE, "other");
    const notice = everything().find((element) => Reflect.get(element, "className") === "blocked");
    expect(notice && Reflect.get(notice, "hidden")).toBe(true);
    const waited = delays.at(-1) ?? 0;
    expect(waited).toBeGreaterThan(0);
    expect(waited).toBeLessThanOrEqual(6000);
    for (const run of timers.splice(0)) run();
    expect(notice && Reflect.get(notice, "hidden")).toBe(false);
  });

  test("shows the notice at once with no host to ask", async () => {
    apply(VIEWPORT);
    await load(PAGE, "other");
    const notice = everything().find((element) => Reflect.get(element, "className") === "blocked");
    expect(notice && Reflect.get(notice, "hidden")).toBe(false);
  });

  describe("the cover over a loading frame", () => {
    const named = (name: string) =>
      everything().find((element) => Reflect.get(element, "className") === name) ?? new FakeElement();
    const covered = () => Reflect.get(named("loading"), "hidden") === false;
    /** Holds each timer by its delay, to run by hand. */
    function holdTimers(): Map<number, (() => void)[]> {
      const timers = new Map<number, (() => void)[]>();
      Reflect.set(window, "setTimeout", (run: () => void, delay: number) => {
        timers.set(delay, [...(timers.get(delay) ?? []), run]);
        return timers.size;
      });
      return timers;
    }
    const run = (timers: Map<number, (() => void)[]>, delay: number) => {
      const due = timers.get(delay) ?? [];
      timers.delete(delay);
      for (const next of due) next();
    };

    test("covers the frame as it opens, and goes once the page can be read, before its load", async () => {
      const timers = holdTimers();
      apply(VIEWPORT);
      expect(covered()).toBe(true);
      run(timers, 50);
      expect(covered()).toBe(true);
      attach();
      view.commit(PAGE);
      Reflect.set(Reflect.get(frameElement(), "contentDocument"), "readyState", "interactive");
      run(timers, 50);
      expect(covered()).toBe(false);
    });

    test("stays over the error page through each load again, and gives way to the notice on the last refusal", async () => {
      let runs = 0;
      onRefused(async () =>
        runs < 2
          ? { why: "loading the page again", retry: { label: "load again", now: true, run: async () => void (runs += 1) } }
          : { why: "still refused" },
      );
      apply(VIEWPORT);
      await load(PAGE, "other");
      await Bun.sleep(1);
      expect(runs).toBe(1);
      expect(covered()).toBe(true);
      expect(Reflect.get(named("blocked"), "hidden")).toBe(true);
      await load(PAGE, "other");
      await Bun.sleep(1);
      expect(runs).toBe(2);
      expect(covered()).toBe(true);
      await load(PAGE, "other");
      await Bun.sleep(1);
      expect(covered()).toBe(false);
      expect(Reflect.get(named("blocked"), "hidden")).toBe(false);
    });

    test("goes once a load again gets the page in", async () => {
      onRefused(async () => ({ why: "again", retry: { label: "load again", now: true, run: async () => {} } }));
      apply(VIEWPORT);
      await load(PAGE, "other");
      await Bun.sleep(1);
      expect(covered()).toBe(true);
      await load(PAGE);
      expect(covered()).toBe(false);
      expect(Reflect.get(named("blocked"), "hidden")).toBe(true);
    });

    test("gives way to the notice at once with no host to ask", async () => {
      apply(VIEWPORT);
      expect(covered()).toBe(true);
      await load(PAGE, "other");
      expect(covered()).toBe(false);
      expect(Reflect.get(named("blocked"), "hidden")).toBe(false);
    });

    test("wears the frame's scheme, and follows it while up", () => {
      const handsDown = spyOn(frameModule, "handsSchemeDown").mockReturnValue(true);
      Reflect.set(FakeElement.prototype, "getRootNode", () => body);
      try {
        holdTimers();
        apply({ ...VIEWPORT, scheme: "dark" });
        const scheme = () => Reflect.get(Reflect.get(named("loading"), "style"), "colorScheme");
        expect(covered()).toBe(true);
        expect(Reflect.get(Reflect.get(frameElement(), "style"), "colorScheme")).toBe("dark");
        expect(scheme()).toBe("dark");
        apply({ ...VIEWPORT, scheme: "light" });
        expect(scheme()).toBe("light");
      } finally {
        handsDown.mockRestore();
        Reflect.deleteProperty(FakeElement.prototype, "getRootNode");
      }
    });

    test("never stays past its cap", () => {
      const timers = holdTimers();
      onRefused(() => new Promise(() => {}));
      apply(VIEWPORT);
      expect(covered()).toBe(true);
      expect(COVER_CAP).toBeGreaterThan(6000);
      run(timers, COVER_CAP);
      expect(covered()).toBe(false);
    });
  });

  test("hands a host with nothing to wait for the frame once it is in the document", () => {
    const attached: boolean[] = [];
    onLoader((frame) => {
      attached.push(everything().some((element) => Object.is(element, frame)));
      return true;
    });
    apply(VIEWPORT);
    expect(attached).toEqual([true]);
    expect(Reflect.get(frameElement(), "src")).toBeUndefined();
  });

  test("has the host load the frame's page where it takes it, and sets the address itself where it does not", async () => {
    const loads: string[] = [];
    let takes = true;
    onFramed(async () => {});
    onLoader((_frame, url) => {
      loads.push(url);
      return takes;
    });
    onRefused(async () => ({ why: "refused", retry: { label: "load again", now: true, run: async () => {} } }));
    apply(VIEWPORT);
    await Bun.sleep(1);
    expect(loads).toEqual([PAGE]);
    expect(Reflect.get(frameElement(), "src")).toBeUndefined();
    takes = false;
    await load(PAGE, "other");
    await Bun.sleep(1);
    expect(loads).toEqual([PAGE, PAGE]);
    expect(Reflect.get(frameElement(), "src")).toBe(PAGE);
  });

  test("holds the frame's first load until the host has let it in", async () => {
    let letIn = () => {};
    onFramed((open) => (open ? new Promise<void>((resolve) => (letIn = resolve)) : undefined));
    apply(VIEWPORT);
    await Bun.sleep(1);
    expect(Reflect.get(frameElement(), "src")).toBeUndefined();
    letIn();
    await Bun.sleep(1);
    expect(Reflect.get(frameElement(), "src")).toBe(PAGE);
  });

  test("lies on the mat color picked, and takes a new one in place", () => {
    apply(VIEWPORT);
    const letterbox = everything().find(
      (element) => Reflect.get(element, "className") === "viewport",
    );
    const frame = frameElement();
    expect(letterbox?.getAttribute("data-mat")).toBe("blue");
    apply({ ...VIEWPORT, mat: "green" });
    expect(letterbox?.getAttribute("data-mat")).toBe("green");
    expect(frameElement()).toBe(frame);
  });

  test("takes a new mat color at once while a device change runs", () => {
    apply({ ...VIEWPORT, mock: false });
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "" }));
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: false, media: query }));
    const letterbox = everything().find(
      (element) => Reflect.get(element, "className") === "viewport",
    );
    const back = everything().find((element) => Reflect.get(element, "className") === "back");
    const phone = { ...VIEWPORT, mock: false, device: "iphone-16-pro" } as const;
    apply(phone);
    const opening = back && Reflect.get(back.style, "clipPath");
    expect(opening).toStartWith("path(evenodd");
    apply({ ...phone, mat: "green" });
    expect(letterbox?.getAttribute("data-mat")).toBe("green");
    expect(back && Reflect.get(back.style, "clipPath")).toBe(opening);
  });

  describe("a new mat color splashing out", () => {
    let frames: FrameRequestCallback[];
    let cancelled: number;
    const named = (name: string) =>
      everything().filter((element) => Reflect.get(element, "className") === name);
    /** Run the frames asked for at `now` ms. */
    const tick = (now: number) => {
      for (const frame of frames.splice(0)) frame(now);
    };

    beforeEach(() => {
      apply({ ...VIEWPORT, mock: false });
      define("Element", FakeElement);
      define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "" }));
      Reflect.set(window, "matchMedia", (query: string) => ({ matches: false, media: query }));
      frames = [];
      cancelled = 0;
      Reflect.set(window, "requestAnimationFrame", (callback: FrameRequestCallback) =>
        frames.push(callback),
      );
      Reflect.set(window, "cancelAnimationFrame", () => cancelled++);
    });

    test("comes over the old color from the screen, behind the device, and leaves nothing once it covers the mat", () => {
      const [letterbox] = named("viewport");
      const [back] = named("back");
      apply({ ...VIEWPORT, mock: false, mat: "green" });
      expect(letterbox?.getAttribute("data-mat")).toBe("green");
      // The mat's paint keeps the old color under the splash.
      expect(back?.getAttribute("data-mat")).toBe("blue");
      const [splash] = named("splash");
      expect(splash?.getAttribute("data-mat")).toBe("green");
      expect(splash && letterbox?.children.indexOf(splash)).toBe(
        back && (letterbox?.children.indexOf(back) ?? 0) + 1,
      );
      // Its own lines, on a grid of its own, so they take its color.
      const grid = splash?.querySelector("pattern")?.getAttribute("id");
      expect(grid).toStartWith("mat-grid-");
      expect(splash?.querySelector("rect")?.getAttribute("fill")).toBe(`url(#${grid})`);
      tick(0);
      tick(200);
      expect(String(splash && Reflect.get(splash.style, "clipPath"))).toStartWith('path("M');
      tick(1200);
      expect(named("splash")).toHaveLength(0);
      expect(back?.hasAttribute("data-mat")).toBe(false);
      expect(frames).toHaveLength(0);
    });

    test("stacks a color picked mid splash over the one on its way, and lands each in turn", () => {
      const [back] = named("back");
      apply({ ...VIEWPORT, mock: false, mat: "green" });
      tick(0);
      tick(300);
      apply({ ...VIEWPORT, mock: false, mat: "magenta" });
      expect(named("splash").map((node) => node.getAttribute("data-mat"))).toEqual([
        "green",
        "magenta",
      ]);
      tick(400);
      tick(1200);
      expect(named("splash").map((node) => node.getAttribute("data-mat"))).toEqual(["magenta"]);
      expect(back?.getAttribute("data-mat")).toBe("green");
      tick(1600);
      expect(named("splash")).toHaveLength(0);
      expect(back?.hasAttribute("data-mat")).toBe(false);
    });

    test("lands at once when a device change starts", () => {
      const [back] = named("back");
      apply({ ...VIEWPORT, mock: false, mat: "green" });
      tick(0);
      apply({ ...VIEWPORT, mock: false, mat: "green", device: "iphone-16-pro" });
      tick(100);
      expect(named("splash")).toHaveLength(0);
      expect(back?.hasAttribute("data-mat")).toBe(false);
      expect(named("viewport")[0]?.getAttribute("data-mat")).toBe("green");
    });

    test("leaves no layer and no frame when the frame goes mid splash", () => {
      apply({ ...VIEWPORT, mock: false, mat: "green" });
      tick(0);
      reset();
      expect(cancelled).toBeGreaterThan(0);
      expect(named("splash")).toHaveLength(0);
      tick(100);
      expect(frames).toHaveLength(0);
    });

    test("is instant with less motion", () => {
      Reflect.set(window, "matchMedia", (query: string) => ({
        matches: query.includes("reduce"),
        media: query,
      }));
      apply({ ...VIEWPORT, mock: false, mat: "green" });
      expect(named("splash")).toHaveLength(0);
      expect(named("viewport")[0]?.getAttribute("data-mat")).toBe("green");
      expect(named("back")[0]?.hasAttribute("data-mat")).toBe(false);
    });
  });

  test("rounds the mat's opening, then moves it a frame at a time onto a fitted screen, and back", async () => {
    apply(KNOBS);
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "" }));
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: false, media: query }));
    const frames: FrameRequestCallback[] = [];
    Reflect.set(window, "requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    Reflect.set(window, "cancelAnimationFrame", () => {});
    const keyframes: Keyframe[][] = [];
    const animate = FakeElement.prototype.animate;
    FakeElement.prototype.animate = (frames: Keyframe[]) => {
      keyframes.push(frames);
      return { finished: Promise.resolve(), currentTime: 0, cancel: () => {} };
    };
    // The drawn browser's loading line asks what moves it as the frame goes.
    Reflect.set(FakeElement.prototype, "getAnimations", () => []);
    // The letterbox sits off the window's corner, and the phone's screen is drawn fitted, at 85%,
    // its corners as round as the Duo's cover screen: the hinge's two far less. The opening
    // morphs with every corner as round as the roundest, so it keeps one even shape.
    const box = { left: 10, top: 20, width: 1500, height: 850 };
    const place = fit({ ...PHONE, height: 874 }, box);
    expect(place.transform).toBeLessThan(1);
    const fitted = [8, 58, 58, 8].map((radius) => radius * place.transform);
    const [a = 0, b = 0, c = 0, d = 0] = fitted;
    const screen = { x: 579, y: 69, width: 342, height: 744, radius: [a, b, c, d] as const };
    const whole = windowRect(box);
    const even = evenHole(screen);
    expect(even.radius).toEqual([b, b, b, b]);
    const create = document.createElement;
    Reflect.set(document, "createElement", (tag: string) => {
      const element = new FakeElement(tag.toUpperCase());
      Object.assign(element, { clientWidth: box.width, clientHeight: box.height });
      const glass = { ...screen, left: box.left + screen.x, top: box.top + screen.y };
      const isGlass = () => Reflect.get(element, "className") === "glass";
      element.getBoundingClientRect = () => (isGlass() ? glass : box);
      // The screen's corners as a mock rounds them, at the frame's own size.
      Object.defineProperty(element.style, "borderRadius", {
        get: () => (isGlass() ? "8px 58px 58px 8px" : ""),
        set: () => {},
      });
      return element;
    });
    /** Run the frames asked for, 40 ms apart, `rounds` times, and say where the opening was. */
    const play = async (rounds: number) => {
      const seen: string[] = [];
      for (let now = 0; now < rounds * 40; now += 40) {
        await Bun.sleep(0);
        for (const frame of frames.splice(0)) frame(now);
        seen.push(String(Reflect.get(back?.style ?? {}, "clipPath")));
      }
      return seen;
    };
    let back: FakeElement | undefined;
    try {
      apply({ ...KNOBS, mock: false, device: "iphone-16-pro", width: 402, height: 874 });
      back = everything().find((element) => Reflect.get(element, "className") === "back");
      const picked = await play(20);
      const round = rounded(whole);
      expect(picked).toContain(holePath(whole));
      expect(picked).toContain(holePath(holeAt(whole, round, 40, MORPH_TIME.round)));
      expect(picked).toContain(holePath(round));
      expect(picked).toContain(holePath(holeAt(round, even, 40, MORPH_TIME.mat)));
      expect(picked.at(-1)).toBe(holePath(even));
      expect(picked.at(-1)).toContain(`A${Math.round(b * 100) / 100} `);
      // A picture of the body that loads late moves the screen as the case comes in, and the opening goes with it.
      const glass = everything().find((element) => Reflect.get(element, "className") === "glass");
      const moved = { ...screen, x: screen.x + 3, y: screen.y - 2 };
      const stood = glass?.getBoundingClientRect;
      if (glass) glass.getBoundingClientRect = () => ({ ...moved, left: box.left + moved.x, top: box.top + moved.y });
      expect((await play(2)).at(-1)).toBe(holePath(evenHole(moved)));
      if (glass && stood) glass.getBoundingClientRect = stood;
      expect((await play(2)).at(-1)).toBe(holePath(even));
      apply(KNOBS);
      const removed = await play(20);
      expect(removed[0]).toBe(holePath(even));
      expect(removed).toContain(holePath(holeAt(even, round, 40, MORPH_TIME.mat)));
      expect(removed).toContain(holePath(round));
      expect(removed.at(-1)).toBe(holePath(whole));
      expect(keyframes.length).toBeGreaterThan(0);
      expect(keyframes.flat().some((frame) => "clipPath" in frame)).toBe(false);
    } finally {
      Reflect.set(document, "createElement", create);
      FakeElement.prototype.animate = animate;
      Reflect.deleteProperty(FakeElement.prototype, "getAnimations");
    }
  });

  test("turns a device in view, case and page as one, and draws it the other way once there", () => {
    apply(KNOBS);
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "" }));
    // Less movement asked for, so the phone comes up at once.
    let reduce = true;
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: reduce, media: query }));
    const frames: FrameRequestCallback[] = [];
    Reflect.set(window, "requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    Reflect.set(window, "cancelAnimationFrame", () => {});
    Reflect.set(FakeElement.prototype, "getAnimations", () => []);
    const phone = { ...KNOBS, mock: false, device: "iphone-16-pro", width: 402, height: 874 } as const;
    try {
      apply(phone);
      frames.splice(0);
      reduce = false;
      const unit = everything().find((element) => Reflect.get(element, "className") === "screen");
      const back = everything().find((element) => Reflect.get(element, "className") === "back");
      const frame = frameElement();
      expect(Reflect.get(frame.style, "width")).toBe("402px");
      apply({ ...phone, orientation: "landscape", width: 874, height: 402 });
      const glass = everything().find((element) => Reflect.get(element, "className") === "glass");
      const cover = glass?.children.at(-1);
      expect(cover?.getAttribute("class") ?? Reflect.get(cover ?? {}, "className")).toBe("screenblank");
      const seen: string[] = [];
      const covers: number[] = [];
      for (let now = 0; now <= MORPH_TIME.turn + 40; now += 40) {
        for (const callback of frames.splice(0)) callback(now);
        seen.push(String(Reflect.get(unit?.style ?? {}, "transform")));
        covers.push(Number(Reflect.get(cover?.style ?? {}, "opacity") || 0));
        expect(Reflect.get(cover?.style ?? {}, "backdropFilter") || "").toBe("");
        if (now < MORPH_TIME.turn) {
          // Held the old way all through the turn, in view, the mat whole behind it.
          expect(Reflect.get(frame.style, "width")).toBe("402px");
          expect(Reflect.get(back?.style ?? {}, "clipPath") || "").toBe("");
        }
      }
      // The page goes dark in the turn's last part, a black cover over it, and is laid out the other way unseen.
      expect(covers[1]).toBe(0);
      expect(covers.at(-1)).toBe(1);
      expect(Reflect.get(cover?.style ?? {}, "background")).toBe("#000");
      for (let now = 0; now <= MORPH_TIME.uncover + 160; now += 40) {
        for (const callback of frames.splice(0)) callback(MORPH_TIME.turn + 80 + now);
      }
      expect(Reflect.get(cover ?? {}, "hidden")).toBe(true);
      expect(Reflect.get(cover?.style ?? {}, "opacity")).toBe("");
      expect(Reflect.get(cover?.style ?? {}, "background")).toBe("");
      expect(seen[1]).toMatch(/rotate\(-\d+(\.\d+)?deg\)/);
      // Once there, it is drawn held across, its own transform no more than its scale.
      expect(Number.parseFloat(Reflect.get(frame.style, "width"))).toBeGreaterThan(700);
      expect(seen.at(-1)).not.toContain("rotate");
    } finally {
      Reflect.deleteProperty(FakeElement.prototype, "getAnimations");
    }
  });

  test("offers fit, the presets and a zoom of the wheel's own, and stores a pick", () => {
    const zooms: ZoomValue[] = [];
    onZoom((zoom) => zooms.push(zoom));
    apply({ ...VIEWPORT, zoom: 0.8 });
    const picker = everything().find((element) => element.tagName === "SELECT");
    if (!picker) throw new Error("no zoom control");
    expect(picker.children.map((option) => option.textContent)).toEqual([
      "fit 100%",
      "50%",
      "75%",
      "80%",
      "100%",
      "125%",
      "150%",
    ]);
    expect(Reflect.get(picker, "value")).toBe("0.8");
    Reflect.set(picker, "value", "1.25");
    picker.dispatchEvent(new Event("change"));
    Reflect.set(picker, "value", "fit");
    picker.dispatchEvent(new Event("change"));
    expect(zooms).toEqual([1.25, "fit"]);
  });

  test("steps the zoom from the scale the frame is drawn at, and goes back to fit", () => {
    const zooms: ZoomValue[] = [];
    onZoom((zoom) => zooms.push(zoom));
    expect(zoomKey("zoom-in")).toBe(false);
    apply(VIEWPORT);
    expect(zoomKey("zoom-in")).toBe(true);
    expect(zoomKey("zoom-out")).toBe(true);
    expect(zoomKey("zoom-fit")).toBe(true);
    expect(zooms).toEqual([1.1, 0.9, "fit"]);
  });

  test("puts the page's own address back over the frame's", async () => {
    apply(VIEWPORT);
    await load(FRAMED);
    expect(location.href).toBe(FRAMED);
    reset();
    expect(location.href).toBe(PAGE);
  });

  test("leaves the address alone once the window went back to another entry", async () => {
    apply(VIEWPORT);
    await load(FRAMED);
    location.href = EARLIER;
    reset();
    expect(location.href).toBe(EARLIER);
  });

  test("scrolls the page back to where it was", () => {
    apply(VIEWPORT);
    reset();
    expect(scrolls).toEqual([{ left: 0, top: SCROLL_Y, behavior: "instant" }]);
    expect(assigned).toEqual([]);
  });

  test("sends the window after the frame instead, when the knobs go off", async () => {
    apply(VIEWPORT);
    await load(FRAMED);
    apply(KNOBS);
    expect(assigned).toEqual([FRAMED]);
    expect(scrolls).toEqual([]);
  });

  test("stays on the entry the window went back to, when the knobs go off", async () => {
    apply(VIEWPORT);
    await load(FRAMED);
    location.href = EARLIER;
    apply(KNOBS);
    expect(assigned).toEqual([]);
    expect(location.href).toBe(EARLIER);
  });
});

describe("the frame in fresh mode", () => {
  const SWITCH = "?devknobs=fresh";
  const FRESH_PAGE = `${PAGE}${SWITCH}`;

  /** Put `devknobs=fresh` in the page's address, and give it a `sessionStorage` to look into. */
  function freshPage(): Map<string, string> {
    const session = new Map<string, string>();
    Object.assign(location, { href: FRESH_PAGE, search: SWITCH });
    Object.assign(window, {
      sessionStorage: {
        length: 0,
        key: () => null,
        getItem: (key: string) => session.get(key) ?? null,
        setItem: (key: string, value: string) => session.set(key, value),
        removeItem: (key: string) => session.delete(key),
      },
    });
    return session;
  }

  /** Let device changes move: frames run when `play` says, and each animation is done at once. */
  function moving(): { play: () => Promise<void>; still: () => void } {
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "" }));
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: false, media: query }));
    const frames: FrameRequestCallback[] = [];
    Reflect.set(window, "requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    Reflect.set(window, "cancelAnimationFrame", () => {});
    const animate = FakeElement.prototype.animate;
    FakeElement.prototype.animate = () => ({
      finished: Promise.resolve(),
      currentTime: 0,
      cancel: () => {},
    });
    Reflect.set(FakeElement.prototype, "getAnimations", () => []);
    return {
      play: async () => {
        for (let now = 0; now < 1600; now += 40) {
          await Bun.sleep(0);
          for (const frame of frames.splice(0)) frame(now);
        }
      },
      still: () => {
        FakeElement.prototype.animate = animate;
        Reflect.deleteProperty(FakeElement.prototype, "getAnimations");
      },
    };
  }

  test("tells the page in the frame the mode", () => {
    freshPage();
    apply(VIEWPORT);
    expect(frameElement().hasAttribute(FRESH_ATTRIBUTE)).toBe(true);
    expect(frameElement().hasAttribute("data-knobs-fresh")).toBe(true);
  });

  test("tells it nothing with the mode off", () => {
    apply(VIEWPORT);
    expect(frameElement().hasAttribute(FRESH_ATTRIBUTE)).toBe(false);
  });

  test("marks the load it asks for as the knobs go off", async () => {
    const session = freshPage();
    apply(VIEWPORT);
    await load(FRAMED);
    apply(KNOBS);
    // The page the window goes to is in fresh mode too.
    expect(assigned).toEqual([`${FRAMED}${SWITCH}`]);
    expect(session.has(oldKey(FRESH_RELOAD_KEY))).toBe(true);
  });

  test("leaves no mark where the frame only moved inside its document", async () => {
    const session = freshPage();
    apply(VIEWPORT);
    await load(`${PAGE}#billing`);
    apply(KNOBS);
    expect(assigned).toEqual([`${FRESH_PAGE}#billing`]);
    expect(session.has(oldKey(FRESH_RELOAD_KEY))).toBe(false);
  });

  test("stays on its page where the frame only lost the switch", async () => {
    const session = freshPage();
    apply(VIEWPORT);
    await load(PAGE);
    apply(KNOBS);
    expect(assigned).toEqual([]);
    expect(location.href).toBe(FRESH_PAGE);
    expect(session.has(oldKey(FRESH_RELOAD_KEY))).toBe(false);
  });

  test("keeps the switch in the window's address as it follows the frame", async () => {
    freshPage();
    apply(VIEWPORT);
    await load(FRAMED);
    expect(location.href).toBe(`${FRAMED}${SWITCH}`);
    await load(`${FRAMED}?tab=cards#top`);
    expect(location.href).toBe(`${FRAMED}?tab=cards&devknobs=fresh#top`);
    reset();
    expect(location.href).toBe(FRESH_PAGE);
  });

  test("leaves no mark and adds no switch with the mode off", async () => {
    const session = freshPage();
    Object.assign(location, { href: PAGE, search: "" });
    apply(VIEWPORT);
    await load(FRAMED);
    expect(location.href).toBe(FRAMED);
    apply(KNOBS);
    expect(assigned).toEqual([FRAMED]);
    expect(session.has(oldKey(FRESH_RELOAD_KEY))).toBe(false);
  });

  test("marks the load a device change ends in, and none inside the document", async () => {
    const phone = { ...KNOBS, mock: false, device: "iphone-16-pro", width: 402, height: 874 } as const;
    for (const [target, landed, marked] of [
      [FRAMED, `${FRAMED}${SWITCH}`, true],
      [`${PAGE}#billing`, `${FRESH_PAGE}#billing`, false],
    ] as const) {
      const session = freshPage();
      apply(KNOBS);
      const motion = moving();
      try {
        apply(phone);
        await motion.play();
        await load(target);
        apply(KNOBS);
        // The device is on its way out, and the window has not left yet.
        expect(assigned).toEqual([]);
        await motion.play();
        expect(assigned).toEqual([landed]);
        expect(session.has(oldKey(FRESH_RELOAD_KEY))).toBe(marked);
      } finally {
        motion.still();
      }
      reset();
      assigned = [];
      location.href = PAGE;
    }
  });
});

describe("a foldable folding", () => {
  const DUO = { ...KNOBS, device: "iphone-duo", dpr: "system", browser: "off" } as const;
  const SHUT = { ...DUO, posture: "closed", orientation: "portrait", width: 466, height: 678 } as const;
  const OPEN = { ...DUO, posture: "open", orientation: "landscape", width: 951, height: 669 } as const;
  let frames: FrameRequestCallback[] = [];
  let reduce = true;

  beforeEach(() => {
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "" }));
    reduce = true;
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: reduce, media: query }));
    frames = [];
    Reflect.set(window, "requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    Reflect.set(window, "cancelAnimationFrame", () => {});
    Reflect.set(FakeElement.prototype, "getAnimations", () => []);
  });

  afterEach(() => {
    Reflect.deleteProperty(FakeElement.prototype, "getAnimations");
  });

  const byClass = (name: string) =>
    everything().find((element) => String(Reflect.get(element, "className")).split(" ").includes(name));

  /** How the device is drawn: the frame's size, the screen's corners and place, the body. */
  function drawnAs(): string[] {
    const style = (name: string, key: string) => String(Reflect.get(byClass(name)?.style ?? {}, key) ?? "");
    return [
      style("glass", "borderRadius"),
      style("glass", "left"),
      style("glass", "top"),
      style("screen", "left"),
      style("screen", "top"),
      style("screen", "transform"),
      String(Reflect.get(frameElement().style, "width")),
      String(Reflect.get(frameElement().style, "height")),
      byClass("mock")?.getAttribute("viewBox") ?? "",
    ];
  }

  /** Run the frames asked for, 16 ms apart, until none is asked for or `until` ms. */
  function play(until = 2000): void {
    for (let now = 0; now <= until && frames.length > 0; now += 16) {
      for (const callback of frames.splice(0)) callback(now);
    }
  }

  /** How the device is drawn for `value` when it comes up that way. */
  function shown(value: typeof SHUT | typeof OPEN): string[] {
    apply(value);
    const drawn = drawnAs();
    reset();
    return drawn;
  }

  test("folds open in view onto the open screen as it is drawn picked open, and shut onto the folded one", () => {
    const open = shown(OPEN);
    const shut = shown(SHUT);
    expect(open[0]).toBe("55px 55px 55px 55px");
    expect(shut[0]).toBe("8px 59px 59px 8px");
    apply(SHUT);
    expect(drawnAs()).toEqual(shut);
    reduce = false;
    apply(OPEN);
    // Live and shut for the first of the way, a copy of the half that turns fading in over it, then
    // laid out open, the half that stays live under a dim, the copy turning over it.
    const style = (name: string, key: string) => String(Reflect.get(byClass(name)?.style ?? {}, key) ?? "");
    // Each side of the half that turns is its body, the window onto the page its screen is, and the shade over
    // it, then the side wall between the two, and nothing down the hinge.
    const leaves = () => byClass("fold")?.children[0]?.children ?? [];
    expect(Reflect.get(frameElement().style, "width")).toBe("466px");
    expect(leaves()).toHaveLength(7);
    // Its body whole, only its screen faded, so nothing behind the device shows through.
    expect(Reflect.get(leaves()[3]?.style ?? {}, "opacity") || "").toBe("");
    expect(Reflect.get(leaves()[3]?.children[0]?.style ?? {}, "opacity")).toBe("0");
    expect(String(Reflect.get(leaves()[3]?.style ?? {}, "transform"))).toContain(" rotateY(0deg) ");
    // The first frame after the click draws it at rest still, and it moves on the next.
    for (const callback of frames.splice(0)) callback(1000);
    expect(String(Reflect.get(leaves()[3]?.style ?? {}, "transform"))).toContain(" rotateY(0deg) ");
    for (const callback of frames.splice(0)) callback(1016);
    expect(String(Reflect.get(leaves()[3]?.style ?? {}, "transform"))).toMatch(/rotateY\(-\d+(\.\d+)?deg\)/);
    for (let now = 1032; now < 1200; now += 16) {
      for (const callback of frames.splice(0)) callback(now);
    }
    expect(Reflect.get(frameElement().style, "width")).toBe("951px");
    expect(style("screen", "visibility")).toBe("");
    expect(style("screen", "clipPath")).toStartWith("polygon(");
    expect(style("screen", "transform")).toStartWith("translate(");
    expect(style("screen", "filter")).toBe("");
    const cover = byClass("glass")?.children.at(-1);
    expect(Reflect.get(cover ?? {}, "hidden")).toBe(false);
    expect(Reflect.get(cover?.style ?? {}, "background")).toBe("#000");
    expect(Number(Reflect.get(cover?.style ?? {}, "opacity"))).toBeGreaterThan(0);
    expect(Reflect.get(cover?.style ?? {}, "backdropFilter") || "").toBe("");
    expect(style("back", "clipPath")).toBe("");
    play();
    // Nothing left at rest: no layer, clip, transform of its own, dim or filter.
    expect(byClass("fold")).toBeUndefined();
    expect(drawnAs()).toEqual(open);
    expect(style("screen", "clipPath")).toBe("");
    expect(Reflect.get(cover ?? {}, "hidden")).toBe(true);
    expect(Reflect.get(cover?.style ?? {}, "opacity")).toBe("");
    expect(Reflect.get(cover?.style ?? {}, "background")).toBe("");
    // Shutting, it stays laid out open, live, till the last of the way, where the copy hands over.
    apply(SHUT);
    const widths: string[] = [];
    let handing = false;
    for (let now = 0; now <= 2000 && byClass("fold"); now += 16) {
      for (const callback of frames.splice(0)) callback(now);
      widths.push(String(Reflect.get(frameElement().style, "width")));
      const fading = Number(Reflect.get(leaves()[3]?.children[0]?.style ?? {}, "opacity") || 1);
      if (byClass("fold") && widths.at(-1) === "466px" && fading < 1) handing = true;
    }
    expect(widths.slice(0, 20).every((width) => width === "951px")).toBe(true);
    expect(handing).toBe(true);
    // Shut, sharp and lit, a whole fold's time after its first frame, which drew it at rest, to a frame.
    const landed = (widths.length - 1) * 16;
    expect(landed).toBeGreaterThanOrEqual(FOLD_TIME);
    expect(landed).toBeLessThan(FOLD_TIME + 16);
    expect(byClass("fold")).toBeUndefined();
    expect(drawnAs()).toEqual(shut);
  });

  test("never lets the mat show inside the device: whole bodies, each screen's own corners, start to end", () => {
    const open = shown(OPEN);
    const shut = shown(SHUT);
    apply(SHUT);
    reduce = false;
    for (const [to, end] of [
      [OPEN, open],
      [SHUT, shut],
    ] as const) {
      apply(to);
      let seen = 0;
      for (let now = 0; now <= 2000 && byClass("fold"); now += 16) {
        const leaves = byClass("fold")?.children[0]?.children ?? [];
        const [inner, , , outer] = leaves;
        // Neither copy of the half that turns is ever see-through, only its screen fades.
        expect(Reflect.get(inner?.style ?? {}, "opacity") || "").toBe("");
        expect(Reflect.get(outer?.style ?? {}, "opacity") || "").toBe("");
        expect(Reflect.get(inner?.children[0]?.style ?? {}, "borderRadius")).toBe(open[0]);
        expect(Reflect.get(outer?.children[0]?.style ?? {}, "borderRadius")).toBe(shut[0]);
        // The pictures each window shows are rounded as their screen, the window cut with true curves, and
        // the shade over the turned screen rounded as it is, square only at the hinge.
        const [, innerWindow, innerVeil, , outerWindow, outerVeil] = leaves;
        expect(Reflect.get(innerWindow?.children[1]?.style ?? {}, "borderRadius")).toBe(open[0]);
        expect(Reflect.get(outerWindow?.children[1]?.style ?? {}, "borderRadius")).toBe(shut[0]);
        expect(Reflect.get(innerVeil?.children[0]?.style ?? {}, "borderRadius")).toBe("55px 0px 0px 55px");
        expect(Reflect.get(outerVeil?.children[0]?.style ?? {}, "borderRadius")).toBe(shut[0]);
        for (const window of [innerWindow, outerWindow]) {
          const clip = String(Reflect.get(window?.style ?? {}, "clipPath") ?? "");
          if (Reflect.get(window?.style ?? {}, "visibility") !== "hidden") expect(clip).toStartWith('path("M');
        }
        // The device itself is drawn whole and opaque, its screen with its own corners, the mat uncut.
        const glass = String(Reflect.get(byClass("glass")?.style ?? {}, "borderRadius"));
        expect([open[0], shut[0]]).toContain(glass);
        expect(Reflect.get(byClass("screen")?.style ?? {}, "visibility") || "").toBe("");
        expect(Reflect.get(byClass("screen")?.style ?? {}, "opacity") || "").toBe("");
        expect(Reflect.get(byClass("back")?.style ?? {}, "clipPath") || "").toBe("");
        for (const callback of frames.splice(0)) callback(now);
        seen++;
      }
      expect(seen).toBeGreaterThan(20);
      expect(drawnAs()).toEqual(end);
    }
  });

  test("folds back from where it got to, and lands at once for a turn", () => {
    const shut = shown(SHUT);
    apply(SHUT);
    reduce = false;
    apply(OPEN);
    for (let now = 0; now < 250; now += 16) {
      for (const callback of frames.splice(0)) callback(now);
    }
    expect(byClass("fold")).toBeDefined();
    apply(SHUT);
    play();
    expect(byClass("fold")).toBeUndefined();
    expect(drawnAs()).toEqual(shut);
    apply(OPEN);
    for (let now = 0; now < 250; now += 16) {
      for (const callback of frames.splice(0)) callback(now);
    }
    // A turn while it folds lands the fold, and turns from there.
    apply({ ...OPEN, orientation: "portrait", width: 669, height: 951 });
    expect(byClass("fold")).toBeUndefined();
    expect(Reflect.get(byClass("screen")?.style ?? {}, "clipPath")).toBe("");
    expect(Reflect.get(frameElement().style, "width")).toBe("951px");
    play();
    expect(Reflect.get(frameElement().style, "width")).toBe("669px");
  });

  test("turns in either posture", () => {
    apply(OPEN);
    reduce = false;
    apply({ ...OPEN, orientation: "portrait", width: 669, height: 951 });
    expect(byClass("fold")).toBeUndefined();
    play();
    expect(Reflect.get(frameElement().style, "width")).toBe("669px");
    // Shut onto the cover held across, its top to the right: the fold is laid out turned over and turned back.
    apply({ ...SHUT, orientation: "landscape", width: 678, height: 466 });
    expect(Reflect.get(byClass("fold")?.style ?? {}, "transform")).toBe("rotate(180deg)");
    play();
    expect(byClass("fold")).toBeUndefined();
    expect(Reflect.get(frameElement().style, "width")).toBe("678px");
    // With less motion it lands at once.
    reset();
    reduce = true;
    apply({ ...OPEN, orientation: "portrait", width: 669, height: 951 });
    const buttons = () =>
      (everything().find((element) => element.getAttribute("class") === "mock")?.children ?? [])
        .filter((node) => node.getAttribute("class") === "button")
        .map((node) => [node.getAttribute("x"), node.getAttribute("y"), node.getAttribute("width")].join(" "));
    const upright = buttons();
    apply({ ...SHUT, orientation: "landscape", width: 678, height: 466 });
    expect(Reflect.get(frameElement().style, "width")).toBe("678px");
    // Unfolded from the cover held across, the case is the same phone's, half round; picked again, as it is drawn.
    apply({ ...OPEN, orientation: "portrait", width: 669, height: 951 });
    expect(upright.length).toBeGreaterThan(0);
    expect(buttons()).not.toEqual(upright);
    const viewBox = (everything().find((element) => element.getAttribute("class") === "mock")?.getAttribute("viewBox") ?? "").split(" ").map(Number);
    const [, , mockWidth = 0] = viewBox;
    expect(buttons().map((one) => {
      const [x = 0, , width = 0] = one.split(" ").map(Number);
      return Math.round((mockWidth - x - width) * 100) / 100 + 0;
    }).sort((a, b) => a - b)).toEqual(upright.map((one) => Number(one.split(" ")[0])).sort((a, b) => a - b));
    apply({ ...OPEN, orientation: "landscape" });
    apply({ ...OPEN, orientation: "portrait", width: 669, height: 951 });
    expect(buttons()).toEqual(upright);
  });

  test("leaves nothing behind when the frame goes mid fold, and swaps at once with less movement", () => {
    apply(SHUT);
    reduce = false;
    apply(OPEN);
    for (let now = 0; now < 250; now += 16) {
      for (const callback of frames.splice(0)) callback(now);
    }
    reset();
    expect(everything().some((element) => Reflect.get(element, "className") === "fold")).toBe(false);
    frames.splice(0);
    reduce = true;
    apply(SHUT);
    apply(OPEN);
    expect(byClass("fold")).toBeUndefined();
    expect(Reflect.get(frameElement().style, "width")).toBe("951px");
  });

  test("keeps the ruler readout synced with committed posture during slider scrub, half-open rest, unfold, and fold, and hides the veil at rest", () => {
    const captionText = () => String(Reflect.get(byClass("size")?.children[0] ?? {}, "textContent") ?? "");
    const FLIP_CLOSED = merge(DEFAULT_STATE, {
      device: "galaxy-z-flip-8",
      posture: "closed",
      orientation: "portrait",
      mock: true,
      browser: "off",
      dpr: "system",
    });
    const FLIP_OPEN = merge(FLIP_CLOSED, { posture: "open" });
    apply(FLIP_CLOSED);
    expect(captionText()).toBe("Galaxy Z Flip 8 (closed) · 422 × 466");
    expect(Reflect.get(byClass("veil") ?? {}, "hidden")).toBe(true);
    expect(Reflect.get(byClass("veil") ?? {}, "className")).toBe("veil");
    reduce = false;
    // Dragging the slider past HAND_OVER and releasing at 0.333 never switches the ruler to "(open)" while committed state is still closed.
    expect(takeHinge(FLIP_CLOSED)).toBe(true);
    expect(moveHinge(0.5)).toBe(true);
    for (let now = 0; now < 300; now += 16) {
      for (const callback of frames.splice(0)) callback(now);
      expect(captionText()).toBe("Galaxy Z Flip 8 (closed) · 422 × 466");
    }
    expect(letGo(0.333)).toBe(true);
    for (let now = 300; now < 700; now += 16) {
      for (const callback of frames.splice(0)) callback(now);
      expect(captionText()).toBe("Galaxy Z Flip 8 (closed) · 422 × 466");
    }
    // Committing unfold immediately updates the ruler to "(open)" and keeps it there through landing.
    apply(FLIP_OPEN);
    expect(captionText()).toBe("Galaxy Z Flip 8 (open) · 412 × 960");
    for (let now = 700; now <= 2000 && byClass("fold"); now += 16) {
      for (const callback of frames.splice(0)) callback(now);
      expect(captionText()).toBe("Galaxy Z Flip 8 (open) · 412 × 960");
    }
    expect(byClass("fold")).toBeUndefined();
    expect(Reflect.get(frameElement().style, "width")).toBe("412px");
    expect(Reflect.get(frameElement().style, "height")).toBe("960px");
    expect(captionText()).toBe("Galaxy Z Flip 8 (open) · 412 × 960");
    // Folding back immediately updates the ruler to "(closed)" and lands cleanly with the veil hidden.
    apply(FLIP_CLOSED);
    expect(captionText()).toBe("Galaxy Z Flip 8 (closed) · 422 × 466");
    for (let now = 0; now <= 2000 && byClass("fold"); now += 16) {
      for (const callback of frames.splice(0)) callback(now);
      expect(captionText()).toBe("Galaxy Z Flip 8 (closed) · 422 × 466");
    }
    expect(byClass("fold")).toBeUndefined();
    expect(Reflect.get(frameElement().style, "width")).toBe("422px");
    expect(Reflect.get(frameElement().style, "height")).toBe("466px");
    expect(Reflect.get(byClass("veil") ?? {}, "hidden")).toBe(true);
    expect(Reflect.get(byClass("veil") ?? {}, "className")).toBe("veil");
  });

  test("renders exact viewport dimensions, synced ruler labels, and screen clipping across all foldables, postures, and rotations", () => {
    const captionText = () => String(Reflect.get(byClass("size")?.children[0] ?? {}, "textContent") ?? "");
    const CASES = [
      { device: "galaxy-z-flip-8", name: "Galaxy Z Flip 8", closed: [422, 466], open: [412, 960] },
      { device: "galaxy-z-fold-7", name: "Galaxy Z Fold 7", closed: [412, 960], open: [875, 971] },
      { device: "galaxy-z-fold-8", name: "Galaxy Z Fold 8", closed: [476, 752], open: [732, 980] },
      { device: "iphone-duo", name: "iPhone Duo", closed: [466, 678], open: [669, 951] },
    ] as const;
    for (const item of CASES) {
      for (const posture of ["closed", "open"] as const) {
        for (const orientation of ["portrait", "landscape"] as const) {
          const base = item[posture];
          const [w, h] = orientation === "portrait" ? base : [base[1], base[0]];
          const state = merge(DEFAULT_STATE, {
            device: item.device,
            posture,
            orientation,
            mock: true,
            browser: "off",
            dpr: "system",
          });
          apply(state);
          expect(Reflect.get(frameElement().style, "width")).toBe(`${w}px`);
          expect(Reflect.get(frameElement().style, "height")).toBe(`${h}px`);
          expect(captionText()).toBe(`${item.name} (${posture}) · ${w} × ${h}`);
          // Screen area is clipped to the bezel's rounded corners so page content cannot overflow outside the frame.
          const pageClip = String(Reflect.get(byClass("page")?.style ?? {}, "clipPath") ?? "");
          const glassRadius = String(Reflect.get(byClass("glass")?.style ?? {}, "borderRadius") ?? "");
          expect(pageClip).toStartWith("inset(0 round ");
          expect(glassRadius.split(" ")).toHaveLength(4);
          expect(Reflect.get(byClass("veil") ?? {}, "hidden")).toBe(true);
          reset();
        }
      }
    }
  });
});

/** A phone with no ratio and no browser drawn, which the fakes cannot measure or draw. */
const PHONE_KNOBS = { device: "iphone-16-pro", dpr: "system", browser: "off" } as const;

describe("a phone's body", () => {
  /** An image that settles a task after it is asked for, the way `ok` says. */
  function fakeImage(ok: boolean): void {
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => (ok ? this.onload : this.onerror)?.());
      }
    }
    define("Image", FakeImage);
  }

  function mockDrawing(): FakeElement {
    const drawing = everything().find((element) => element.getAttribute("class") === "mock");
    if (!drawing) throw new Error("no mock");
    return drawing;
  }

  function pageBox(): FakeElement {
    const found = everything().find((element) => String(Reflect.get(element, "className")).startsWith("page"));
    if (!found) throw new Error("no page box");
    return found;
  }

  function glass(): FakeElement {
    const found = everything().find((element) =>
      String(Reflect.get(element, "className")).startsWith("glass"),
    );
    if (!found) throw new Error("no glass");
    return found;
  }

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Image");
  });

  test("is Apple's bezel image once it has loaded, with the frame where it was before", async () => {
    fakeImage(true);
    apply(merge(DEFAULT_STATE, { device: "iphone-18-pro-max", dpr: "system", browser: "off" }));
    // The drawn mock stands in while it loads, the screen already where the image has it.
    expect(mockDrawing().children.map((element) => element.tagName)).toContain("path");
    const left = Reflect.get(glass().style, "left");
    expect(left).toBe(`${(75 - 21) / 3}px`);
    await Bun.sleep(0);
    const [image, ...rest] = mockDrawing().children;
    // The island goes flat black over the image's.
    expect(rest.map((element) => element.getAttribute("class"))).toEqual(["sensor"]);
    expect(image?.tagName).toBe("image");
    expect(image?.getAttribute("href")).toEndWith("/bezels/iphone-18-pro-max.webp");
    expect(image?.getAttribute("width")).toBe("490");
    expect(Reflect.get(glass().style, "left")).toBe(left);
    expect(Reflect.get(glass().style, "borderRadius")).toBe("62px 62px 62px 62px");
    expect(Reflect.get(pageBox().style, "clipPath")).toBe("inset(0 round 62px 62px 62px 62px)");
    // Black from 2px past the screen's edge to 2 device pixels in, between the screen and the body.
    const siblings = glass().parent?.children ?? [];
    const ring = siblings[siblings.indexOf(glass()) + 1];
    expect(ring && Reflect.get(ring, "className")).toBe("ring");
    expect(siblings[siblings.indexOf(glass()) + 2]).toBe(mockDrawing());
    expect(Reflect.get(ring?.style ?? {}, "left")).toBe(`${(75 - 21) / 3 - 2}px`);
    expect(Reflect.get(ring?.style ?? {}, "borderRadius")).toBe("64px 64px 64px 64px");
    expect(Reflect.get(ring?.style ?? {}, "boxShadow")).toBe(`inset 0 0 0 ${UNDER + RING / window.devicePixelRatio}px #000`);
    // A plain round clip, no superellipse.
    expect(Reflect.get(glass(), "className")).toBe("glass mocked");
  });

  test("ends a turn where the frame is drawn, on the same device pixel, at a part way ratio", () => {
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "" }));
    Reflect.set(window, "requestAnimationFrame", () => 0);
    Reflect.set(window, "cancelAnimationFrame", () => {});
    // An unscrolled letterbox, its drawing centered in it as the stage centers it.
    const room = { width: 1500, height: 851 };
    const create = document.createElement;
    Reflect.set(document, "createElement", (tag: string) => {
      const element = Object.assign(new FakeElement(tag.toUpperCase()), {
        clientWidth: room.width,
        clientHeight: room.height,
        scrollLeft: 0,
        scrollTop: 0,
      });
      const centered = (length: "width" | "height") =>
        Math.max(0, (room[length] - Number.parseFloat(Reflect.get(element.style, length))) / 2);
      element.getBoundingClientRect = () =>
        Reflect.get(element, "className") === "drawing"
          ? { left: centered("width"), top: centered("height"), width: 0, height: 0 }
          : { left: 0, top: 0, width: room.width, height: room.height };
      return element;
    });
    const phone = { device: "iphone-16-pro", dpr: "system", browser: "off", width: 402, height: 874 } as const;
    try {
      for (const ratio of [1.25, 2.5]) {
        Reflect.set(window, "devicePixelRatio", ratio);
        let reduce = true;
        Reflect.set(window, "matchMedia", (query: string) => ({ matches: reduce, media: query }));
        apply(merge(DEFAULT_STATE, phone));
        reduce = false;
        let target: { x: number; y: number } | null = null;
        const turn = spyOn(turnModule, "turnDevice").mockImplementation((value, _angle, rect, _scene, draw) => {
          target = rect;
          draw(value);
        });
        try {
          apply(merge(DEFAULT_STATE, { ...phone, orientation: "landscape", width: 874, height: 402 }));
        } finally {
          turn.mockRestore();
        }
        const unit = everything().find((element) => Reflect.get(element, "className") === "screen");
        const drawing = everything().find((element) => Reflect.get(element, "className") === "drawing");
        const scale = Number(/scale\(([\d.]+)\)/.exec(String(Reflect.get(unit?.style ?? {}, "transform")))?.[1]);
        // Where the turned screen is drawn: the drawing, the scaled wrapper in it, the glass in that.
        const drawn = (side: "left" | "top") =>
          Number(Reflect.get(drawing?.getBoundingClientRect() ?? {}, side)) +
          Number.parseFloat(Reflect.get(unit?.style ?? {}, side)) +
          Number.parseFloat(Reflect.get(glass().style, side)) * scale;
        const end: { x: number; y: number } = target ?? { x: Number.NaN, y: Number.NaN };
        expect(end.x).toBeCloseTo(drawn("left"), 9);
        expect(end.y).toBeCloseTo(drawn("top"), 9);
        // On a whole device pixel.
        expect(end.x * ratio).toBeCloseTo(Math.round(end.x * ratio), 9);
        expect(end.y * ratio).toBeCloseTo(Math.round(end.y * ratio), 9);
      }
    } finally {
      Reflect.set(window, "devicePixelRatio", 1);
      Reflect.set(document, "createElement", create);
    }
  });

  test("is the drawn mock when the image does not load, as with the folder deleted", async () => {
    fakeImage(false);
    apply(merge(DEFAULT_STATE, { device: "iphone-16-plus", dpr: "system", browser: "off" }));
    expect(Reflect.get(glass().style, "left")).toBe(`${(90 - 23) / 3}px`);
    await Bun.sleep(0);
    const tags = mockDrawing().children.map((element) => element.tagName);
    expect(tags).toEqual([...Array(5).fill("rect"), "path", "path", "rect"]);
    expect(Reflect.get(glass().style, "left")).toBe(`${19.7 + 2.7}px`);
    expect(Reflect.get(glass().style, "borderRadius")).toBe("55.8px 55.8px 55.8px 55.8px");
    expect(Reflect.get(pageBox().style, "clipPath")).toBe("inset(0 round 55.8px 55.8px 55.8px 55.8px)");
  });

  test("clips the page to the screen's corners, never the glass, so the touch dot goes over the island", async () => {
    fakeImage(true);
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "", transform: "none" }));
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: true, media: query }));
    Reflect.set(window, "cancelAnimationFrame", () => {});
    apply(merge(DEFAULT_STATE, { device: "iphone-18-pro-max", dpr: "system", browser: "auto" }));
    await Bun.sleep(0);
    // A clip on the glass makes it a stacking context, and the dot in it goes under the body.
    expect(Reflect.get(glass().style, "clipPath")).toBeUndefined();
    const dot = glass().descendants().find((element) => Reflect.get(element, "className") === "touchdot");
    expect(dot).toBeDefined();
    const siblings = glass().parent?.children ?? [];
    expect(siblings.indexOf(mockDrawing())).toBeGreaterThan(siblings.indexOf(glass()));
    // The page sits under the browser's bars, and its clip reaches out to the screen's edges.
    const left = Number.parseFloat(String(Reflect.get(pageBox().style, "left")));
    const top = Number.parseFloat(String(Reflect.get(pageBox().style, "top")));
    const clip = String(Reflect.get(pageBox().style, "clipPath"));
    expect(top).toBeGreaterThan(0);
    expect(clip).toStartWith(`inset(${-top}px `);
    expect(clip).toEndWith(` ${-left}px round 62px 62px 62px 62px)`);
  });

  test("is the drawn mock for a device without an image, and none with the mock off", () => {
    fakeImage(true);
    apply(merge(DEFAULT_STATE, { device: "iphone-se", browser: "off" }));
    expect(mockDrawing().children.map((element) => element.tagName)).toContain("path");
    apply(merge(DEFAULT_STATE, { device: "iphone-18-pro", browser: "off", mock: false }));
    expect(everything().some((element) => element.getAttribute("class") === "mock")).toBe(false);
  });
});

describe("the device pixel ratio", () => {
  type Query = { matches: boolean; media: string; onchange: (() => void) | null };
  let queries: Query[] = [];

  beforeEach(() => {
    queries = [];
    Reflect.set(window, "matchMedia", (media: string) => {
      const query: Query = { matches: true, media, onchange: null };
      queries.push(query);
      return query;
    });
  });

  test("draws the frame again when it changes with no resize, and stops watching once released", () => {
    apply(merge(DEFAULT_STATE, PHONE_KNOBS));
    const watched = () => queries.filter((query) => query.media.startsWith("(resolution:"));
    expect(watched().map((query) => query.media)).toEqual(["(resolution: 1dppx)"]);
    const first = watched()[0];
    expect(first?.onchange).toBeFunction();
    // Drawn again at the same ratio, the same watch stays.
    first?.onchange?.();
    expect(watched()).toHaveLength(1);
    Reflect.set(window, "devicePixelRatio", 1.100000023841858);
    first?.onchange?.();
    expect(watched().map((query) => query.media)).toEqual([
      "(resolution: 1dppx)",
      "(resolution: 1.100000023841858dppx)",
    ]);
    expect(first?.onchange).toBeNull();
    reset();
    expect(watched()[1]?.onchange).toBeNull();
  });
});

describe("the touch cursor over the screen", () => {
  const phone = merge(DEFAULT_STATE, { ...PHONE_KNOBS, mock: false });
  let frames: FrameRequestCallback[] = [];
  let reduce = true;

  beforeEach(() => {
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "", transform: "none" }));
    reduce = true;
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: reduce, media: query }));
    frames = [];
    Reflect.set(window, "requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    Reflect.set(window, "cancelAnimationFrame", () => {});
    Reflect.set(FakeElement.prototype, "getAnimations", () => []);
  });

  afterEach(() => {
    Reflect.deleteProperty(FakeElement.prototype, "getAnimations");
  });

  function byClass(name: string): FakeElement {
    const found = everything().find((element) =>
      String(Reflect.get(element, "className")).split(" ").includes(name),
    );
    if (!found) throw new Error(`no ${name}`);
    return found;
  }

  /** Bring the frame up for `state`, its knobs with it. */
  function show(state: typeof phone): void {
    apply(state);
    sync(state);
  }

  /** The frame's copy says where the pointer is on its page. True where the page above takes it. */
  function mark(frame: FakeElement, at: Mark["at"]): boolean {
    const detail: Mark = { at, pressed: false, held: false };
    return !frame.dispatchEvent(new CustomEvent(MARK_EVENT, { detail, cancelable: true }));
  }

  /** Where the cursor is drawn, or null while it is hidden. */
  function dotAt(): string | null {
    const [dot] = byClass("touchdot").children;
    if (!dot || Reflect.get(dot, "hidden")) return null;
    return String(Reflect.get(dot.style, "transform"));
  }

  test("hides the mouse on a phone's screen, its layer as big as the screen and zoomed with it", () => {
    show(merge(phone, { dpr: 3 }));
    const layer = byClass("touchdot");
    expect(byClass("glass").hasAttribute("data-touch")).toBe(true);
    expect(Reflect.get(layer, "hidden")).toBe(false);
    expect(Reflect.get(layer.style, "width")).toBe("402px");
    expect(Reflect.get(layer.style, "height")).toBe("874px");
    expect(Reflect.get(layer.style, "transform")).toBe("scale(3)");
  });

  test("leaves the mouse a mouse with the knob off, and on a device without touch", () => {
    show(phone);
    expect(byClass("glass").hasAttribute("data-touch")).toBe(true);
    sync(merge(phone, { touchPointer: false }));
    expect(byClass("glass").hasAttribute("data-touch")).toBe(false);
    expect(mark(frameElement(), { x: 10, y: 20 })).toBe(false);
    sync(phone);
    expect(byClass("glass").hasAttribute("data-touch")).toBe(true);
    reset();
    show(merge(phone, { device: "desktop" }));
    expect(byClass("glass").hasAttribute("data-touch")).toBe(false);
  });

  test("draws the page's pointer under Safari's bars, where the page starts on the screen", () => {
    show(merge(phone, { browser: "auto" }));
    const page = byClass("placed");
    const left = Number.parseFloat(String(Reflect.get(page.style, "left")));
    const top = Number.parseFloat(String(Reflect.get(page.style, "top")));
    expect(top).toBeGreaterThan(0);
    expect(mark(frameElement(), { x: 10, y: 20 })).toBe(true);
    expect(dotAt()).toBe(`translate(${10 + left}px, ${20 + top}px)`);
    expect(mark(frameElement(), null)).toBe(true);
    expect(dotAt()).toBeNull();
  });

  test("shows no cursor on a screen that turns", () => {
    apply(KNOBS);
    show(phone);
    expect(mark(frameElement(), { x: 10, y: 20 })).toBe(true);
    expect(dotAt()).toBe("translate(10px, 20px)");
    reduce = false;
    apply(merge(phone, { orientation: "landscape", width: 874, height: 402 }));
    expect(dotAt()).toBeNull();
    expect(mark(frameElement(), { x: 10, y: 20 })).toBe(true);
    expect(dotAt()).toBeNull();
  });

  test("shows no cursor on a screen that folds", () => {
    const duo = merge(phone, { device: "iphone-duo", mock: true });
    show(merge(duo, { posture: "closed", width: 466, height: 678 }));
    expect(mark(frameElement(), { x: 10, y: 20 })).toBe(true);
    expect(dotAt()).toBe("translate(10px, 20px)");
    reduce = false;
    apply(merge(duo, { posture: "open", orientation: "landscape", width: 951, height: 669 }));
    expect(byClass("fold")).toBeDefined();
    expect(dotAt()).toBeNull();
    expect(mark(frameElement(), { x: 10, y: 20 })).toBe(true);
    expect(dotAt()).toBeNull();
  });

  test("gives the mouse back with the window's own page, while the frame still fades", async () => {
    show(phone);
    const glass = byClass("glass");
    const frame = frameElement();
    expect(glass.hasAttribute("data-touch")).toBe(true);
    reduce = false;
    const animate = FakeElement.prototype.animate;
    // Each fade is done at once, until the window has its own page back: the veil then stays over it.
    FakeElement.prototype.animate = () => ({
      finished: scrolls.length === 0 ? Promise.resolve() : new Promise(() => {}),
      currentTime: 0,
      cancel: () => {},
    });
    try {
      apply(KNOBS);
      for (let now = 0; now < 4000 && scrolls.length === 0; now += 40) {
        await Bun.sleep(0);
        for (const callback of frames.splice(0)) callback(now);
      }
      // The window has its own page back, and the frame is not gone yet.
      expect(scrolls).toHaveLength(1);
      expect(frameElement()).toBe(frame);
      expect(glass.hasAttribute("data-touch")).toBe(false);
      expect(Reflect.get(byClass("touchdot"), "hidden")).toBe(true);
      expect(mark(frame, { x: 10, y: 20 })).toBe(false);
    } finally {
      FakeElement.prototype.animate = animate;
    }
  });

  test("leaves nothing of the cursor once the frame goes", () => {
    show(phone);
    const glass = byClass("glass");
    const layer = byClass("touchdot");
    const frame = frameElement();
    expect(glass.children).toContain(layer);
    expect(mark(frame, { x: 10, y: 20 })).toBe(true);
    reset();
    expect(glass.hasAttribute("data-touch")).toBe(false);
    expect(glass.children).not.toContain(layer);
    expect(mark(frame, { x: 10, y: 20 })).toBe(false);
  });

  /** An element as far as a copy of it is made, searched by class or tag, and written out. */
  class KeptElement extends FakeElement {
    override cloneNode(): KeptElement {
      const copy = new KeptElement(this.tagName);
      for (const [name, value] of this.attributes) copy.setAttribute(name, value);
      copy.append(...this.children.map((child) => child.cloneNode(true)));
      return copy;
    }

    override querySelectorAll(selector: string): FakeElement[] {
      return [...this.descendants()].filter((node) =>
        selector.startsWith(".")
          ? node.getAttribute("class")?.split(" ").includes(selector.slice(1))
          : node.tagName === selector.toUpperCase(),
      );
    }

    override querySelector(selector: string): FakeElement | null {
      return this.querySelectorAll(selector)[0] ?? null;
    }

    get outerHTML(): string {
      const attributes = [...this.attributes].map(([name, value]) => ` ${name}="${value}"`);
      const inner = this.children.map((child) => String(Reflect.get(child, "outerHTML")));
      return `<${this.tagName}${attributes.join("")}>${inner.join("")}</${this.tagName}>`;
    }
  }

  test("keeps no cursor in the drawing kept for the next page", () => {
    const kept = new Map<string, string>();
    Reflect.set(window, "sessionStorage", {
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    });
    const node = (tag: string, name: string, ...children: KeptElement[]) => {
      const element = new KeptElement(tag);
      if (name) element.setAttribute("class", name);
      element.append(...children);
      return element;
    };
    const glass = node("DIV", "glass", node("IFRAME", ""), node("DIV", "touchdot", node("DIV", "dot")));
    glass.setAttribute("data-touch", "");
    const letterbox = node("DIV", "viewport", glass);
    if (!(letterbox instanceof HTMLElement)) throw new Error("no letterbox");
    const look = {
      background: "rgb(255, 255, 255)",
      top: "rgb(255, 255, 255)",
      bottom: "rgb(255, 255, 255)",
      header: false,
      footer: false,
      under: [],
      dark: false,
      scheme: "light",
      host: "localhost:3000",
      canBack: false,
      canForward: false,
    } as const;
    keepDrawing({ letterbox, zoom: "fit", key: "key", css: "", look });
    const html = String(Reflect.get(JSON.parse(kept.get(oldKey(SNAPSHOT_KEY)) ?? "{}"), "html"));
    expect(html).toBe('<DIV class="viewport"><DIV class="glass"></DIV></DIV>');
    // The live frame keeps its own.
    expect(glass.hasAttribute("data-touch")).toBe(true);
    expect(glass.children).toHaveLength(2);
  });
});

describe("a new identity", () => {
  beforeEach(() => {
    Object.assign(window, { setTimeout });
  });

  const phone = merge(DEFAULT_STATE, PHONE_KNOBS);
  const pixel = merge(phone, { device: "pixel-9", dpr: "system" });

  function framePhone(): void {
    apply(phone);
    sync(phone);
  }

  function pick(state: typeof phone): void {
    apply(state);
    sync(state);
  }

  test("patches the frame's first page before its scripts, and each page after", async () => {
    framePhone();
    await load(FRAMED);
    expect(patchedAs(view)?.agent).toBe("iphone-safari");
    expect("ontouchstart" in view).toBe(true);
    pick(pixel);
    await Bun.sleep(5);
    expect(reloads).toBe(1);
    await load(FRAMED);
    expect(patchedAs(view)?.agent).toBe("android-chrome");
    view.navigate(PAGE);
    await load(PAGE);
    expect(patchedAs(view)?.agent).toBe("android-chrome");
    await Bun.sleep(5);
    expect(reloads).toBe(1);
  });

  test("reloads the frame once the knobs settle, once, and not for a zoom", async () => {
    framePhone();
    await load(FRAMED);
    pick(pixel);
    sync(merge(pixel, { dpr: 2 }));
    await Bun.sleep(5);
    expect(reloads).toBe(1);
    await load(FRAMED);
    sync(merge(pixel, { dpr: 2, zoom: 0.5, orientation: "landscape" }));
    await Bun.sleep(5);
    expect(reloads).toBe(1);
  });

  test("leaves a frame on its first load to finish", async () => {
    framePhone();
    sync(merge(phone, { device: "pixel-9" }));
    await Bun.sleep(5);
    expect(reloads).toBe(0);
  });

  for (const navigation of [true, false]) {
    test(`lets a slow page the frame set off for come in, patched as the knobs are now${navigation ? "" : ", without the navigation api"}`, async () => {
      framePhone();
      attach(navigation);
      await load(FRAMED);
      view.navigate(PAGE);
      pick(pixel);
      await Bun.sleep(5);
      expect(reloads).toBe(0);
      await load(PAGE);
      expect(patchedAs(view)?.agent).toBe("android-chrome");
      await Bun.sleep(5);
      expect(reloads).toBe(0);
    });
  }

  test("reloads for the knobs once the page stays after all", async () => {
    framePhone();
    await load(FRAMED);
    view.navigate(PAGE);
    pick(pixel);
    await Bun.sleep(5);
    expect(reloads).toBe(0);
    view.navigation?.dispatchEvent(new Event("navigateerror"));
    await Bun.sleep(5);
    expect(reloads).toBe(1);
  });

  test("reloads for the knobs while the page only moves in its own document", async () => {
    framePhone();
    await load(FRAMED);
    view.navigate(PAGE, true);
    pick(pixel);
    await Bun.sleep(5);
    expect(reloads).toBe(1);
  });

  test("reloads a page that came in from another origin unpatched, once", async () => {
    framePhone();
    await load(FRAMED);
    await load("http://127.0.0.1:3000/redirect", "other");
    await load(PAGE);
    expect(patchedAs(view)).toBeUndefined();
    await Bun.sleep(5);
    expect(reloads).toBe(1);
    await load(PAGE);
    expect(patchedAs(view)?.agent).toBe("iphone-safari");
    await Bun.sleep(5);
    expect(reloads).toBe(1);
  });

  test("leaves a page unpatched after its reload as it is", async () => {
    framePhone();
    await load(FRAMED);
    await load("http://127.0.0.1:3000/redirect", "other");
    await load(PAGE);
    await Bun.sleep(5);
    expect(reloads).toBe(1);
    await load("http://127.0.0.1:3000/redirect", "other");
    await load(PAGE);
    await Bun.sleep(5);
    expect(reloads).toBe(1);
  });
});

describe("the drawn browser's reload button", () => {
  /** The frames asked for, by id, which `frames` runs. */
  let queued: Map<number, () => void>;
  let ids: number;

  beforeEach(() => {
    queued = new Map();
    ids = 0;
    define("Element", FakeElement);
    define("getComputedStyle", () => ({ backgroundColor: "", colorScheme: "", transform: "none" }));
    Object.assign(window, {
      // Reduced motion, so the bars draw with no animation the fakes cannot run.
      matchMedia: (query: string) => ({ matches: query.includes("reduce"), media: query }),
      requestAnimationFrame: (callback: () => void) => {
        queued.set(++ids, callback);
        return ids;
      },
      cancelAnimationFrame: (id: number) => queued.delete(id),
    });
  });

  /** Run `count` frames, each with what was asked for before it. */
  function frames(count: number): void {
    for (let i = 0; i < count; i++) {
      const due = [...queued.values()];
      queued.clear();
      for (const callback of due) callback();
    }
  }

  /** The page in the frame has loaded all of itself. */
  function complete(): void {
    Reflect.set(view.document, "readyState", "complete");
  }

  function blank(): FakeElement {
    const found = everything().find((element) => Reflect.get(element, "className") === "screenblank");
    if (!found) throw new Error("no blank screen");
    return found;
  }

  /**
   * The one glyph that does anything on a fresh page: reload, or stop while it
   * loads. The fakes have no `isConnected`, so the bars' layer is in twice.
   */
  function reloadGlyph(): FakeElement {
    const pressable = new Set(everything().filter((element) => element.classList.contains("press")));
    const [glyph, ...rest] = pressable;
    if (!glyph || rest.length > 0) throw new Error("no reload glyph");
    return glyph;
  }

  async function framePhone(): Promise<void> {
    apply(merge(DEFAULT_STATE, { device: "iphone-16-pro", dpr: "system" }));
    await load(FRAMED);
    complete();
    frames(2);
    expect(Reflect.get(blank(), "hidden")).toBe(true);
  }

  test("keeps the screen blank until the reloaded page takes the old one's place", async () => {
    await framePhone();
    reloadGlyph().dispatchEvent(new Event("click"));
    expect(reloads).toBe(1);
    expect(Reflect.get(blank(), "hidden")).toBe(false);
    // The old page is still there, loaded, while the new one is on its way.
    frames(3);
    expect(Reflect.get(blank(), "hidden")).toBe(false);
    view.commit(FRAMED);
    complete();
    frames(1);
    expect(Reflect.get(blank(), "hidden")).toBe(true);
  });

  test("is Safari's stop while the page loads, which shows the page as far as it got", async () => {
    await framePhone();
    const glyph = reloadGlyph();
    const drawn = glyph.children.length;
    glyph.dispatchEvent(new Event("click"));
    expect(glyph.children.length).not.toBe(drawn);
    glyph.dispatchEvent(new Event("click"));
    expect(reloads).toBe(1);
    expect(stops).toBe(1);
    expect(Reflect.get(blank(), "hidden")).toBe(true);
    expect(glyph.children.length).toBe(drawn);
    glyph.dispatchEvent(new Event("click"));
    expect(reloads).toBe(2);
  });
});

describe("the panel's width", () => {
  /** How the frame's screen is drawn, as the letterbox scaled it. */
  function drawnScale(): string {
    const screen = everything().find((element) => Reflect.get(element, "className") === "screen");
    return String(Reflect.get(screen?.style ?? {}, "transform"));
  }

  test("is what an open panel covers, and the frame is fitted beside it again as it changes", () => {
    const box = { width: 1600, height: 800 + STRIP };
    const create = document.createElement;
    const find = document.querySelector;
    // The host, which is as wide as the panel and its handle.
    const host = { offsetWidth: PANEL };
    Reflect.set(document, "createElement", (tag: string) => {
      const element = new FakeElement(tag.toUpperCase());
      Object.assign(element, { clientWidth: box.width, clientHeight: box.height });
      return element;
    });
    Reflect.set(document, "querySelector", (selector: string) =>
      selector === '[data-devknobs="panel"]' ? host : null,
    );
    const knobs = { ...KNOBS, width: 1500, panel: { open: true, side: "right", docked: false } } as const;
    const beside = (aside: number) => {
      const scale = fit(knobs, box, { aside }).transform;
      return scale === 1 ? "" : `scale(${scale})`;
    };
    try {
      apply(knobs);
      expect(drawnScale()).toBe(beside(PANEL));
      // A view came in: the host is 100 wider at once, and the frame hears of it.
      host.offsetWidth = PANEL + 100;
      expect(drawnScale()).toBe(beside(PANEL));
      panelSized(true);
      expect(drawnScale()).toBe(beside(PANEL + 100));
      expect(beside(PANEL + 100)).not.toBe(beside(PANEL));
      // A closed panel covers nothing, whatever its width.
      apply({ ...knobs, panel: { open: false, side: "right", docked: false } });
      expect(drawnScale()).toBe(beside(0));
      apply(knobs);
      expect(drawnScale()).toBe(beside(PANEL + 100));
      // Under the strip it follows with no glide.
      host.offsetWidth = PANEL + 40;
      panelSized(false);
      expect(drawnScale()).toBe(beside(PANEL + 40));
    } finally {
      Reflect.set(document, "createElement", create);
      Reflect.set(document, "querySelector", find);
    }
  });
});

describe("a panel pinned to its side", () => {
  /** The window, which the letterbox is as big as, and every other box in it for these fakes. */
  let view: { width: number; height: number };
  /** What the frame listens for on the window. */
  let heard: Map<string, Set<(event?: object) => void>>;
  /** The waits the frame set and has not dropped, by the time they take. */
  let waits: { run: () => void; ms: number; id: number }[];
  let nextWait = 1;
  const realClearTimeout = globalThis.clearTimeout;
  /** The animation frames asked for and not dropped. */
  let asked: Map<number, (time: number) => void>;
  let nextFrame = 1;
  /** When the last animation frame came, in ms. */
  let clock = 0;
  /** The panel's column as it shows, which the frame reads as it follows it, and how often it did. */
  let column: ColumnEdge | null;
  let reads = 0;
  let stopColumn = () => {};

  const PINNED = { open: true, side: "right", docked: true } as const;
  const PLAIN = { ...KNOBS, panel: PINNED } as const;
  const named = (name: string): FakeElement => {
    const found = everything().find((element) => Reflect.get(element, "className") === name);
    if (!found) throw new Error(`no ${name}`);
    return found;
  };
  const styleOf = (element: FakeElement, name: string) => Reflect.get(element.style, name);
  /** The px the stage keeps clear of each side of the window. */
  const room = () => [
    styleOf(named("viewport"), "paddingLeft"),
    styleOf(named("viewport"), "paddingRight"),
  ];
  const frameWidth = () => styleOf(frameElement(), "width");
  const fire = (type: string) => {
    for (const listener of [...(heard.get(type) ?? [])]) listener();
  };
  /** The page in the frame, or another window, says its devknobs is mounted. */
  const ready = (from: unknown = Reflect.get(frameElement(), "contentWindow")) => {
    const event = { source: from, origin: location.origin, data: { source: "devknobs", type: "ready" } };
    for (const listener of [...(heard.get("message") ?? [])]) listener(event);
  };
  /** The window takes a new width, and says so. */
  const resizeTo = (width: number) => {
    view.width = width;
    for (const element of everything()) element.clientWidth = width;
    fire("resize");
  };
  /** The next animation frame comes, `gap` ms after the last. */
  const paint = (gap = 16) => {
    clock += gap;
    const due = [...asked.values()];
    asked.clear();
    for (const run of due) run(clock);
  };
  /** The frames something else in the frame keeps asking for, as it waits for its page. */
  let idle = 0;
  /** The first frame of a frame that came up passes, and what waits from here is its own. */
  const rest = () => {
    paint();
    idle = asked.size;
  };
  /** The frames asked for since, which are the column's. */
  const waiting = () => asked.size - idle;
  /** The column covers `cover` px of its side by the next frame, on its way still or at rest. */
  const slide = (cover: number, moving = true, gap = 16) => {
    column = { cover, moving };
    paint(gap);
  };
  /** The panel is `px` wide, and a frame has passed. */
  const widen = (px: number) => {
    setDockWidth(px);
    paint();
  };
  /** How often the frame was given a new width. */
  const countWidths = () => {
    const style = frameElement().style;
    let width: unknown = Reflect.get(style, "width");
    let count = 0;
    Object.defineProperty(style, "width", {
      configurable: true,
      get: () => width,
      set: (next: unknown) => {
        if (next !== width) count++;
        width = next;
      },
    });
    return () => count;
  };
  /** Let the frame animate, so nothing in it is instant. */
  const letMove = () => {
    define("Element", FakeElement);
    Reflect.set(window, "matchMedia", (query: string) => ({ matches: false, media: query }));
  };

  beforeEach(() => {
    // The column these cases measure against, a panel at the least it is.
    setDockWidth(240);
    view = { width: 1600, height: 900 };
    heard = new Map();
    waits = [];
    asked = new Map();
    column = null;
    reads = 0;
    stopColumn = watchColumn(() => {
      reads++;
      return column;
    });
    Reflect.set(document, "createElement", (tag: string) => {
      const element = new FakeElement(tag.toUpperCase());
      Object.assign(element, { clientWidth: view.width, clientHeight: view.height });
      return element;
    });
    Reflect.set(window, "requestAnimationFrame", (run: (time: number) => void) => {
      asked.set(nextFrame, run);
      return nextFrame++;
    });
    Reflect.set(window, "cancelAnimationFrame", (id: number) => {
      asked.delete(id);
    });
    const find = document.querySelector;
    Reflect.set(document, "querySelector", (selector: string) =>
      selector === '[data-devknobs="panel"]' ? { offsetWidth: PANEL } : find(selector),
    );
    Reflect.set(window, "addEventListener", (type: string, listener: (event?: object) => void) => {
      const set = heard.get(type) ?? new Set();
      set.add(listener);
      heard.set(type, set);
    });
    Reflect.set(window, "removeEventListener", (type: string, listener: (event?: object) => void) => {
      heard.get(type)?.delete(listener);
    });
    Reflect.set(window, "setTimeout", (run: () => void, ms: number) => {
      const wait = { run, ms, id: nextWait++ };
      waits.push(wait);
      return wait.id;
    });
    define("clearTimeout", (id: number) => {
      waits = waits.filter((wait) => wait.id !== id);
    });
  });

  afterEach(() => {
    setDockWidth(DOCK_WIDTH);
    stopColumn();
    define("clearTimeout", realClearTimeout);
  });

  describe("with no device and no width", () => {
    test("frames the page in the window less the panel's column, edge to edge", () => {
      apply(PLAIN);
      expect(frameElement().hasAttribute("sandbox")).toBe(false);
      expect(Reflect.get(frameElement(), "src")).toBe(PAGE);
      expect(room()).toEqual(["", "240px"]);
      expect(frameWidth()).toBe("1360px");
      expect(styleOf(frameElement(), "height")).toBe("900px");
    });

    test("keeps clear of a panel on the left on that side", () => {
      apply({ ...PLAIN, panel: { ...PINNED, side: "left" } });
      expect(room()).toEqual(["240px", ""]);
      expect(frameWidth()).toBe("1360px");
    });

    test("draws no readout, no body, no bars, no scale and no zoom around it", () => {
      apply(PLAIN);
      expect(Reflect.get(named("size"), "hidden")).toBe(true);
      expect(Reflect.get(named("glass"), "className")).toBe("glass");
      expect(Reflect.get(named("page"), "className")).toBe("page");
      expect(styleOf(named("screen"), "transform")).toBe("");
      expect(styleOf(named("screen"), "left")).toBe("0px");
      expect(styleOf(named("screen"), "top")).toBe("0px");
      expect(styleOf(frameElement(), "zoom")).toBe("");
      expect(styleOf(named("drawing"), "width")).toBe("1360px");
      expect(styleOf(named("drawing"), "height")).toBe("900px");
      expect(everything().some((element) => element.tagName === "svg" && element.parent === named("screen"))).toBe(false);
    });

    test("is never zoomed: a stored zoom waits for a knob's frame, and the keys zoom the browser", () => {
      const zooms: ZoomValue[] = [];
      onZoom((zoom) => zooms.push(zoom));
      apply({ ...PLAIN, zoom: 0.5 });
      expect(frameWidth()).toBe("1360px");
      expect(styleOf(named("screen"), "transform")).toBe("");
      expect(Reflect.get(named("size"), "hidden")).toBe(true);
      expect(zoomKey("zoom-in")).toBe(false);
      expect(zoomKey("zoom-fit")).toBe(false);
      expect(zooms).toEqual([]);
      // A width brings the knob's frame, zoom and all.
      apply({ ...PLAIN, width: 390, zoom: 0.5 });
      expect(styleOf(named("screen"), "transform")).toBe("scale(0.5)");
      expect(zoomKey("zoom-in")).toBe(true);
    });

    test("lets the window go where the frame's page leaves for, past the guard", () => {
      const navigation = new EventTarget();
      Reflect.set(window, "navigation", navigation);
      apply(PLAIN);
      // After the guard's own, so it hears what the guard made of each move.
      const moves: boolean[] = [];
      navigation.addEventListener("navigate", (event) => moves.push(event.defaultPrevented));
      const frameView = attach();
      Reflect.set(location, "assign", (url: string) => {
        const event = Object.assign(new Event("navigate", { cancelable: true }), {
          navigationType: "push",
          userInitiated: false,
          destination: { url, sameDocument: false },
          downloadRequest: null,
        });
        navigation.dispatchEvent(event);
        assigned.push(url);
      });
      const url = "https://accounts.example.com/signin";
      const event = { source: frameView, origin: location.origin, data: { source: "devknobs", type: "leave", url } };
      for (const listener of [...(heard.get("message") ?? [])]) listener(event);
      expect(assigned).toEqual([url]);
      expect(moves).toEqual([false]);
    });

    test("hides the window's own page under it, as any frame does", () => {
      const own = new FakeElement();
      body.append(own);
      apply(PLAIN);
      expect(own.hasAttribute("inert")).toBe(false);
      expect(own.style.getPropertyValue("content-visibility")).toBe("");
      expect(widthStyle()?.textContent).toContain("html{overflow:hidden!important}");
      expect(widthStyle()?.textContent).toContain("content-visibility:hidden!important");
    });

    test("follows the window's size with the same frame, and never loads it again", async () => {
      apply(PLAIN);
      const frame = frameElement();
      await load(FRAMED);
      resizeTo(1200);
      expect(frameWidth()).toBe("960px");
      expect(room()).toEqual(["", "240px"]);
      resizeTo(1900);
      expect(frameWidth()).toBe("1660px");
      expect(frameElement()).toBe(frame);
      expect(Reflect.get(frame, "src")).toBe(PAGE);
      expect(reloads).toBe(0);
      expect(assigned).toEqual([]);
    });

    test("mirrors the frame's address in the window's, as a width's frame does", async () => {
      apply(PLAIN);
      await load(FRAMED);
      expect(location.href).toBe(FRAMED);
    });

    test("follows the panel's width, wider and narrower, with the same frame and no load", async () => {
      apply(PLAIN);
      const frame = frameElement();
      await load(FRAMED);
      widen(340);
      expect(room()).toEqual(["", "340px"]);
      expect(frameWidth()).toBe("1260px");
      widen(412.5);
      expect(room()).toEqual(["", "412.5px"]);
      expect(frameWidth()).toBe("1187.5px");
      widen(240);
      expect(room()).toEqual(["", "240px"]);
      expect(frameWidth()).toBe("1360px");
      expect(frameElement()).toBe(frame);
      expect(Reflect.get(frame, "src")).toBe(PAGE);
      expect(reloads).toBe(0);
      expect(assigned).toEqual([]);
    });

    test("is resized once a frame, however often the panel's width changes in it", () => {
      apply(PLAIN);
      paint();
      const widths = countWidths();
      // A drag of the panel's edge sends more moves than the window paints.
      for (const px of [250, 268, 291, 300]) setDockWidth(px);
      expect(widths()).toBe(0);
      expect(frameWidth()).toBe("1360px");
      paint();
      expect(widths()).toBe(1);
      expect(room()).toEqual(["", "300px"]);
      expect(frameWidth()).toBe("1300px");
      // Nothing waits once it is drawn.
      paint();
      expect(widths()).toBe(1);
    });

    test("comes up beside a panel that is wider already", () => {
      setDockWidth(340);
      apply({ ...PLAIN, panel: { ...PINNED, side: "left" } });
      expect(room()).toEqual(["340px", ""]);
      expect(frameWidth()).toBe("1260px");
    });

    test("is one column, as wide as the panel says: the panel's host, handle and all, takes no room", () => {
      apply(PLAIN);
      paint();
      const widths = countWidths();
      // The host is wider than the panel. Under the strip the stage waits for the panel's own width.
      panelSized(false);
      expect(widths()).toBe(0);
      expect(room()).toEqual(["", "240px"]);
      expect(frameWidth()).toBe("1360px");
    });

    test("hears nothing of the panel's width while it floats, or once the frame is gone", () => {
      apply({ ...KNOBS, width: 390, panel: { open: true, side: "right", docked: false } });
      paint();
      const waiting = asked.size;
      setDockWidth(340);
      expect(asked.size).toBe(waiting);
      paint();
      expect(room()).toEqual(["", ""]);
      reset();
      expect(() => setDockWidth(300)).not.toThrow();
    });

    test("drops the frame it waits for when the frame goes", () => {
      apply(PLAIN);
      paint();
      // The frame it asks for next is its own.
      const own = nextFrame;
      setDockWidth(340);
      expect(asked.has(own)).toBe(true);
      reset();
      expect(asked.has(own)).toBe(false);
    });

    test("gives the page the whole window back while the panel is closed, with no reload", async () => {
      apply(PLAIN);
      const frame = frameElement();
      await load(FRAMED);
      apply({ ...PLAIN, panel: { ...PINNED, open: false } });
      expect(room()).toEqual(["", ""]);
      expect(frameWidth()).toBe("1600px");
      // Closed, a new width of the panel still takes nothing.
      widen(340);
      expect(room()).toEqual(["", ""]);
      apply(PLAIN);
      expect(room()).toEqual(["", "340px"]);
      expect(frameWidth()).toBe("1260px");
      expect(frameElement()).toBe(frame);
      expect(Reflect.get(frame, "src")).toBe(PAGE);
      expect(reloads).toBe(0);
      expect(assigned).toEqual([]);
      expect(scrolls).toEqual([]);
    });

    test("moves to the other side with the column, the same frame", () => {
      apply(PLAIN);
      const frame = frameElement();
      apply({ ...PLAIN, panel: { ...PINNED, side: "left" } });
      expect(room()).toEqual(["240px", ""]);
      expect(frameWidth()).toBe("1360px");
      expect(frameElement()).toBe(frame);
    });

    test("leaves the panel over the page in a window too narrow to squeeze it further", () => {
      apply(PLAIN);
      // 560 leaves the page its least, 320, beside the panel.
      resizeTo(560);
      expect(room()).toEqual(["", "240px"]);
      expect(frameWidth()).toBe("320px");
      resizeTo(559);
      expect(room()).toEqual(["", ""]);
      expect(frameWidth()).toBe("559px");
      // A wider panel goes over the page sooner, and back beside it once it is narrower.
      resizeTo(640);
      expect(frameWidth()).toBe("400px");
      widen(340);
      expect(room()).toEqual(["", ""]);
      expect(frameWidth()).toBe("640px");
      widen(300);
      expect(room()).toEqual(["", "300px"]);
      expect(frameWidth()).toBe("340px");
    });

    test("lets go of the frame when the panel is let go, as the width knob back at full does", async () => {
      apply(PLAIN);
      await load(PAGE);
      apply(KNOBS);
      expect(everything().some((element) => element.tagName === "IFRAME")).toBe(false);
      expect(assigned).toEqual([]);
      expect(scrolls).toEqual([{ left: 0, top: SCROLL_Y, behavior: "instant" }]);
      expect(widthStyle()).toBeUndefined();
    });

    test("sends the window after the frame when it was let go on another page", async () => {
      apply(PLAIN);
      await load(FRAMED);
      expect(location.href).toBe(FRAMED);
      apply(KNOBS);
      expect(everything().some((element) => element.tagName === "IFRAME")).toBe(false);
      expect(assigned).toEqual([FRAMED]);
      expect(scrolls).toEqual([]);
    });

    test("stays on the entry the window went back to, when it is let go", async () => {
      apply(PLAIN);
      await load(FRAMED);
      location.href = EARLIER;
      apply(KNOBS);
      expect(assigned).toEqual([]);
      expect(location.href).toBe(EARLIER);
    });

    test("comes up at once on a reload, in its room, the page under it hidden", () => {
      const own = new FakeElement();
      body.append(own);
      // The first knobs applied are a reload's.
      apply({ ...PLAIN, panel: { ...PINNED, side: "left" } });
      expect(room()).toEqual(["240px", ""]);
      expect(frameWidth()).toBe("1360px");
      expect(widthStyle()?.textContent).toContain("content-visibility:hidden!important");
      // No column is followed: the frame is up at its size.
      paint();
      expect(reads).toBe(0);
      expect(frameWidth()).toBe("1360px");
    });

    test("keeps no drawing for the next page: it has none but the page", () => {
      const kept = new Map<string, string>([[SNAPSHOT_KEY, "old"]]);
      Reflect.set(window, "sessionStorage", {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => kept.set(key, value),
        removeItem: (key: string) => kept.delete(key),
      });
      apply(PLAIN);
      fire("pagehide");
      expect(kept.has(oldKey(SNAPSHOT_KEY))).toBe(false);
    });

    describe("where things move", () => {
      const CLOSED = { ...PLAIN, panel: { ...PINNED, open: false } } as const;
      const LEFT = { ...PLAIN, panel: { ...PINNED, side: "left" } } as const;
      /** A closed panel's frame, its first frame past, and how often its page is resized from here. */
      const closed = () => {
        letMove();
        apply(CLOSED);
        rest();
        return countWidths();
      };
      /** An open panel's frame, come up with no motion, as on a reload. */
      const opened = (knobs: typeof PLAIN | typeof LEFT = PLAIN) => {
        letMove();
        apply(knobs);
        rest();
        return countWidths();
      };

      test("shrinks the page with the column as it slides in, frame by frame, and lands on its width", () => {
        const widths = closed();
        apply(PLAIN);
        // The column has not moved yet: the page is as wide as it was, and one frame is asked for.
        expect(widths()).toBe(0);
        expect(room()).toEqual(["", ""]);
        expect(frameWidth()).toBe("1600px");
        expect(waiting()).toBe(1);
        // A closed column leaves its last px on the edge, which is where it sets off from.
        slide(1);
        expect(room()).toEqual(["", "1px"]);
        slide(96.4);
        expect(room()).toEqual(["", "96px"]);
        expect(frameWidth()).toBe("1504px");
        slide(201.7);
        expect(room()).toEqual(["", "202px"]);
        expect(frameWidth()).toBe("1398px");
        expect(widths()).toBe(3);
        expect(waiting()).toBe(1);
        // At rest: the page lands on the column's width, and the loop is over.
        slide(240, false);
        expect(room()).toEqual(["", "240px"]);
        expect(frameWidth()).toBe("1360px");
        expect(widths()).toBe(4);
        expect(waiting()).toBe(0);
        paint();
        expect(widths()).toBe(4);
        expect(reloads).toBe(0);
      });

      test("grows the page with the column as it slides away, and gives it the whole window", () => {
        const widths = opened();
        apply(CLOSED);
        expect(widths()).toBe(0);
        expect(room()).toEqual(["", "240px"]);
        slide(240);
        expect(widths()).toBe(0);
        slide(150);
        expect(room()).toEqual(["", "150px"]);
        expect(frameWidth()).toBe("1450px");
        slide(20);
        expect(frameWidth()).toBe("1580px");
        // The handle's px is not the page's: at rest the page has the window.
        slide(1, false);
        expect(room()).toEqual(["", ""]);
        expect(frameWidth()).toBe("1600px");
        expect(widths()).toBe(3);
        expect(waiting()).toBe(0);
      });

      test("is not idle until the column comes to rest", async () => {
        opened();
        await load(FRAMED);
        Reflect.set(Reflect.get(frameElement(), "contentDocument"), "readyState", "complete");
        ready();
        expect(caughtUp()).toBe(true);
        apply(CLOSED);
        expect(caughtUp()).toBe(false);
        slide(150);
        expect(caughtUp()).toBe(false);
        slide(1, false);
        expect(caughtUp()).toBe(true);
      });

      test("keeps the page's edge to a column on the left, which the page starts after", () => {
        letMove();
        apply({ ...CLOSED, panel: { ...CLOSED.panel, side: "left" } });
        rest();
        apply(LEFT);
        slide(130);
        expect(room()).toEqual(["130px", ""]);
        expect(frameWidth()).toBe("1470px");
        slide(240, false);
        expect(room()).toEqual(["240px", ""]);
        expect(frameWidth()).toBe("1360px");
      });

      test("never takes the page past the column's width, whatever the column is read at", () => {
        closed();
        apply(PLAIN);
        slide(-21);
        expect(room()).toEqual(["", ""]);
        slide(260);
        expect(room()).toEqual(["", "240px"]);
        expect(frameWidth()).toBe("1360px");
      });

      test("follows a column that glides wider, as a view opens, with no wait", () => {
        const widths = opened();
        // The panel says the width it glides to, and that it glides.
        setDockWidth(340);
        panelSized(true);
        expect(widths()).toBe(0);
        expect(waiting()).toBe(1);
        slide(262.4);
        expect(room()).toEqual(["", "262px"]);
        expect(frameWidth()).toBe("1338px");
        slide(318);
        expect(frameWidth()).toBe("1282px");
        slide(340, false);
        expect(room()).toEqual(["", "340px"]);
        expect(frameWidth()).toBe("1260px");
        expect(widths()).toBe(3);
        expect(waiting()).toBe(0);
        expect(reloads).toBe(0);
      });

      test("follows a column that glides narrower, as the view closes", () => {
        letMove();
        setDockWidth(340);
        apply(PLAIN);
        rest();
        const widths = countWidths();
        setDockWidth(240);
        panelSized(true);
        // Not at once: the column is as wide as it was.
        expect(widths()).toBe(0);
        expect(frameWidth()).toBe("1260px");
        slide(300);
        expect(frameWidth()).toBe("1300px");
        slide(240, false);
        expect(room()).toEqual(["", "240px"]);
        expect(frameWidth()).toBe("1360px");
        expect(waiting()).toBe(0);
      });

      test("slides the page across as the column crosses over it, as wide as it was", () => {
        const widths = opened();
        const frame = frameElement();
        apply(LEFT);
        expect(room()).toEqual(["", "240px"]);
        // On the left the column covers the window as far as its right edge: all of it as it sets off.
        slide(1600);
        expect(room()).toEqual(["", "240px"]);
        // Halfway there the page is halfway across.
        slide(920);
        expect(room()).toEqual(["120px", "120px"]);
        slide(580);
        expect(room()).toEqual(["180px", "60px"]);
        slide(240, false);
        expect(room()).toEqual(["240px", ""]);
        // The page was never laid out at another width.
        expect(widths()).toBe(0);
        expect(frameWidth()).toBe("1360px");
        expect(frameElement()).toBe(frame);
        expect(waiting()).toBe(0);
      });

      test("turns back with a column that is closed again before it was out", () => {
        closed();
        apply(PLAIN);
        slide(1);
        slide(140);
        expect(frameWidth()).toBe("1460px");
        apply(CLOSED);
        // One loop still, from where the page is.
        expect(waiting()).toBe(1);
        expect(frameWidth()).toBe("1460px");
        slide(150);
        expect(frameWidth()).toBe("1460px");
        slide(60);
        expect(frameWidth()).toBe("1540px");
        slide(1, false);
        expect(frameWidth()).toBe("1600px");
        expect(waiting()).toBe(0);
      });

      test("resizes the page no more than once a frame, whatever comes between two", () => {
        const widths = closed();
        apply(PLAIN);
        slide(1);
        const before = widths();
        column = { cover: 80, moving: true };
        // A view opens as the panel does, and the knobs are applied again.
        setDockWidth(340);
        panelSized(true);
        apply(PLAIN);
        expect(widths()).toBe(before);
        expect(waiting()).toBe(1);
        paint();
        expect(widths()).toBe(before + 1);
        expect(frameWidth()).toBe("1520px");
        slide(340, false);
        expect(frameWidth()).toBe("1260px");
        expect(widths()).toBe(before + 2);
      });

      test("asks for no frame where the column takes no room, closed or over the page", () => {
        closed();
        // A closed column's handle goes to the other side.
        apply({ ...CLOSED, panel: { ...CLOSED.panel, side: "left" } });
        expect(waiting()).toBe(0);
        // In a window too narrow, the panel opens over the page.
        resizeTo(500);
        apply({ ...PLAIN, panel: { ...PINNED, side: "left" } });
        expect(waiting()).toBe(0);
        expect(room()).toEqual(["", ""]);
        expect(reads).toBe(0);
      });

      test("lands on the column's width at once when it is found at rest, or there is no panel to read", () => {
        const widths = closed();
        apply(PLAIN);
        slide(240, false);
        expect(frameWidth()).toBe("1360px");
        expect(widths()).toBe(1);
        expect(waiting()).toBe(0);
        apply(CLOSED);
        column = null;
        paint();
        expect(frameWidth()).toBe("1600px");
        expect(widths()).toBe(2);
        expect(waiting()).toBe(0);
      });

      test("gives a page too slow to keep up its final width at once", () => {
        const widths = closed();
        apply(PLAIN);
        slide(1);
        // Two frames in a row come late: the page is not laid out a third time on the way.
        slide(60, true, RIDE_SLOW + 10);
        expect(frameWidth()).toBe("1540px");
        slide(120, true, RIDE_SLOW + 10);
        expect(room()).toEqual(["", "240px"]);
        expect(frameWidth()).toBe("1360px");
        expect(waiting()).toBe(0);
        expect(widths()).toBe(3);
      });

      test("follows on past one late frame, and a frame as long as the limit", () => {
        closed();
        apply(PLAIN);
        slide(1);
        slide(60, true, RIDE_SLOW + 10);
        slide(100, true, RIDE_SLOW);
        slide(140, true, RIDE_SLOW + 10);
        expect(frameWidth()).toBe("1460px");
        expect(waiting()).toBe(1);
      });

      test("resizes the page once, at once, where less motion is asked for", () => {
        const widths = closed();
        Reflect.set(window, "matchMedia", (query: string) => ({ matches: true, media: query }));
        apply(PLAIN);
        expect(room()).toEqual(["", "240px"]);
        expect(frameWidth()).toBe("1360px");
        expect(widths()).toBe(1);
        setDockWidth(340);
        panelSized(true);
        expect(frameWidth()).toBe("1260px");
        apply(LEFT);
        expect(room()).toEqual(["340px", ""]);
        apply(CLOSED);
        expect(frameWidth()).toBe("1600px");
        expect(widths()).toBe(3);
        expect(waiting()).toBe(0);
        expect(reads).toBe(0);
      });

      test("drops the frame it follows in when the frame goes", () => {
        closed();
        const own = nextFrame;
        apply(PLAIN);
        expect(asked.has(own)).toBe(true);
        reset();
        expect(asked.has(own)).toBe(false);
        // A frame that was let through finds nothing to follow.
        column = { cover: 120, moving: true };
        paint();
        expect(reads).toBe(0);
      });

      test("follows the panel's edge frame by frame as it is dragged wider, as ever", () => {
        letMove();
        apply(PLAIN);
        rest();
        for (const px of [260, 300, 340]) {
          // The strip says so with each move, which is no glide.
          setDockWidth(px);
          panelSized(false);
          expect(room()).not.toEqual(["", `${px}px`]);
          paint();
          expect(room()).toEqual(["", `${px}px`]);
          expect(frameWidth()).toBe(`${1600 - px}px`);
        }
        // The strip's width is the panel's own, not one read off the column.
        expect(reads).toBe(0);
        expect(waiting()).toBe(0);
      });

      test("lets a drag take over a glide on its way", () => {
        opened();
        setDockWidth(340);
        panelSized(true);
        slide(280);
        expect(frameWidth()).toBe("1320px");
        setDockWidth(360);
        panelSized(false);
        // One frame is asked for, the strip's, and it takes the panel's width as it is.
        expect(waiting()).toBe(1);
        column = { cover: 290, moving: true };
        paint();
        expect(frameWidth()).toBe("1240px");
        expect(waiting()).toBe(0);
      });

      test("never glides the page's box: the column's edge is all that moves it", () => {
        const glided: unknown[] = [];
        closed();
        const screen = named("screen");
        let at = 0;
        // The screen is somewhere else each time it is measured, so a glide would have a way to go.
        Reflect.set(screen, "getBoundingClientRect", () => ({ left: at++, top: 0, width: 800, height: 600 }));
        Reflect.set(screen, "animate", (keyframes: unknown) => {
          glided.push(keyframes);
          return { finished: new Promise(() => {}), cancel: () => {} };
        });
        apply(PLAIN);
        slide(240, false);
        apply(LEFT);
        slide(240, false);
        setDockWidth(340);
        panelSized(true);
        slide(340, false);
        apply({ ...CLOSED, panel: { ...CLOSED.panel, side: "left" } });
        slide(0, false);
        expect(glided).toEqual([]);
      });
    });
  });

  describe("the frame's own devknobs", () => {
    /** The frame's page loads, and is done loading. */
    const loadPage = async (href = FRAMED, origin: "same" | "other" = "same") => {
      await load(href, origin);
      const page = Reflect.get(frameElement(), "contentDocument");
      if (page) Reflect.set(page, "readyState", "complete");
    };

    test("is not caught up until the page in the frame says its devknobs is mounted", async () => {
      apply(PLAIN);
      await loadPage();
      expect(caughtUp()).toBe(false);
      ready({});
      expect(caughtUp()).toBe(false);
      ready();
      expect(caughtUp()).toBe(true);
    });

    test("waits again for the next page the frame loads, whatever the last one said", async () => {
      apply(PLAIN);
      await loadPage();
      ready();
      expect(caughtUp()).toBe(true);
      await loadPage(PAGE);
      expect(caughtUp()).toBe(false);
      ready();
      expect(caughtUp()).toBe(true);
    });

    test("counts a page that never mounts it as caught up once it had its time", async () => {
      const now = spyOn(performance, "now").mockReturnValue(1000);
      try {
        apply(PLAIN);
        await loadPage();
        now.mockReturnValue(1000 + FRAME_API_WAIT - 1);
        expect(caughtUp()).toBe(false);
        now.mockReturnValue(1000 + FRAME_API_WAIT);
        expect(caughtUp()).toBe(true);
      } finally {
        now.mockRestore();
      }
    });

    test("does not wait on a page on another origin, whose devknobs cannot be reached", async () => {
      apply(PLAIN);
      await loadPage();
      await loadPage("https://example.com/", "other");
      expect(caughtUp()).toBe(true);
    });
  });

  describe("with a frame up already", () => {
    const WIDE = { ...KNOBS, width: 1500, panel: { open: true, side: "right", docked: false } } as const;
    const scaleOf = (size: { width: number; height: number }, aside: number) => {
      const scale = fit(WIDE, size, { aside }).transform;
      return scale === 1 ? "" : `scale(${scale})`;
    };
    const drawn = () => String(styleOf(named("screen"), "transform"));

    test("shrinks the stage to the window less the column, and fits the frame in it with no guess beside", () => {
      apply(WIDE);
      // Floating, the panel lies over the mat, and the frame is fitted beside it.
      expect(room()).toEqual(["", ""]);
      expect(drawn()).toBe(scaleOf(view, PANEL));
      apply({ ...WIDE, panel: PINNED });
      expect(room()).toEqual(["", "240px"]);
      expect(drawn()).toBe(scaleOf({ width: 1360, height: 900 }, 0));
      expect(drawn()).not.toBe(scaleOf(view, PANEL));
      expect(frameWidth()).toBe("1500px");
    });

    test("never loads the page again as the panel is pinned and let go", async () => {
      apply(WIDE);
      const frame = frameElement();
      await load(FRAMED);
      apply({ ...WIDE, panel: PINNED });
      apply(WIDE);
      apply({ ...WIDE, panel: { ...PINNED, side: "left" } });
      expect(room()).toEqual(["240px", ""]);
      apply(WIDE);
      expect(room()).toEqual(["", ""]);
      expect(drawn()).toBe(scaleOf(view, PANEL));
      expect(frameElement()).toBe(frame);
      expect(Reflect.get(frame, "src")).toBe(PAGE);
      expect(reloads).toBe(0);
      expect(assigned).toEqual([]);
      expect(scrolls).toEqual([]);
    });

    test("keeps the mat under the column, which only the stage gives way to", () => {
      apply({ ...WIDE, panel: PINNED });
      expect(named("viewport").getAttribute("data-mat")).toBe("blue");
      expect(Reflect.get(named("size"), "hidden")).toBe(false);
      // The host still covers the window: the room is the letterbox's padding.
      const host = body.children.find((child) => child.getAttribute("data-devknobs") === "viewport");
      expect(host?.getAttribute("data-knobs")).toBe("viewport");
      expect(Reflect.get(host?.style ?? {}, "cssText")).toContain("inset:0");
    });

    test("gives a wider panel's column its room with no load, and a closed panel's back", () => {
      apply({ ...WIDE, panel: PINNED });
      const frame = frameElement();
      widen(340);
      expect(room()).toEqual(["", "340px"]);
      expect(drawn()).toBe(scaleOf({ width: 1260, height: 900 }, 0));
      expect(frameElement()).toBe(frame);
      apply({ ...WIDE, panel: { ...PINNED, open: false } });
      expect(room()).toEqual(["", ""]);
      expect(drawn()).toBe(scaleOf(view, 0));
    });

    test("glides the frame to its place as the panel is pinned or let go, the room there at once", () => {
      letMove();
      apply(WIDE);
      rest();
      const glided: unknown[] = [];
      const screen = named("screen");
      let at = 0;
      // The screen is somewhere else each time it is measured, as a refit moves it.
      Reflect.set(screen, "getBoundingClientRect", () => ({ left: at++ * 50, top: 0, width: 800, height: 600 }));
      Reflect.set(screen, "animate", (keyframes: unknown) => {
        glided.push(keyframes);
        return { finished: new Promise(() => {}), cancel: () => {} };
      });
      // The column stands where the panel floated: there is no way of it to follow.
      apply({ ...WIDE, panel: PINNED });
      expect(room()).toEqual(["", "240px"]);
      expect(drawn()).toBe(scaleOf({ width: 1360, height: 900 }, 0));
      expect(glided).toHaveLength(1);
      expect(waiting()).toBe(0);
      apply(WIDE);
      expect(room()).toEqual(["", ""]);
      expect(drawn()).toBe(scaleOf(view, PANEL));
      expect(glided).toHaveLength(2);
      expect(waiting()).toBe(0);
      expect(reads).toBe(0);
    });

    test("lets go of a column it follows when the panel is let go on its way", () => {
      letMove();
      apply({ ...WIDE, panel: { ...PINNED, open: false } });
      rest();
      apply({ ...WIDE, panel: PINNED });
      slide(120);
      expect(room()).toEqual(["", "120px"]);
      apply(WIDE);
      expect(room()).toEqual(["", ""]);
      expect(waiting()).toBe(0);
    });

    test("fits the device in the room the column leaves each frame, with no glide of its own", () => {
      letMove();
      apply({ ...WIDE, panel: { ...PINNED, open: false } });
      rest();
      const glided: unknown[] = [];
      const screen = named("screen");
      let at = 0;
      Reflect.set(screen, "getBoundingClientRect", () => ({ left: at++ * 50, top: 0, width: 800, height: 600 }));
      Reflect.set(screen, "animate", (keyframes: unknown) => {
        glided.push(keyframes);
        return { finished: new Promise(() => {}), cancel: () => {} };
      });
      const frame = frameElement();
      // The column slides in: the device is fitted beside it where it shows.
      apply({ ...WIDE, panel: PINNED });
      expect(drawn()).toBe(scaleOf(view, 0));
      slide(100);
      expect(room()).toEqual(["", "100px"]);
      expect(drawn()).toBe(scaleOf({ width: 1500, height: 900 }, 0));
      slide(240, false);
      expect(drawn()).toBe(scaleOf({ width: 1360, height: 900 }, 0));
      // It glides to a view's width.
      setDockWidth(340);
      panelSized(true);
      expect(room()).toEqual(["", "240px"]);
      slide(300);
      expect(drawn()).toBe(scaleOf({ width: 1300, height: 900 }, 0));
      slide(340, false);
      expect(drawn()).toBe(scaleOf({ width: 1260, height: 900 }, 0));
      // It crosses to the other side, and the stage with it.
      apply({ ...WIDE, panel: { ...PINNED, side: "left" } });
      slide(1600);
      slide(1285);
      expect(room()).toEqual(["85px", "255px"]);
      expect(drawn()).toBe(scaleOf({ width: 1260, height: 900 }, 0));
      slide(340, false);
      expect(room()).toEqual(["340px", ""]);
      // And slides away.
      apply({ ...WIDE, panel: { ...PINNED, side: "left", open: false } });
      slide(170);
      expect(room()).toEqual(["170px", ""]);
      slide(1, false);
      expect(drawn()).toBe(scaleOf(view, 0));
      // The frame's own width is the knob's all along, and nothing but the column moved it.
      expect(frameWidth()).toBe("1500px");
      expect(frameElement()).toBe(frame);
      expect(glided).toEqual([]);
      expect(waiting()).toBe(0);
      expect(reloads).toBe(0);
      // Under the strip it follows the panel's width, a frame on, as ever.
      apply({ ...WIDE, panel: PINNED });
      slide(340, false);
      setDockWidth(300);
      panelSized(false);
      expect(room()).toEqual(["", "340px"]);
      paint();
      expect(room()).toEqual(["", "300px"]);
    });

    test("never follows a floating panel: its frame glides beside it, as ever", () => {
      letMove();
      apply({ ...WIDE, panel: { ...WIDE.panel, open: false } });
      rest();
      const glided: unknown[] = [];
      const screen = named("screen");
      let at = 0;
      Reflect.set(screen, "getBoundingClientRect", () => ({ left: at++ * 50, top: 0, width: 800, height: 600 }));
      Reflect.set(screen, "animate", (keyframes: unknown) => {
        glided.push(keyframes);
        return { finished: new Promise(() => {}), cancel: () => {} };
      });
      apply(WIDE);
      setDockWidth(340);
      panelSized(true);
      apply({ ...WIDE, panel: { ...WIDE.panel, side: "left" } });
      apply({ ...WIDE, panel: { ...WIDE.panel, open: false } });
      // Each is a glide of the frame's own: out, to the new width, across, and away.
      expect(glided).toHaveLength(4);
      expect(waiting()).toBe(0);
      column = { cover: 120, moving: true };
      paint();
      expect(reads).toBe(0);
      expect(room()).toEqual(["", ""]);
    });

    test("counts the mat's rulers from the stage's edge, its grid on under the column", () => {
      const sheet = () => {
        const found = everything().find((element) => element.tagName === "g");
        if (!found) throw new Error("no mat");
        return found;
      };
      const grid = () => sheet().children.find((child) => child.tagName === "rect");
      apply({ ...WIDE, panel: { ...PINNED, side: "left" } });
      // The column is on the left: zero is at its edge, 240 in.
      expect(sheet().getAttribute("transform")).toBe("translate(240 0)");
      expect(grid()?.getAttribute("x")).toBe("-240");
      expect(grid()?.getAttribute("width")).toBe("1600");
      // The top ruler is numbered as far as the stage goes, 1360.
      const numbered = () =>
        sheet()
          .children.filter((child) => child.tagName === "text" && !child.hasAttribute("transform"))
          .map((text) => text.textContent);
      expect(numbered()).toContain("1300");
      expect(numbered()).not.toContain("1400");
      // On the right the zero stays at the window's edge, and the grid runs on under the column.
      apply({ ...WIDE, panel: PINNED });
      expect(sheet().getAttribute("transform")).toBe("translate(0 0)");
      expect(grid()?.getAttribute("x")).toBe("0");
      expect(grid()?.getAttribute("width")).toBe("1600");
      // It is drawn again for a new width of the column.
      apply({ ...WIDE, panel: { ...PINNED, side: "left" } });
      widen(340);
      expect(sheet().getAttribute("transform")).toBe("translate(340 0)");
      // Floating, it is the whole letterbox's.
      apply(WIDE);
      expect(sheet().getAttribute("transform")).toBe("translate(0 0)");
      expect(numbered()).toContain("1500");
    });

    test("centres the notice of a page that will not load on the stage, its paint on under the column", () => {
      apply({ ...WIDE, panel: { ...PINNED, side: "left" } });
      const notice = named("blocked");
      expect([styleOf(notice, "paddingLeft"), styleOf(notice, "paddingRight")]).toEqual(["240px", ""]);
      widen(340);
      expect([styleOf(notice, "paddingLeft"), styleOf(notice, "paddingRight")]).toEqual(["340px", ""]);
      apply({ ...WIDE, panel: PINNED });
      expect([styleOf(notice, "paddingLeft"), styleOf(notice, "paddingRight")]).toEqual(["", "340px"]);
      apply(WIDE);
      expect([styleOf(notice, "paddingLeft"), styleOf(notice, "paddingRight")]).toEqual(["", ""]);
    });

    test("stays up at the knob's width when the panel is let go, and goes with the knob", async () => {
      apply({ ...WIDE, panel: PINNED });
      const frame = frameElement();
      await load(PAGE);
      apply(WIDE);
      expect(frameElement()).toBe(frame);
      apply({ ...KNOBS, panel: WIDE.panel });
      expect(everything().some((element) => element.tagName === "IFRAME")).toBe(false);
    });

    test("becomes the plain frame when the knob goes and the panel stays pinned, the same frame", async () => {
      apply({ ...WIDE, panel: PINNED });
      const frame = frameElement();
      await load(FRAMED);
      apply(PLAIN);
      expect(frameElement()).toBe(frame);
      expect(frameWidth()).toBe("1360px");
      expect(Reflect.get(named("size"), "hidden")).toBe(true);
      expect(drawn()).toBe("");
      expect(assigned).toEqual([]);
    });
  });
});
