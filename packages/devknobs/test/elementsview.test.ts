import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { DEFAULT_STATE } from "../src/engine/store";
import type { DomTree, DomTreeContext } from "../src/ui/domtree";
import { attrEdit, htmlEdit } from "../src/edit/html";
import { type Change, createEditLog, type EditLog } from "../src/edit/log";
import type { Keeper } from "../src/edit/keep";
import { createDollar, createElementsView, DOLLAR, onScreen, pageNow, undoKey } from "../src/ui/elementsview";
import type { StylesPage, StylesView } from "../src/ui/stylesview";
import type { Tips } from "../src/ui/tooltip";
import { as as pageNode, elem, page as pageOf } from "./dom-page";
import { as, element, type FakeElement, FakeNode, FakeObserver, fake, pageDocument } from "./styles-dom";

function must(change: Change | null): Change {
  if (!change) throw new Error("no change");
  return change;
}

/** A window of the page, as far as `$0` goes on it. */
function windowOf(): Window {
  return new EventTarget() as unknown as Window;
}

/** A node of a page whose window is `view`. */
function nodeOn(view: Window | null): Node {
  return { ownerDocument: { defaultView: view } } as unknown as Node;
}

describe("$0", () => {
  test("is the node selected on its page's window, and goes when let go", () => {
    const view = windowOf();
    const dollar = createDollar();
    const one = nodeOn(view);
    const two = nodeOn(view);
    dollar.set(one);
    expect(Reflect.get(view, DOLLAR)).toBe(one);
    expect(Object.keys(view)).not.toContain(DOLLAR);
    dollar.set(two);
    expect(Reflect.get(view, DOLLAR)).toBe(two);
    dollar.release();
    expect(DOLLAR in view).toBe(false);
  });

  test("a page's own $0 is never touched, set before or after", () => {
    const view = windowOf();
    Reflect.set(view, DOLLAR, "theirs");
    const dollar = createDollar();
    dollar.set(nodeOn(view));
    expect(Reflect.get(view, DOLLAR)).toBe("theirs");
    dollar.release();
    expect(Reflect.get(view, DOLLAR)).toBe("theirs");

    const other = windowOf();
    const later = createDollar();
    later.set(nodeOn(other));
    Reflect.set(other, DOLLAR, "theirs");
    later.set(nodeOn(other));
    expect(Reflect.get(other, DOLLAR)).toBe("theirs");
    later.release();
    expect(Reflect.get(other, DOLLAR)).toBe("theirs");
  });

  test("moves to the frame's window with the node, and leaves the one before", () => {
    const top = windowOf();
    const frame = windowOf();
    const dollar = createDollar();
    dollar.set(nodeOn(top));
    const framed = nodeOn(frame);
    dollar.set(framed);
    expect(DOLLAR in top).toBe(false);
    expect(Reflect.get(frame, DOLLAR)).toBe(framed);
    dollar.set(null);
    expect(DOLLAR in frame).toBe(false);
  });
});

describe("an element shown on its page", () => {
  /** An element at a box on a page 800 by 600, and the scrolls it was asked for. */
  function at(top: number, bottom: number, left = 0, right = 100) {
    const scrolls: unknown[] = [];
    const element = {
      ownerDocument: { defaultView: { innerHeight: 600, innerWidth: 800 } },
      getBoundingClientRect: () => ({ top, bottom, left, right }),
      scrollIntoView: (options: unknown) => scrolls.push(options),
    } as unknown as Element;
    return { element, scrolls };
  }

  test("is scrolled to the least way where it is off the screen, above, below or aside", () => {
    for (const [top, bottom, left, right] of [
      [-200, -100, 0, 100],
      [700, 760, 0, 100],
      [10, 40, 900, 950],
    ] as const) {
      const { element, scrolls } = at(top, bottom, left, right);
      onScreen(element);
      expect(scrolls).toEqual([{ block: "nearest", inline: "nearest" }]);
    }
  });

  test("is left where it is on the screen, even in part, as a click's pick is", () => {
    for (const [top, bottom] of [
      [100, 140],
      [-50, 20],
      [580, 900],
    ] as const) {
      const { element, scrolls } = at(top, bottom);
      onScreen(element);
      expect(scrolls).toEqual([]);
    }
  });
});

