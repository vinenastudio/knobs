import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as dom from "../src/ui/dom";
import {
  AREA_ROWS,
  branch,
  FOLD_TALL,
  codeBlock,
  confirmLine,
  controls,
  emptyAction,
  emptyLine,
  entryFold,
  entryHead,
  filterField,
  noteButton,
  noteLine,
  pairs,
  rowBox,
  sectionFold,
  segments,
  stack,
  switchLine,
  textArea,
  textField,
  toolbar,
  toolToggle,
} from "../src/ui/kit";
import { fake, focused, leave, page } from "./kit-dom";

const KINDS = [
  { value: "all", label: "all" },
  { value: "fetch", label: "fetch/xhr" },
  { value: "other", label: "other" },
];

/** Which of a group's choices is on, and which the tab key stops at. */
function marks(node: unknown): { on: string[]; stop: string[] } {
  const items = fake(node).children;
  return {
    on: items.filter((item) => item.attributes.get("aria-checked") === "true").map((item) => item.textContent),
    stop: items.filter((item) => item.tabIndex === 0).map((item) => item.textContent),
  };
}

beforeEach(page);
afterEach(leave);

describe("segments", () => {
  test("are the panel's radio group: named, one choice on, one tab stop", () => {
    const picked: string[] = [];
    const kinds = segments({ options: KINDS, label: "kind", value: "all", onChange: (v) => picked.push(v) });
    const node = fake(kinds.node);
    expect(node.className).toBe("seg");
    expect(node.attributes.get("role")).toBe("radiogroup");
    expect(node.attributes.get("aria-label")).toBe("kind");
    expect(node.children.map((item) => item.className)).toEqual([
      "seg-item on",
      "seg-item",
      "seg-item",
    ]);
    expect(node.children.map((item) => item.attributes.get("role"))).toEqual(["radio", "radio", "radio"]);
    expect(marks(node)).toEqual({ on: ["all"], stop: ["all"] });
    expect(picked).toEqual([]);
  });

  test("a click says what was picked, and the caller says what is on", () => {
    const picked: string[] = [];
    const kinds = segments({ options: KINDS, label: "kind", value: "all", onChange: (v) => picked.push(v) });
    fake(kinds.node).children[2]?.fire("click");
    expect(picked).toEqual(["other"]);
    expect(marks(kinds.node).on).toEqual(["all"]);
    kinds.set("other");
    expect(marks(kinds.node)).toEqual({ on: ["other"], stop: ["other"] });
  });

  test("the arrows move the focus and the choice, round the ends, and leave other keys alone", () => {
    const picked: string[] = [];
    const kinds = segments({
      options: KINDS,
      label: "kind",
      value: "all",
      onChange: (value) => {
        picked.push(value);
        kinds.set(value);
      },
    });
    const node = fake(kinds.node);
    const [all, , other] = node.children;
    const right = all?.fire("keydown", { key: "ArrowRight" }, node);
    expect(right?.prevented).toBe(true);
    expect(focused()).toBe(node.children[1] ?? null);
    expect(marks(node)).toEqual({ on: ["fetch/xhr"], stop: ["fetch/xhr"] });
    all?.fire("keydown", { key: "ArrowLeft" }, node);
    expect(focused()).toBe(other ?? null);
    expect(picked).toEqual(["fetch", "other"]);
    expect(all?.fire("keydown", { key: "a" }, node).prevented).toBe(false);
    expect(all?.fire("keydown", { key: "ArrowRight", metaKey: true }, node).prevented).toBe(false);
    expect(picked).toEqual(["fetch", "other"]);
  });

  test("with a value that is none of them, the first choice is the tab stop", () => {
    const kinds = segments({ options: KINDS, label: "kind", onChange: () => {} });
    kinds.set("gone");
    expect(marks(kinds.node)).toEqual({ on: [], stop: ["all"] });
  });
});

