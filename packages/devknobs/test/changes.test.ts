import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { cssValue } from "../src/edit/css";
import { createEditLog, type EditLog } from "../src/edit/log";
import { diffText, promptText } from "../src/edit/text";
import type { Keeper } from "../src/edit/keep";
import { COPIED, createChanges, type Changes, elementLabel, missedLine, NOT_COPIED, offerDiff, offerLine, shortSelector, undoHint, WAIT_MAX, WAIT_NOTE, waitLine, waitValue } from "../src/ui/changes";
import { Block, fakeCss } from "./edit-block";
import { FakeNode, fake } from "./styles-dom";

let log: EditLog;
let copied: string[];
let changes: Changes | null = null;
let style: Block & CSSStyleDeclaration;
/** Whether the clipboard takes the copy. */
let clipboard = true;

function edit(property: string, value: string): void {
  const change = cssValue("css-value", { style, element: {} as Element, selector: "a.cta" }, property, value);
  if (change) log.record(change);
}

function start(mac = true): FakeNode {
  changes = createChanges(log, (text) => copied.push(text) > 0 && clipboard, mac);
  return fake(changes.node);
}

/** A button of the section, by its words. */
function control(node: FakeNode, text: string): FakeNode {
  const found = node.all().find((one) => one.tag === "button" && one.textContent === text);
  if (!found) throw new Error(`no ${text}`);
  return found;
}

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: fakeCss });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: (tag: string) => new FakeNode(tag) },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), { setTimeout: (run: () => void, delay: number) => setTimeout(run, delay) }),
  });
  log = createEditLog();
  copied = [];
  clipboard = true;
  style = new Block("color: red; margin: 0;") as Block & CSSStyleDeclaration;
});

afterEach(() => {
  changes?.destroy();
  changes = null;
  jest.useRealTimers();
  for (const name of ["CSS", "document", "window"]) Reflect.deleteProperty(globalThis, name);
});