describe("the elements view", () => {
  let view: StylesView | null = null;
  let revealed: (Node | null)[];
  /** The nodes the view selected in the tree, apart from those it revealed. */
  let selects: Node[] = [];
  let tree: DomTreeContext | null;
  let asked: Element[];
  let app: FakeElement & { nodeType: number };
  let paneBody: FakeNode;
  let destroyed: number;
  /** How often the tree was given the focus. */
  let treeFocuses = 0;

  const page: StylesPage = {
    inspect: (target) => {
      asked.push(target);
      return { target: { label: "div#app", pseudo: null }, blocks: [], hidden: [], variables: {}, skipped: 0 };
    },
    invalidate: () => undefined,
    getState: () => DEFAULT_STATE,
    subscribe: () => () => undefined,
    isColor: () => false,
    box: () => null,
    variable: () => "",
  };

  const tips: Tips = {
    show: () => undefined,
    hide: () => false,
    hideAfter: () => undefined,
    isFor: () => false,
    tooltip: () => undefined,
    destroy: () => undefined,
  };

  const GLOBALS = ["window", "document", "MutationObserver"] as const;
  const saved = GLOBALS.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));

  beforeEach(() => {
    jest.useFakeTimers();
    revealed = [];
    destroyed = 0;
    treeFocuses = 0;
    asked = [];
    tree = null;
    FakeObserver.made = [];
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: Object.assign(new EventTarget(), { setTimeout: (run: () => void, delay: number) => setTimeout(run, delay) }),
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        createElement: (tag: string) => new FakeNode(tag),
        createElementNS: (_namespace: string, tag: string) => new FakeNode(tag),
      },
    });
    Object.defineProperty(globalThis, "MutationObserver", { configurable: true, value: FakeObserver });
    const doc = pageDocument();
    app = Object.assign(element(doc, "div", { id: "app" }), { nodeType: 1 });
  });

  afterEach(() => {
    view?.destroy();
    view = null;
    jest.useRealTimers();
    GLOBALS.forEach((name, index) => {
      const descriptor = saved[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  });

  /** The log the view's keys undo and redo in. */
  let undid: string[] = [];
  const log: EditLog = {
    ...createEditLog(),
    undo: () => {
      undid.push("undo");
      return null;
    },
    redo: () => {
      undid.push("redo");
      return null;
    },
  };

  /** What the tree copied, and whether the clipboard takes it. */
  let copies: string[] = [];
  let copyWorks = true;

  /** The node the stub tree has selected. */
  let picked: Node | null = null;

  function start(keep: Keeper | null = null): FakeNode {
    undid = [];
    copies = [];
    copyWorks = true;
    const stub: DomTree = {
      node: new FakeNode("div") as unknown as HTMLElement,
      reveal: (node) => revealed.push(node),
      select: (node) => selects.push(node),
      selected: () => picked,
      escape: () => false,
      focus: () => {
        treeFocuses++;
      },
      destroy: () => {
        destroyed++;
      },
    };
    view = createElementsView(
      { tips, title: () => undefined, outline: () => undefined },
      {
        page,
        edits: log,
        keep,
        copy: (text) => {
          copies.push(text);
          return copyWorks ? true : Promise.reject(new Error("no clipboard"));
        },
        tree: (context) => {
          tree = context;
          return stub;
        },
      },
    );
    paneBody = new FakeNode("div");
    paneBody.className = "view-body";
    paneBody.append(fake(view.node));
    return fake(view.node);
  }

  test("selects the node an edit put in place of the one selected, and nothing for a node still on the page", () => {
    picked = null;
    start();
    const old = elem("div", { class: "block" });
    const body = elem("body", {}, old);
    pageOf(() => [body]);
    const made = elem("section");
    picked = pageNode(old);
    revealed = [];
    selects = [];
    log.record(must(htmlEdit({ selector: "div.block" }, pageNode(old) as Element, "<div></div>", [pageNode(made)])));
    expect(selects).toEqual([pageNode(made)]);
    picked = pageNode(made);
    log.record(must(attrEdit({ selector: "section" }, pageNode(made) as Element, "id", "x")));
    expect(selects).toEqual([pageNode(made)]);
    expect(revealed).toEqual([]);
    log.undoAll();
    picked = null;
  });

  test("has no switch for the edits after a reload, it is in the settings, and offers the saved ones in its changes", () => {
    const keep: Keeper = {
      known: () => true,
      on: () => true,
      set: () => undefined,
      offered: () => 2,
      restore: () => undefined,
      dismiss: () => undefined,
      missed: () => 0,
      clearMissed: () => undefined,
      waiting: () => [],
      applyWaiting: () => undefined,
      subscribe: () => () => undefined,
      stop: () => undefined,
    };
    const node = start(keep);
    expect(node.all().some((one) => one.getAttribute("role") === "switch")).toBe(false);
    expect(node.find("changes-offer")[0]?.textContent).toBe("2 edits from before reload restore dismiss");
  });

  test("undoes on Z and redoes on ⇧Z, and leaves a key in a field to it", () => {
    const node = start();
    const div = { tagName: "DIV" };
    const z = node.fire("keydown", { key: "z", target: div });
    node.fire("keydown", { key: "Z", shiftKey: true, target: div });
    node.fire("keydown", { key: "z", target: { tagName: "INPUT" } });
    node.fire("keydown", { key: "я", code: "KeyZ", target: div });
    expect(undid).toEqual(["undo", "redo", "undo"]);
    expect(z.prevented).toBe(true);
  });

  test("copies from the tree at once, and a copy that fails throws nothing", async () => {
    start();
    copyWorks = false;
    tree?.copy("<div></div>");
    expect(copies).toEqual(["<div></div>"]);
    await Promise.resolve();
    await Promise.resolve();
  });

  test("is the tree over the styles, the crumbs first under it", () => {
    const node = start();
    expect(node.className).toBe("elements");
    expect(node.children.map((child) => (typeof child === "string" ? child : child.className))).toEqual(["", "dom-split", "styles", "changes"]);
    const styles = node.children[2] as FakeNode;
    expect((styles.children[0] as FakeNode).className).toBe("crumbs");
  });

  /** The view's split line, and the tree's node over it, a given height tall. */
  function splitOf(node: FakeNode, height: number): { split: FakeNode; dom: FakeNode } {
    const dom = node.children[0] as FakeNode;
    Object.assign(dom, { offsetHeight: height });
    Object.assign(globalThis.window, { innerHeight: 1000 });
    return { split: node.children[1] as FakeNode, dom };
  }

  test("has a line between the tree and the styles that drags for the tree's height", () => {
    const { split, dom } = splitOf(start(), 300);
    expect(split.className).toBe("dom-split");
    expect(split.getAttribute("role")).toBe("separator");
    expect(split.getAttribute("aria-orientation")).toBe("horizontal");
    const down = split.fire("pointerdown", { button: 0, clientY: 500, pointerId: 1 });
    expect(down.prevented).toBe(true);
    expect(split.getAttribute("data-drag")).toBe("true");
    split.fire("pointermove", { clientY: 540, pointerId: 1 });
    expect(dom.style.height).toBe("340px");
    split.fire("pointermove", { clientY: 100, pointerId: 1 });
    expect(dom.style.height).toBe("96px");
    split.fire("pointermove", { clientY: 2000, pointerId: 1 });
    expect(dom.style.height).toBe("850px");
    expect(split.getAttribute("aria-valuenow")).toBe("850");
    split.fire("pointerup", { pointerId: 1 });
    expect(split.getAttribute("data-drag")).toBeNull();
    split.fire("pointermove", { clientY: 600 });
    expect(dom.style.height).toBe("850px");
  });

  test("its line drags on the main button only, and stops when the pointer capture is lost", () => {
    const { split, dom } = splitOf(start(), 300);
    const right = split.fire("pointerdown", { button: 2, clientY: 500, pointerId: 1 });
    expect(right.prevented).toBe(false);
    expect(split.getAttribute("data-drag")).toBeNull();
    split.fire("pointermove", { clientY: 540 });
    expect(dom.style.height).toBeUndefined();
    split.fire("pointerdown", { button: 0, clientY: 500, pointerId: 1 });
    split.fire("lostpointercapture", { pointerId: 1 });
    expect(split.getAttribute("data-drag")).toBeNull();
    split.fire("pointermove", { clientY: 540 });
    expect(dom.style.height).toBeUndefined();
  });

  test("its line leaves a second pointer alone during a drag", () => {
    const { split, dom } = splitOf(start(), 300);
    split.fire("pointerdown", { button: 0, clientY: 500, pointerId: 1 });
    split.fire("pointermove", { clientY: 900, pointerId: 2 });
    expect(dom.style.height).toBeUndefined();
    split.fire("pointerup", { pointerId: 2 });
    expect(split.getAttribute("data-drag")).toBe("true");
    split.fire("pointermove", { clientY: 540, pointerId: 1 });
    expect(dom.style.height).toBe("340px");
    split.fire("pointerup", { pointerId: 1 });
    expect(split.getAttribute("data-drag")).toBeNull();
  });

  test("its line tells the tree's height and its most before any resize", () => {
    const { split } = splitOf(start(), 300);
    split.fire("focus");
    expect(split.getAttribute("aria-valuenow")).toBe("300");
    expect(split.getAttribute("aria-valuemax")).toBe("850");
  });

  test("its line grows the tree by 16 on ↓, 64 with ⇧, and keeps it to 96 at least, without undoing", () => {
    const node = start();
    const { split, dom } = splitOf(node, 300);
    const key = split.fire("keydown", { key: "ArrowDown" });
    expect(dom.style.height).toBe("316px");
    expect(key.prevented).toBe(true);
    split.fire("keydown", { key: "ArrowDown", shiftKey: true });
    expect(dom.style.height).toBe("364px");
    Object.assign(dom, { offsetHeight: 100 });
    split.fire("keydown", { key: "ArrowUp" });
    expect(dom.style.height).toBe("96px");
    node.fire("keydown", { key: "z", target: { tagName: "DIV" } });
    expect(undid).toEqual(["undo"]);
  });

  test("an element shown is revealed in the tree, and is $0 until the view goes", () => {
    start();
    view?.show(as(app));
    expect(revealed).toEqual([as(app)]);
    expect(Reflect.get(app.ownerDocument.defaultView as object, DOLLAR)).toBe(as(app));
    view?.show(null);
    expect(revealed).toEqual([as(app), null]);
    view?.show(as(app));
    view?.destroy();
    view = null;
    expect(destroyed).toBe(1);
    expect(DOLLAR in (app.ownerDocument.defaultView as object)).toBe(false);
  });

  test("a pick gives the tree the focus, unless a field of the view has it", () => {
    const node = start();
    view?.show(as(app));
    expect(treeFocuses).toBe(0);
    view?.picked?.();
    expect(treeFocuses).toBe(1);
    const field = Object.assign(new FakeNode("input"), { tagName: "INPUT" });
    node.append(field);
    Object.assign(node, { getRootNode: () => ({ activeElement: field }) });
    view?.picked?.();
    expect(treeFocuses).toBe(1);
    Object.assign(node, { getRootNode: () => ({ activeElement: node }) });
    view?.picked?.();
    expect(treeFocuses).toBe(2);
  });

  test("a new element starts the view's body from its top, not the tree over the styles", () => {
    const node = start();
    paneBody.scrollTop = 80;
    node.scrollTop = 40;
    view?.show(as(app));
    expect(paneBody.scrollTop).toBe(0);
    expect(node.scrollTop).toBe(40);
  });

  test("a line selected in the tree shows its element's styles and is $0, and is not revealed again", () => {
    start();
    const words = { nodeType: 3, parentNode: app, ownerDocument: app.ownerDocument } as unknown as Node;
    tree?.select(words, null);
    expect(asked).toEqual([as(app)]);
    expect(revealed).toEqual([]);
    expect(Reflect.get(app.ownerDocument.defaultView as object, DOLLAR)).toBe(words);
    view?.destroy();
    view = null;
    expect(DOLLAR in (app.ownerDocument.defaultView as object)).toBe(false);
  });
});

describe("the page the prompt says", () => {
  test("has the knobs that change its look and the element whose states are forced, by the selector its edits have", () => {
    const button = { tagName: "BUTTON" } as unknown as Element;
    const force = { state: () => ({ element: button, states: ["hover" as const] }), set: () => [], clear: () => undefined, sync: () => undefined, on: () => true };
    const said = pageNow(createEditLog(), { getState: () => ({ ...DEFAULT_STATE, scheme: "dark" }), force });
    expect(said.settings).toEqual(["scheme dark"]);
    expect(said.forced).toEqual({ selector: "button", states: ["hover"] });
    const none = pageNow(createEditLog(), { getState: () => DEFAULT_STATE, force: { ...force, state: () => null } });
    expect(none.settings).toEqual([]);
    expect(none.forced).toBeUndefined();
  });
});

describe("the undo keys", () => {
  /** A keydown, on a node with a tag. */
  function key(key: string, more: Partial<KeyboardEvent> = {}, tag = "DIV"): KeyboardEvent {
    const target = { tagName: tag };
    return { key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, target, composedPath: () => [target], ...more } as unknown as KeyboardEvent;
  }

  test("are z and shift z, with no other modifier and not in a field", () => {
    expect(undoKey(key("z"))).toBe("undo");
    expect(undoKey(key("Z", { shiftKey: true }))).toBe("redo");
    expect(undoKey(key("z", { metaKey: true }))).toBeNull();
    expect(undoKey(key("z", { ctrlKey: true }))).toBeNull();
    expect(undoKey(key("z", { altKey: true }))).toBeNull();
    expect(undoKey(key("z", {}, "INPUT"))).toBeNull();
    expect(undoKey(key("y"))).toBeNull();
    expect(undoKey(key("я", { code: "KeyZ" }))).toBe("undo");
  });
});