describe("filterField", () => {
  test("is the field the device list filters with, and says what is typed", () => {
    const typed: string[] = [];
    const filter = filterField({ placeholder: "filter requests", onInput: (text) => typed.push(text) });
    const node = fake(filter.node);
    expect(node.tag).toBe("input");
    expect(node.className).toBe("field filter");
    expect(node.placeholder).toBe("filter requests");
    expect(node.attributes.get("aria-label")).toBe("filter requests");
    expect(node.spellcheck).toBe(false);
    node.value = "api";
    node.fire("input");
    expect(typed).toEqual(["api"]);
    expect(fake(filterField({ placeholder: "filter", label: "filter styles", onInput() {} }).node).attributes.get("aria-label")).toBe("filter styles");
  });

  test("clears for escape: empties, says so, and tells whether there was anything", () => {
    const typed: string[] = [];
    const filter = filterField({ placeholder: "filter", onInput: (text) => typed.push(text) });
    expect(filter.clear()).toBe(false);
    expect(typed).toEqual([]);
    filter.node.value = "api";
    expect(filter.clear()).toBe(true);
    expect(filter.node.value).toBe("");
    expect(typed).toEqual([""]);
    expect(filter.clear()).toBe(false);
  });
});

describe("toolbar, emptyLine and sectionFold", () => {
  test("the bar holds what it is handed, in order", () => {
    const filter = filterField({ placeholder: "filter", onInput() {} });
    const kinds = segments({ options: KINDS, label: "kind", onChange() {} });
    const bar = fake(toolbar([filter.node, kinds.node]));
    expect(bar.className).toBe("toolbar");
    expect(bar.children.map((child) => child.className)).toEqual(["field filter", "seg"]);
  });

  test("a bar's toggle is a named icon button, which says a press and is on as the caller says", () => {
    let presses = 0;
    const tool = toolToggle({ label: "select an element", icon: "square-dashed-mouse-pointer", on: false, onPress: () => presses++ });
    const node = fake(tool.node);
    expect(node.tag).toBe("button");
    expect(node.className).toBe("tool");
    expect(node.attributes.get("aria-label")).toBe("select an element");
    expect(node.attributes.get("aria-pressed")).toBe("false");
    expect(node.children.map((child) => child.tag)).toEqual(["svg"]);
    node.fire("click");
    expect(presses).toBe(1);
    expect(node.attributes.get("aria-pressed")).toBe("false");
    tool.set(true);
    expect(node.className).toBe("tool on");
    expect(node.attributes.get("aria-pressed")).toBe("true");
    const bar = fake(toolbar([tool.node, filterField({ placeholder: "filter", onInput() {} }).node]));
    expect(bar.children.map((child) => child.className)).toEqual(["tool on", "field filter"]);
  });

  test("an empty line is the panel's", () => {
    const line = emptyLine("no requests yet");
    expect(line.className).toBe("empty");
    expect(line.textContent).toBe("no requests yet");
  });

  test("an empty line that is a button is the same line, and says a press", () => {
    let presses = 0;
    const line = fake(emptyAction("select an element", () => presses++));
    expect(line.tag).toBe("button");
    expect(line.className).toBe("empty empty-action");
    expect(line.textContent).toBe("select an element");
    line.fire("click");
    expect(presses).toBe(1);
  });

  test("a fold is a row from the builder, its chevron where a row's icon is, that folds its body", () => {
    const heard: boolean[] = [];
    const fold = sectionFold({ label: "inherited", open: false, onToggle: (open) => heard.push(open) });
    const node = fake(fold.node);
    expect(node.className).toBe("row");
    expect(node.children.map((child) => child.className)).toEqual(["line", "fold"]);
    const [main] = node.find("main");
    expect(main?.tag).toBe("button");
    expect(main?.children.map((child) => child.className)).toEqual(["turn", "row-label"]);
    expect(main?.attributes.get("aria-expanded")).toBe("false");
    expect(node.children[1]?.inert).toBe(true);
    expect(node.children[1]?.children).toEqual([fake(fold.body)]);
    main?.fire("click");
    expect(node.className).toBe("row open");
    expect(main?.attributes.get("aria-expanded")).toBe("true");
    expect(node.children[1]?.inert).toBe(false);
    main?.fire("click");
    expect(heard).toEqual([true, false]);
    fold.set(true);
    expect(node.className).toBe("row open");
    expect(heard).toEqual([true, false]);
    expect(fake(sectionFold({ label: "more", open: true }).node).className).toBe("row open");
  });

  test("a fold's row ends with what it is handed, after its label, as a row's value is", () => {
    const brief = dom.el("span", "row-value idle", "3");
    const fold = sectionFold({ label: "headers", ends: [brief], open: false });
    const [main] = fake(fold.node).find("main");
    expect(main?.children.map((child) => child.className)).toEqual(["turn", "row-label", "row-value idle"]);
  });
});

