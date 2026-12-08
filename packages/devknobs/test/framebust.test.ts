import { afterEach, describe, expect, test } from "bun:test";
import { busts, guard, unguard } from "../src/engine/framebust";

interface Move {
  navigationType?: string;
  userInitiated?: boolean;
  sameDocument?: boolean;
  cancelable?: boolean;
  downloadRequest?: string | null;
}

/** A Navigation API `navigate` event, a script's push to another document unless told otherwise. */
function navigate(move: Move = {}): Event {
  return Object.assign(new Event("navigate", { cancelable: move.cancelable ?? true }), {
    navigationType: move.navigationType ?? "push",
    userInitiated: move.userInitiated ?? false,
    destination: { url: "http://localhost:3000/", sameDocument: move.sameDocument ?? false },
    downloadRequest: move.downloadRequest ?? null,
  });
}

afterEach(() => {
  unguard();
});

describe("busts", () => {
  test("is a script's push or replace to another document", () => {
    expect(busts(navigate())).toBe(true);
    expect(busts(navigate({ navigationType: "replace" }))).toBe(true);
  });

  test("lets a click, a move in the document, a reload, a step back and a download through", () => {
    expect(busts(navigate({ userInitiated: true }))).toBe(false);
    expect(busts(navigate({ sameDocument: true }))).toBe(false);
    expect(busts(navigate({ navigationType: "reload" }))).toBe(false);
    expect(busts(navigate({ navigationType: "traverse" }))).toBe(false);
    expect(busts(navigate({ downloadRequest: "" }))).toBe(false);
    expect(busts(navigate({ cancelable: false }))).toBe(false);
  });
});

describe("guard", () => {
  test("cancels a bust on the window's navigation until unguard", () => {
    const navigation = new EventTarget();
    const view = { navigation } as unknown as Window;
    guard(view, () => null);
    const bust = navigate();
    navigation.dispatchEvent(bust);
    expect(bust.defaultPrevented).toBe(true);
    const click = navigate({ userInitiated: true });
    navigation.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    const reload = navigate({ navigationType: "reload" });
    navigation.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(false);
    const same = navigate({ sameDocument: true });
    navigation.dispatchEvent(same);
    expect(same.defaultPrevented).toBe(false);
    unguard();
    const after = navigate();
    navigation.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  test("lets a script's move through while the frame has a click on it", () => {
    const navigation = new EventTarget();
    const userActivation = { isActive: false };
    const frame = { navigator: { userActivation } } as unknown as Window;
    guard({ navigation } as unknown as Window, () => frame);
    const bust = navigate();
    navigation.dispatchEvent(bust);
    expect(bust.defaultPrevented).toBe(true);
    userActivation.isActive = true;
    const onClick = navigate();
    navigation.dispatchEvent(onClick);
    expect(onClick.defaultPrevented).toBe(false);
  });

  test("blocks a bust while only the window above has a click on it", () => {
    const navigation = new EventTarget();
    const top = { navigation, navigator: { userActivation: { isActive: true } } } as unknown as Window;
    const frame = { navigator: { userActivation: { isActive: false } } } as unknown as Window;
    guard(top, () => frame);
    const bust = navigate();
    navigation.dispatchEvent(bust);
    expect(bust.defaultPrevented).toBe(true);
  });

  test("blocks a bust from a frame on another origin, which throws on a look at its navigator", () => {
    const navigation = new EventTarget();
    const frame = {
      get navigator(): never {
        throw new DOMException("Blocked a frame with origin", "SecurityError");
      },
    } as unknown as Window;
    guard({ navigation } as unknown as Window, () => frame);
    const bust = navigate();
    expect(() => navigation.dispatchEvent(bust)).not.toThrow();
    expect(bust.defaultPrevented).toBe(true);
  });

  test("blocks a bust while there is no frame", () => {
    const navigation = new EventTarget();
    const top = { navigation, navigator: { userActivation: { isActive: true } } } as unknown as Window;
    guard(top, () => null);
    const bust = navigate();
    navigation.dispatchEvent(bust);
    expect(bust.defaultPrevented).toBe(true);
  });

  test("does nothing in a browser without the navigation api", () => {
    expect(() => guard({} as Window, () => null)).not.toThrow();
    expect(() => unguard()).not.toThrow();
  });
});