describe("the changes", () => {
  test("hide while there is none, and count them once there are", () => {
    const node = start();
    expect(node.hidden).toBe(true);
    edit("color", "blue");
    edit("margin", "4px");
    expect(node.hidden).toBe(false);
    expect(node.find("changes-head")[0]?.textContent).toBe("changes (2) · undo Z, redo ⇧Z");
    expect(node.find("diff-place").map((one) => one.textContent)).toEqual(['style="" on a.cta']);
    expect([...node.find("diff-del"), ...node.find("diff-add")].map((one) => one.textContent)).toEqual([
      "- color: red;",
      "- margin: 0;",
      "+ color: blue;",
      "+ margin: 4px;",
    ]);
  });

  test("show copy prompt, copy diff, undo all and the agents' note only while there is a change", () => {
    const node = start();
    const acts = (): FakeNode | undefined => node.find("changes-acts")[0];
    const note = (): FakeNode | undefined => node.find("changes-note")[0];
    expect([acts()?.hidden, note()?.hidden]).toEqual([true, true]);
    edit("color", "blue");
    expect([acts()?.hidden, note()?.hidden]).toEqual([false, false]);
    expect(acts()?.all().filter((one) => one.tag === "button").map((one) => one.textContent)).toEqual(["copy prompt for agent", "copy diff", "undo all"]);
    expect(note()?.textContent).toBe("agents read and apply edits: knobs.edits() / setEdits()");
    log.undoAll();
    expect([acts()?.hidden, note()?.hidden]).toEqual([true, true]);
  });

  test("fold the diff away at first, show it on the count's press, and keep the way it is left", () => {
    const kept: boolean[] = [];
    let shown = false;
    changes = createChanges(log, () => true, true, null, { get: () => shown, set: (open) => void kept.push((shown = open)) });
    const node = fake(changes.node);
    edit("color", "blue");
    const fold = node.find("changes-toggle")[0];
    if (!fold) throw new Error("no toggle");
    expect([fold.tag, fold.textContent, fold.getAttribute("aria-expanded")]).toEqual(["button", "changes (1)", "false"]);
    const list = node.find("changes-list")[0];
    expect(list?.hidden).toBe(true);
    expect(fold.getAttribute("aria-controls")).toMatch(/^devknobs-changes-\d+$/);
    expect(fold.getAttribute("aria-controls")).toBe(Reflect.get(list ?? {}, "id"));
    // The buttons stay in sight with the diff folded.
    expect(["copy prompt for agent", "copy diff", "undo all"].map((text) => control(node, text).hidden)).toEqual([false, false, false]);
    fold.fire("click");
    expect([list?.hidden, fold.getAttribute("aria-expanded"), kept]).toEqual([false, "true", [true]]);
    changes.destroy();
    // A section made again starts as it was left.
    changes = createChanges(log, () => true, true, null, { get: () => shown, set: (open) => void kept.push((shown = open)) });
    const again = fake(changes.node);
    expect(again.find("changes-list")[0]?.hidden).toBe(false);
    again.find("changes-toggle")[0]?.fire("click");
    expect([again.find("changes-list")[0]?.hidden, kept]).toEqual([true, [true, false]]);
  });

  test("leave no empty list at 0 changes, with the diff left shown", () => {
    changes = createChanges(log, () => true, true, null, { get: () => true, set: () => undefined });
    const node = fake(changes.node);
    edit("color", "blue");
    expect(node.find("changes-list")[0]?.hidden).toBe(false);
    log.undo();
    expect(node.find("changes-list")[0]?.hidden).toBe(true);
  });

  test("a focused button that hides gives the focus away, so Z and ⇧Z still reach the view", () => {
    let away = 0;
    changes = createChanges(log, () => true, true, null, null, () => void away++);
    const node = fake(changes.node);
    const root = Object.assign(new FakeNode("body"), { activeElement: null as FakeNode | null });
    root.append(node);
    edit("color", "blue");
    root.activeElement = node.find("changes-toggle")[0] ?? null;
    log.undo();
    expect(away).toBe(1);
    edit("color", "blue");
    root.activeElement = control(node, "undo all");
    control(node, "undo all").fire("click");
    expect(away).toBe(2);
    // Focus elsewhere, or a button that stays: nothing moves.
    edit("color", "blue");
    edit("margin", "4px");
    root.activeElement = node.find("changes-toggle")[0] ?? null;
    log.undo();
    root.activeElement = null;
    log.undo();
    expect(away).toBe(2);
  });

  test("a focused button that hides gives the focus to restore while an offer shows", () => {
    let away = 0;
    const { keep } = stubKeeper({ offered: () => 2 });
    changes = createChanges(log, () => true, true, keep, null, () => void away++);
    const node = fake(changes.node);
    const root = Object.assign(new FakeNode("body"), { activeElement: null as FakeNode | null });
    root.append(node);
    edit("color", "blue");
    root.activeElement = node.find("changes-toggle")[0] ?? null;
    log.undo();
    expect([control(node, "restore").focused, away]).toEqual([true, 0]);
  });

  test("with no place to keep it, fold the diff at first all the same", () => {
    const node = start();
    edit("color", "blue");
    expect(node.find("changes-list")[0]?.hidden).toBe(true);
  });

  test("name the keys as the footer does off a Mac", () => {
    expect(undoHint(false)).toBe("undo Z, redo Shift Z");
    expect(undoHint(true)).toBe("undo Z, redo ⇧Z");
  });

  test("copy the prompt and the diff, and say so for a moment once it went", async () => {
    const node = start();
    edit("color", "blue");
    const prompt = control(node, "copy prompt for agent");
    prompt.fire("click");
    await Promise.resolve();
    expect(copied).toEqual([promptText(log.list())]);
    expect(prompt.textContent).toBe(COPIED);
    jest.advanceTimersByTime(1200);
    expect(prompt.textContent).toBe("copy prompt for agent");
    control(node, "copy diff").fire("click");
    expect(copied[1]).toBe(diffText(log.list()));
  });

  test("change nothing once gone, for a copy that answers after", async () => {
    let answer: (went: boolean) => void = () => undefined;
    changes = createChanges(log, () => new Promise<boolean>((resolve) => (answer = resolve)), true);
    const node = fake(changes.node);
    edit("color", "blue");
    const prompt = control(node, "copy prompt for agent");
    prompt.fire("click");
    changes.destroy();
    changes = null;
    answer(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(prompt.textContent).toBe("copy prompt for agent");
    expect(jest.getTimerCount()).toBe(0);
  });

  test("say so when the clipboard did not take it", async () => {
    clipboard = false;
    const node = start();
    edit("color", "blue");
    const prompt = control(node, "copy prompt for agent");
    prompt.fire("click");
    await Promise.resolve();
    expect(prompt.textContent).toBe(NOT_COPIED);
  });

  test("undo all takes every edit back, and the section goes", () => {
    const node = start();
    edit("color", "blue");
    edit("margin", "4px");
    control(node, "undo all").fire("click");
    expect(log.list()).toEqual([]);
    expect(style.cssText).toBe("color: red; margin: 0;");
    expect(node.hidden).toBe(true);
  });
});

/** A keeper with nothing to say, `parts` over it, and the way to tell the section it changed. */
function stubKeeper(parts: Partial<Keeper> = {}): { keep: Keeper; tell(): void } {
  const listeners = new Set<() => void>();
  const keep: Keeper = {
    known: () => true,
    on: () => true,
    set: () => undefined,
    offered: () => 0,
    offeredEdits: () => [],
    page: () => ({ querySelector: () => null }) as unknown as Document,
    restore: () => undefined,
    dismiss: () => undefined,
    missed: () => 0,
    clearMissed: () => undefined,
    waiting: () => [],
    applyWaiting: () => undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop: () => undefined,
    ...parts,
  };
  return { keep, tell: () => listeners.forEach((listener) => listener()) };
}

/** The lines the section says over the diff. */
function lines(node: FakeNode): string[] {
  return node.find("changes-kept-line").map((one) => one.textContent);
}

describe("the edits offered after a reload", () => {
  test("say how many in one line, singular too", () => {
    expect(offerLine(5)).toBe("5 edits from before reload");
    expect(offerLine(1)).toBe("1 edit from before reload");
    expect(missedLine(3)).toBe("3 edits could not be restored");
    expect(missedLine(1)).toBe("1 edit could not be restored");
  });

  test("show one line with restore and dismiss, with no change in force, and go once the offer ends", () => {
    let offered = 5;
    const { keep, tell } = stubKeeper({ offered: () => offered });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    expect(node.hidden).toBe(false);
    expect(lines(node)).toEqual(["5 edits from before reload restore dismiss"]);
    expect(node.find("changes-restore")[0]?.tag).toBe("button");
    // No change in force: nothing to count, hand on or undo yet.
    expect(node.find("changes-head")[0]?.hidden).toBe(true);
    expect(node.find("changes-acts")[0]?.hidden).toBe(true);
    expect(node.find("changes-note")[0]?.hidden).toBe(true);
    // The count shows from the first change on, under the line.
    edit("color", "blue");
    expect([node.find("changes-head")[0]?.hidden, node.find("changes-head")[0]?.textContent]).toEqual([false, "changes (1) · undo Z, redo ⇧Z"]);
    expect(lines(node)).toEqual(["5 edits from before reload restore dismiss"]);
    log.undoAll();
    expect(node.find("changes-head")[0]?.hidden).toBe(true);
    offered = 0;
    tell();
    expect(lines(node)).toEqual([]);
    expect(node.hidden).toBe(true);
  });

  test("restore and dismiss only on the user's own click", () => {
    const asked: string[] = [];
    const { keep } = stubKeeper({ offered: () => 1, restore: () => void asked.push("restore"), dismiss: () => void asked.push("dismiss") });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    const restore = control(node, "restore");
    const dismiss = control(node, "dismiss");
    restore.fire("click", { isTrusted: false, currentTarget: restore });
    dismiss.fire("click", { isTrusted: false, currentTarget: dismiss });
    restore.fire("click", { isTrusted: true, currentTarget: {} });
    expect(asked).toEqual([]);
    restore.fire("click", { isTrusted: true, currentTarget: restore });
    dismiss.fire("click", { isTrusted: true, currentTarget: dismiss });
    expect(asked).toEqual(["restore", "dismiss"]);
  });

  /** A page with these elements, each found by its selector. */
  function page(elements: Record<string, Element>): Document {
    return { querySelector: (selector: string) => elements[selector] ?? null } as unknown as Document;
  }

  type Child = string | Element;
  /** An element with these children, text or elements, as the label's walk reads them. */
  function tagged(tagName: string, children: Child[] = [], attributes: Record<string, string> = {}): Element {
    const childNodes = children.map((one) => (typeof one === "string" ? { nodeType: 3, textContent: one } : one));
    return {
      nodeType: 1,
      tagName,
      childNodes,
      getAttribute: (name: string) => attributes[name] ?? null,
      hasAttribute: (name: string) => name in attributes,
    } as unknown as Element;
  }

  test("label an element by its own text: blocks apart, style and hidden text left out", () => {
    const card = tagged("DIV", [tagged("STYLE", [".a{color:red}"]), tagged("H2", ["knobs"]), tagged("P", ["See your site"]), tagged("SPAN", ["secret"], { "aria-hidden": "true" })]);
    expect(elementLabel(card)).toBe('<div> "knobs See your site"');
    expect(elementLabel(tagged("SCRIPT", ["x()"]))).toBe("<script>");
  });

  test("cut a long selector at its start, as its end names the element", () => {
    expect(shortSelector("body > main > section:nth-child(2) > div.card > ul.list")).toBe("…ction:nth-child(2) > div.card > ul.list");
    expect(shortSelector("main > p")).toBe("main > p");
  });

  test("refresh redraws the list against the page shown now, only while an offer shows", () => {
    const offered = [color("p.lead", "blue", "red")];
    let doc = page({});
    let asked = 0;
    const { keep } = stubKeeper({ offered: () => offered.length, offeredEdits: () => offered, page: () => (asked++, doc) });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    expect(rows(node)).toEqual(["p.lead (not on page)", "- color: blue;", "+ color: red;"]);
    doc = page({ "p.lead": tagged("P", ["Hello"]) });
    changes.refresh();
    expect(rows(node)).toEqual(['<p> "Hello" p.lead', "- color: blue;", "+ color: red;"]);
    offered.length = 0;
    const before = asked;
    changes.refresh();
    expect(asked).toBe(before);
  });

  /** The lines of the offered edits, heads and diff lines in order, as their words. */
  function rows(node: FakeNode): string[] {
    const list = node.find("changes-offered")[0];
    return (list?.children ?? []).flatMap((one) => (typeof one === "string" ? [] : [one.textContent]));
  }

  const color = (selector: string, before: string | null, after: string | null) => ({ kind: "css-value" as const, target: { selector }, property: "color", before, after });

  test("list under the line each edit restore makes as a diff: a head for each element, a - line before, a + line after", () => {
    const offered = [
      color("p.lead", "#8a8a8a", "red"),
      { kind: "css-value" as const, target: { selector: "p.lead" }, property: "padding", before: null, after: "4px" },
      { kind: "attr" as const, target: { selector: "h1", source: "src/app.tsx:12" }, property: "title", before: null, after: "Hi" },
      color("body > main > section:nth-child(2) > div.card > span.price", "blue", null),
    ];
    const doc = page({
      "p.lead": tagged("P", ["\n  Reading at any size,   on any screen you have  "]),
      h1: tagged("H1"),
    });
    const { keep } = stubKeeper({ offered: () => offered.length, offeredEdits: () => offered, page: () => doc });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    expect(lines(node)).toEqual(["4 edits from before reload restore dismiss"]);
    // The first three edits: two of p.lead under one head, a property not set before with no `-` line.
    expect(rows(node)).toEqual(['<p> "Reading at any size, on any s…" p.lead', "- color: #8a8a8a;", "+ color: red;", "+ padding: 4px;", "<h1> src/app.tsx:12", '+ title: "Hi"']);
    const list = node.find("changes-offered")[0];
    expect(list?.find("diff-place").map((one) => one.textContent)).toEqual(['<p> "Reading at any size, on any s…" p.lead', "<h1> src/app.tsx:12"]);
    expect(list?.find("diff-del").map((one) => one.textContent)).toEqual(["- color: #8a8a8a;"]);
    expect(list?.find("diff-add").map((one) => one.textContent)).toEqual(["+ color: red;", "+ padding: 4px;", '+ title: "Hi"']);
    control(node, "and 1 more").fire("click");
    // A removed property has only its `-` line; an element the page does not have is named by its selector.
    expect(rows(node).slice(6)).toEqual(["…on:nth-child(2) > div.card > span.price (not on page)", "- color: blue;"]);
    // Not on page is said in words, not only in a color.
    expect(node.find("changes-offered-gone").map((one) => one.textContent)).toEqual(["(not on page)"]);
  });

  test("group the edits by element, not by run, the head with the last source known", () => {
    const offered = [
      color("p.a", "blue", "red"),
      color("p.b", "blue", "green"),
      { kind: "css-value" as const, target: { selector: "p.a", source: "src/app.tsx:12" }, property: "margin", before: "0", after: "4px" },
    ];
    const { keep } = stubKeeper({ offered: () => offered.length, offeredEdits: () => offered });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    expect(rows(node)).toEqual([
      "p.a · src/app.tsx:12 (not on page)",
      "- color: blue;",
      "+ color: red;",
      "- margin: 0;",
      "+ margin: 4px;",
      "p.b (not on page)",
      "- color: blue;",
      "+ color: green;",
    ]);
  });

  test("keep a long move's places whole, so its two lines differ at their ends", () => {
    const before = 'before <li class="item item--active rounded-md px-4 py-2"> in <ul class="nav-list primary">';
    const after = 'before <li class="item item--active rounded-md px-4 py-2"> in <ul class="nav-list secondary">';
    const said = offerDiff({ kind: "move", target: { selector: "li" }, property: "node", before, after, from: { parent: "ul.primary", next: null }, to: { parent: "ul.secondary", next: null } });
    expect(said).toEqual([`- ${before}`, `+ ${after}`]);
    expect(said[0]?.endsWith('in <ul class="nav-list primary">')).toBe(true);
    expect(said[0]?.slice(2)).not.toBe(said[1]?.slice(2));
  });

  test("say the other kinds as the changes diff does, values cut, page text as data", () => {
    expect(offerDiff({ kind: "html", target: { selector: "p" }, property: "html", before: "<p>a</p>", after: `<p>${"x".repeat(60)}</p>` })).toEqual([
      "- <p>a</p>",
      `+ <p>${"x".repeat(36)}…`,
    ]);
    expect(offerDiff({ kind: "text", target: { selector: "p" }, property: "text", before: "a\nb", after: "c" })).toEqual(['- text: "a\\nb"', '+ text: "c"']);
    expect(offerDiff({ kind: "attr", target: { selector: "p" }, property: "title", before: "Hi", after: null })).toEqual(['- title: "Hi"']);
    expect(offerDiff({ kind: "hide", target: { selector: "p" }, property: "hidden", before: null, after: "hidden" })).toEqual(["+ hidden"]);
    expect(offerDiff({ kind: "delete", target: { selector: "p" }, property: "delete", before: "<p>a</p>", after: null })).toEqual(["- <p>a</p>"]);
    expect(
      offerDiff({ kind: "move", target: { selector: "p" }, property: "node", before: "main > p", after: "aside > p", from: { parent: "main", next: null }, to: { parent: "aside", next: null } }),
    ).toEqual(["- main > p", "+ aside > p"]);
    expect(offerDiff({ kind: "css-rule", target: { selector: "a" }, property: "rule", before: null, after: ".cta:hover" })).toEqual(["+ .cta:hover { }"]);
  });

  test("show the first three, and an `and N more` button that shows them all and fewer again", () => {
    const offered = ["a", "b", "c", "d", "e"].map((one) => color(one, "blue", one));
    const { keep, tell } = stubKeeper({ offered: () => offered.length, offeredEdits: () => offered });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    // Counted by edits, as the line over them counts: three heads, each with its two lines.
    expect(rows(node)).toHaveLength(9);
    const more = node.find("changes-offered-more")[0];
    if (!more) throw new Error("no more");
    expect([more.tag, more.textContent, more.getAttribute("aria-expanded")]).toEqual(["button", "and 2 more", "false"]);
    expect(more.getAttribute("aria-controls")).toBe(Reflect.get(node.find("changes-offered")[0] ?? {}, "id"));
    more.fire("click");
    expect(rows(node)).toEqual(["a", "b", "c", "d", "e"].flatMap((one) => [`${one} (not on page)`, "- color: blue;", `+ color: ${one};`]));
    expect([more.textContent, more.getAttribute("aria-expanded"), more.focused]).toEqual(["show fewer", "true", true]);
    more.fire("click");
    expect(rows(node)).toHaveLength(9);
    expect([more.textContent, more.getAttribute("aria-expanded")]).toEqual(["and 2 more", "false"]);
    // Restore and dismiss sit where they were.
    expect(lines(node)).toEqual(["5 edits from before reload restore dismiss"]);
    // The list goes with the line.
    offered.length = 0;
    tell();
    expect([rows(node), node.find("changes-offered-more"), node.hidden]).toEqual([[], [], true]);
  });

  test("after a restore that missed some, say how many in one line, and clear it as the section goes", () => {
    let missed = 2;
    let cleared = 0;
    const { keep, tell } = stubKeeper({ missed: () => missed, clearMissed: () => void cleared++ });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    expect(lines(node)).toEqual(["2 edits could not be restored"]);
    expect(node.find("changes-missed")).toEqual([]);
    missed = 0;
    tell();
    expect(node.hidden).toBe(true);
    changes.destroy();
    changes = null;
    expect(cleared).toBe(1);
  });
});

describe("kept html edits that wait", () => {
  test("are listed with an apply that only the user's own click on it makes", () => {
    const waiting = [
      { kind: "attr" as const, target: { selector: "h1" }, property: "title", before: null, after: "Hi" },
      { kind: "html" as const, target: { selector: "p" }, property: "html", before: "<p>a</p>", after: `<p>${"x".repeat(200)}</p>` },
      { kind: "hide" as const, target: { selector: "p" }, property: "hidden", before: null, after: "hidden" },
    ];
    let applied = 0;
    const { keep } = stubKeeper({ waiting: () => waiting, applyWaiting: () => void applied++ });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    const head = node.all().find((one) => one.className.includes("changes-wait"));
    expect(head?.textContent).toBe("1 kept html edit and 1 kept attribute edit wait, with 1 edit after them: apply");
    expect(waitLine(0, 2, 0)).toBe("2 kept attribute edits wait");
    expect(waitLine(1, 0, 0)).toBe("1 kept html edit waits");
    expect(node.all().some((one) => one.textContent === WAIT_NOTE)).toBe(true);
    // The diff is folded, and what the waiting edits make shows all the same.
    expect(node.find("changes-list")[0]?.hidden).toBe(true);
    expect(node.find("changes-kept")[0]?.hidden).toBe(false);
    expect(node.all().filter((one) => one.className === "changes-missed").map((one) => one.textContent)).toEqual([
      'title on h1: title="Hi"',
      `html on p: <p>${"x".repeat(WAIT_MAX - 4)}… show all`,
      "hide on p: hidden",
    ]);
    expect(waitValue({ kind: "html", target: { selector: "p" }, property: "html", before: null, after: "<p>a\nb</p>" })).toBe('"<p>a\\nb</p>"');
    let apply = control(node, "apply");
    // A value cut short keeps apply off until it is shown whole.
    expect(Reflect.get(apply, "disabled")).toBe(true);
    apply.fire("click", { isTrusted: true, currentTarget: apply });
    expect(applied).toBe(0);
    control(node, "show all").fire("click");
    // The button went with the redraw: the focus is on apply, now on.
    expect(control(node, "apply").focused).toBe(true);
    expect(node.all().filter((one) => one.className === "changes-missed")[1]?.textContent).toBe(`html on p: <p>${"x".repeat(200)}</p>`);
    apply = control(node, "apply");
    expect(Reflect.get(apply, "disabled")).toBe(false);
    apply.fire("click", { isTrusted: false, currentTarget: apply });
    expect(applied).toBe(0);
    apply.fire("click", { isTrusted: true, currentTarget: {} });
    expect(applied).toBe(0);
    apply.fire("click", { isTrusted: true, currentTarget: apply });
    expect(applied).toBe(1);
  });
});

describe("show all on a waiting edit", () => {
  test("moves the focus to the next show all, then to apply", () => {
    const long = (selector: string) => ({ kind: "html" as const, target: { selector }, property: "html", before: null, after: `<p>${"x".repeat(200)}</p>` });
    const waiting = [long("p"), long("q")];
    const { keep } = stubKeeper({ waiting: () => waiting });
    changes = createChanges(log, () => true, true, keep);
    const node = fake(changes.node);
    node.find("changes-show")[0]?.fire("click");
    const shows = node.find("changes-show");
    expect(shows).toHaveLength(1);
    expect(shows[0]?.focused).toBe(true);
    expect(control(node, "apply").focused).toBe(false);
    shows[0]?.fire("click");
    expect(control(node, "apply").focused).toBe(true);
  });
});