describe("what folds out under a view's row", () => {
  test("a fold's line ends with what it is handed, and hands back its line and label", () => {
    const size = dom.el("span", "size", "12 B");
    const fold = sectionFold({ label: "token", open: false, ends: [size] });
    const [main] = fake(fold.node).find("main");
    expect(fake(fold.main)).toBe(main as ReturnType<typeof fake>);
    expect(main?.children.map((child) => child.className)).toEqual(["turn", "row-label", "size"]);
    expect(fake(fold.label).textContent).toBe("token");
  });

  test("a note is a quiet line, and a stack holds what it is handed, in order", () => {
    const note = fake(noteLine("read only"));
    expect(note.className).toBe("note");
    expect(note.textContent).toBe("read only");
    const box = fake(stack([noteLine("a"), emptyLine("b")]));
    expect(box.className).toBe("stack");
    expect(box.children.map((child) => child.className)).toEqual(["note", "empty"]);
  });

  test("controls are the editors' chips, each a button that does one thing", () => {
    const ran: string[] = [];
    const line = controls([
      { label: "copy value", run: () => ran.push("copy") },
      { label: "delete", run: () => ran.push("delete") },
    ]);
    const node = fake(line.node);
    expect(node.className).toBe("chips");
    expect(node.children.map((child) => [child.tag, child.type, child.className, child.textContent])).toEqual([
      ["button", "button", "chip", "copy value"],
      ["button", "button", "chip", "delete"],
    ]);
    expect(line.buttons).toHaveLength(2);
    node.children[1]?.fire("click");
    expect(ran).toEqual(["delete"]);
  });

  test("a text field is the panel's field, a line wide, and says when enter is pressed", () => {
    let entered = 0;
    const node = fake(textField({ placeholder: "preset name", value: "a", onEnter: () => entered++ }));
    expect(node.tag).toBe("input");
    expect(node.className).toBe("field field-line");
    expect(node.attributes.get("aria-label")).toBe("preset name");
    expect(node.value).toBe("a");
    node.fire("keydown", { key: "a" });
    node.fire("keydown", { key: "Enter" });
    expect(entered).toBe(1);
  });

  test("a text box grows with its lines up to a limit, and saves on enter with meta or ctrl", () => {
    let saved = 0;
    const node = fake(textArea({ label: "value of token", value: "one", onSave: () => saved++ }));
    expect(node.tag).toBe("textarea");
    expect(node.className).toBe("field field-area");
    expect(node.attributes.get("aria-label")).toBe("value of token");
    expect(node.spellcheck).toBe(false);
    expect(node.rows).toBe(2);
    node.value = "1\n2\n3\n4";
    node.fire("input");
    expect(node.rows).toBe(4);
    node.value = Array.from({ length: 100 }, () => "x").join("\n");
    node.fire("input");
    expect(node.rows).toBe(AREA_ROWS);
    expect(node.fire("keydown", { key: "Enter" }).prevented).toBe(false);
    expect(saved).toBe(0);
    expect(node.fire("keydown", { key: "Enter", metaKey: true }).prevented).toBe(true);
    expect(node.fire("keydown", { key: "Enter", ctrlKey: true }).prevented).toBe(true);
    expect(saved).toBe(2);
  });

  test("a code block shows text as it is", () => {
    const node = fake(codeBlock({ text: '{\n  "a": 1\n}' }).node);
    expect(node.className).toBe("code");
    const [text] = node.children;
    expect(text?.tag).toBe("pre");
    expect(text?.className).toBe("code-text");
    expect(text?.textContent).toBe('{\n  "a": 1\n}');
  });

  test("pairs are a definition list of names and what each is", () => {
    const node = fake(pairs([["path", "/"], ["secure", "yes"]]).node);
    expect(node.tag).toBe("dl");
    expect(node.className).toBe("pairs");
    expect(node.children.map((child) => [child.tag, child.textContent])).toEqual([
      ["dt", "path"],
      ["dd", "/"],
      ["dt", "secure"],
      ["dd", "yes"],
    ]);
  });

  test("a switch on a line is the editors' switch, named for assistive tech, and says what it is now", () => {
    const heard: boolean[] = [];
    const line = switchLine({ label: "apply on load", on: false, onChange: (on) => heard.push(on) });
    const node = fake(line.node);
    expect(node.className).toBe("knob knob-switch");
    expect(node.children.map((child) => child.className)).toEqual(["knob-label", "switch"]);
    const control = fake(line.control);
    expect(control.attributes.get("role")).toBe("switch");
    expect(control.attributes.get("aria-label")).toBe("apply on load");
    expect(control.attributes.get("aria-checked")).toBe("false");
    control.fire("click");
    expect(control.className).toBe("switch on");
    expect(control.attributes.get("aria-checked")).toBe("true");
    control.fire("click");
    expect(heard).toEqual([true, false]);
    line.set(true);
    expect(control.attributes.get("aria-checked")).toBe("true");
    expect(heard).toEqual([true, false]);
  });

  test("a question is asked in place: its words, the control that goes ahead, then cancel", () => {
    const heard: string[] = [];
    const asked = confirmLine({
      text: "clear 12 items?",
      confirm: "clear",
      onConfirm: () => heard.push("yes"),
      onCancel: () => heard.push("no"),
    });
    const node = fake(asked.node);
    expect(node.className).toBe("ask");
    expect(node.children.map((child) => child.className)).toEqual(["note", "chips"]);
    expect(node.children[0]?.textContent).toBe("clear 12 items?");
    expect(node.find("chip").map((chip) => chip.textContent)).toEqual(["clear", "cancel"]);
    node.find("chip")[1]?.fire("click");
    node.find("chip")[0]?.fire("click");
    expect(heard).toEqual(["no", "yes"]);
  });

  test("a line of a table is a fold from the builder: a name, its value and what the line ends with", () => {
    const heard: boolean[] = [];
    const fold = entryFold({ name: "token", value: "abc", end: "3 B", open: false, onToggle: (open) => heard.push(open) });
    const node = fake(fold.node);
    expect(node.className).toBe("row");
    const [main] = node.find("main");
    expect(main?.tag).toBe("button");
    expect(main?.children.map((child) => [child.className, child.textContent])).toEqual([
      ["turn", ""],
      ["row-label cell-name columned", "token"],
      ["cell-value", "abc"],
      ["cell-end", "3 B"],
    ]);
    // A name cut short is whole in its tooltip.
    expect(fake(fold.label).title).toBe("token");
    main?.fire("click");
    expect(node.className).toBe("row open");
    expect(heard).toEqual([true]);
  });

  test("a name stands on the table's column only where a value follows it, and a quiet one says so by its class alone", () => {
    const bare = fake(entryFold({ name: "shop", end: "version 3", open: false }).node);
    expect(bare.find("main")[0]?.children.map((child) => child.className)).toEqual(["turn", "row-label cell-name", "cell-end"]);
    const alone = fake(entryFold({ name: "pages", end: "", open: false }).node);
    expect(alone.find("main")[0]?.children.map((child) => child.className)).toEqual(["turn", "row-label cell-name"]);
    // An empty value still holds its column.
    const empty = fake(entryFold({ name: "flag", value: "", open: false }).node);
    expect(empty.find("main")[0]?.children.map((child) => child.className)).toEqual(["turn", "row-label cell-name columned", "cell-value"]);
    const quiet = fake(entryFold({ name: "devknobs", value: "{}", quiet: true, open: false }).node);
    expect(quiet.find("row-label")[0]?.className).toBe("row-label cell-name columned quiet");
  });

  test("a line's number stands on a column of its own, before its name", () => {
    const fold = entryFold({ index: "0", name: "1", value: "{}", open: false });
    const [main] = fake(fold.node).find("main");
    expect(main?.children.map((child) => [child.className, child.textContent])).toEqual([
      ["turn", ""],
      ["cell-index", "0"],
      ["row-label cell-name columned", "1"],
      ["cell-value", "{}"],
    ]);
  });

  test("the head of a table has a word over each column its lines have, and the room of their chevron empty", () => {
    const pairs: [Parameters<typeof entryHead>[0], Parameters<typeof entryFold>[0]][] = [
      [{ name: "key", value: "value" }, { name: "token", value: "abc", open: false }],
      [{ index: "#", name: "key", value: "value" }, { index: "0", name: "1", value: "{}", open: false }],
      [{ index: "#", name: "name", end: "status" }, { index: "0", name: "/p/0", end: "200", open: false }],
    ];
    for (const [head, line] of pairs) {
      const node = fake(entryHead(head));
      expect(node.className).toBe("cells-head");
      expect(node.attributes.get("aria-hidden")).toBe("true");
      const cells = node.children.map((child) => child.className);
      const [main] = fake(entryFold(line).node).find("main");
      // Cell for cell the same columns: only the chevron's room and the row's label differ in name.
      expect(cells).toEqual(
        (main?.children ?? []).map((child) => child.className.replace(/^turn$/, "cell-lead").replace("row-label ", "")),
      );
    }
    expect(fake(entryHead({ name: "key", value: "value" })).children.map((child) => child.textContent)).toEqual(["", "key", "value"]);
  });

  test("a fold with an icon of its own is the one fold line: its chevron first, then the icon, its name, and what it ends with", () => {
    const glyph = dom.el("span", "glyph");
    const value = dom.el("span", "row-value", "1 database");
    const fold = sectionFold({ label: "IndexedDB", glyph, ends: [value], open: false });
    const [main] = fake(fold.node).find("main");
    expect(main?.children.map((child) => child.className)).toEqual(["turn", "glyph", "row-label", "row-value"]);
    main?.fire("click");
    expect(fake(fold.node).className).toBe("row open");
  });

  test("a fold eases out and away as every fold does, and one whose body is very tall goes at once", () => {
    const fold = sectionFold({ label: "events", open: false });
    const node = fake(fold.node);
    const [main] = node.find("main");
    const body = fake(fold.body) as unknown as { scrollHeight: number };
    body.scrollHeight = 300;
    main?.fire("click");
    expect(node.className).toBe("row open");
    main?.fire("click");
    expect(node.className).toBe("row");
    // Filled as it folds out, it is measured once it is filled.
    const tall = sectionFold({
      label: "events",
      open: false,
      onToggle: () => {
        (fake(tall.body) as unknown as { scrollHeight: number }).scrollHeight = FOLD_TALL + 1;
      },
    });
    const [press] = fake(tall.node).find("main");
    press?.fire("click");
    expect(fake(tall.node).className).toBe("row open still");
    expect(press?.attributes.get("aria-expanded")).toBe("true");
    press?.fire("click");
    expect(fake(tall.node).className).toBe("row still");
  });

  test("a branch holds a node's own nodes", () => {
    const leaf = rowBox({ main: dom.button("main", ""), title: "carts" }).box;
    const node = fake(branch([leaf]));
    expect(node.className).toBe("branch");
    expect(node.children).toEqual([fake(leaf)]);
  });

  test("a note that is a control is a button with the note's line, and runs on a press", () => {
    let ran = 0;
    const node = fake(noteButton("3 hidden (devknobs' own)", () => ran++));
    expect(node.tag).toBe("button");
    expect(node.type).toBe("button");
    expect(node.className).toBe("note note-button");
    expect(node.textContent).toBe("3 hidden (devknobs' own)");
    node.fire("click");
    expect(ran).toBe(1);
  });
});
