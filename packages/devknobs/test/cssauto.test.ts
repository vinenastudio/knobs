import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { createEditLog, type EditLog } from "../src/edit/log";
import {
  autocomplete,
  browserCss,
  cssName,
  type CssWorld,
  customsIn,
  enclosing,
  GLOBAL_KEYWORDS,
  listKey,
  listPlace,
  matching,
  MOST,
  marks,
  NAMED_COLORS,
  nameSuggestions,
  presetFor,
  propertyNames,
  type Suggestion,
  suggestion,
  valueSuggestions,
  endsValue,
  wordAt,
} from "../src/ui/cssauto";
import { FUNCTION_PRESETS } from "../src/ui/cssdefaults";
import { createCssEditor } from "../src/ui/cssedit";
import { Block } from "./edit-block";
import { fake, FakeNode } from "./styles-dom";

/**
 * A browser's word on css, as far as the tests ask it: the properties it
 * knows, which keywords each takes, and which take a color or any word.
 */
const KNOWN: Record<string, (value: string) => boolean> = {
  display: (value) => ["block", "inline", "flex", "grid", "none", "contents"].includes(value),
  padding: (value) => /^\d/.test(value),
  "padding-top": (value) => /^\d/.test(value),
  margin: (value) => value === "auto" || /^\d/.test(value),
  color: (value) => NAMED_COLORS.includes(value) || /^(rgb|rgba|oklch|color-mix)\(/.test(value),
  transform: (value) => value === "none" || /^(translate|rotate|scale|skew|matrix|perspective)\w*\(/.test(value),
  "background-image": (value) => value === "none" || /^((repeating-)?(linear|radial|conic)-gradient|url|image-set)\(/.test(value),
  "font-family": () => true,
  "-webkit-mask": () => false,
};

function supports(property: string, value: string): boolean {
  const known = KNOWN[property];
  if (!known) return property.startsWith("--");
  return GLOBAL_KEYWORDS.includes(value) || value.startsWith("var(") || known(value);
}

function world(customs: string[] = ["--brand", "--gap"]): CssWorld {
  return { supports, properties: () => propertyNames(computed(), supports), customs: () => customs };
}

/** A computed style: its camel case keys, a method, and the longhands it lists by index. */
function computed(): object {
  const style = { length: 2, 0: "padding-top", 1: "--brand", display: "", fontFamily: "", webkitMask: "", getPropertyValue: () => "", cssText: "" };
  return Object.assign(Object.create({ marginTop: "", color: "", margin: "" }), style);
}

describe("the names a field suggests", () => {
  test("are the properties a style names that the browser takes, as css writes them, the prefixed last", () => {
    expect(cssName("fontFamily")).toBe("font-family");
    expect(cssName("webkitMask")).toBe("-webkit-mask");
    expect(cssName("padding-top")).toBe("padding-top");
    // `margin-top` is no property this browser knows, and `get-property-value` and `css-text` none at all.
    expect(propertyNames(computed(), supports)).toEqual(["color", "display", "font-family", "margin", "padding-top", "-webkit-mask"]);
  });

  test("end with the page's custom properties", () => {
    expect(nameSuggestions(world()).slice(-2)).toEqual(["--brand", "--gap"]);
  });

  test("read the custom properties of the rules, nested ones too, and leave a sheet that cannot be read", () => {
    const style = (...names: string[]) => Object.assign([...names], { length: names.length });
    const sheets = [
      { cssRules: [{ style: style("--brand", "color") }, { cssRules: [{ style: style("--gap") }] }] },
      {
        get cssRules(): never {
          throw new Error("SecurityError");
        },
      },
    ];
    expect(customsIn(sheets, ["--seen", "color"])).toEqual(["--seen", "--brand", "--gap"]);
  });

  test("are none where the element's window cannot be asked", () => {
    const lonely = browserCss({ ownerDocument: { defaultView: null } } as unknown as Element);
    expect([lonely.properties(), lonely.customs(), lonely.supports("color", "red")]).toEqual([[], [], false]);
  });
});

/** The words a list of suggestions shows. */
const titles = (list: readonly Suggestion[]) => list.map((one) => one.title);

describe("the values a field suggests", () => {
  test("are the keywords the browser takes for the property, then the global ones, and no var()", () => {
    expect(titles(valueSuggestions("display", world()))).toEqual(["block", "contents", "flex", "grid", "inline", "none", ...GLOBAL_KEYWORDS]);
    expect(titles(valueSuggestions("margin", world()))).toContain("auto");
    expect(titles(valueSuggestions("padding", world()))).not.toContain("auto");
  });

  test("hold the named colors where the property takes a color", () => {
    const colors = titles(valueSuggestions("color", world()));
    expect(colors).toContain("rebeccapurple");
    expect(colors).toContain("currentcolor");
    expect(titles(valueSuggestions("display", world()))).not.toContain("red");
  });

  test("for a property that takes any word, are its own words and no colors", () => {
    const families = titles(valueSuggestions("font-family", world([])));
    expect(families.slice(0, 3)).toEqual(["system-ui", "sans-serif", "serif"]);
    expect(families).not.toContain("red");
  });

  test("for a custom property are the named colors and the global keywords, and none for a property the browser does not know", () => {
    expect(titles(valueSuggestions("--accent", world()))).toEqual([...NAMED_COLORS, ...GLOBAL_KEYWORDS]);
    expect(valueSuggestions("colour", world())).toEqual([]);
  });

  test("hold DevTools' functions for the property, by their bare names, with their default arguments", () => {
    const transform = valueSuggestions("transform", world());
    expect(titles(matching(transform, "tra"))).toEqual(["translate", "translate3d", "translateX", "translateY", "translateZ"]);
    expect(transform.find((one) => one.title === "translate")).toEqual({ title: "translate", text: "translate(10px, 10px)", start: 10, end: 20 });
    expect(transform.find((one) => one.title === "matrix3d")?.text).toBe("matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)");
    // DevTools has no scaleZ, and none of the functions knobs had beyond its table.
    for (const one of ["scaleZ", "calc", "min", "var", "rgb"]) expect(titles(transform)).not.toContain(one);
    const images = valueSuggestions("background-image", world());
    expect(titles(images)).toEqual(expect.arrayContaining(["linear-gradient", "repeating-conic-gradient", "url", "image-set", "cross-fade"]));
    expect(images.find((one) => one.title === "url")).toEqual({ title: "url", text: "url()", start: 4, end: 4 });
    expect(titles(images)).not.toContain("translate");
    const colors = titles(valueSuggestions("color", world()));
    for (const one of ["rgb", "rgba", "oklch", "color-mix", "rgb()"]) expect(colors).not.toContain(one);
    expect(titles(valueSuggestions("display", world()))).not.toContain("translate");
  });

  test("inside var( are the custom properties, each taken with its ), and inside another function's parens the named colors where it takes a color", () => {
    expect(valueSuggestions("transform", world(), "var")).toEqual([
      { title: "--brand", text: "--brand)", start: 8, end: 8 },
      { title: "--gap", text: "--gap)", start: 6, end: 6 },
    ]);
    expect(valueSuggestions("transform", world(), "translate")).toEqual([]);
    const stops = titles(valueSuggestions("background-image", world(), "linear-gradient"));
    expect(stops).toContain("red");
    expect(stops).not.toContain("inherit");
    expect(valueSuggestions("colour", world(), "var")).toEqual([]);
  });

  test("name the function whose parens hold the word", () => {
    expect(enclosing("translate(", 10)).toBe("translate");
    expect(enclosing("translateX(1px, ", 16)).toBe("translatex");
    expect(enclosing("calc(var(--a) + ", 16)).toBe("calc");
    expect(enclosing("1px (", 5)).toBe("");
    expect(enclosing("rotate(0deg) sc", 13)).toBeNull();
    expect(enclosing("none", 4)).toBeNull();
  });
});

describe("DevTools' presets", () => {
  test("select what their pipes hold, a caret for two pipes together, and the end where they have none", () => {
    expect(suggestion("translate", "translate(|10px, 10px|)")).toEqual({ title: "translate", text: "translate(10px, 10px)", start: 10, end: 20 });
    expect(suggestion("url", "url(||)")).toEqual({ title: "url", text: "url()", start: 4, end: 4 });
    expect(suggestion("block")).toEqual({ title: "block", text: "block", start: 5, end: 5 });
  });

  test("hold the columns DevTools' table gives every function", () => {
    const columns: Record<string, [number, number]> = {
      translate3d: [12, 28],
      rotate3d: [9, 23],
      matrix3d: [9, 55],
      "drop-shadow": [12, 29],
      "conic-gradient": [15, 73],
      "repeating-conic-gradient": [25, 55],
      "image-set": [10, 32],
      "cross-fade": [11, 35],
      polygon: [8, 40],
      "cubic-bezier": [13, 31],
      "character-variant": [18, 18],
      "superellipse(infinity)": [13, 21],
    };
    for (const [title, [start, end]] of Object.entries(columns)) {
      const one = suggestion(title, FUNCTION_PRESETS[title]?.raw);
      expect([one.start, one.end]).toEqual([start, end]);
    }
    expect(Object.keys(FUNCTION_PRESETS)).toHaveLength(53);
  });

  test("go by the property, as DevTools names it", () => {
    expect(presetFor("clip-path", "inset").text).toBe("inset(10px)");
    expect(presetFor("box-shadow", "inset")).toEqual({ title: "inset", text: "inset 0 0 10px black", start: 6, end: 20 });
    expect(presetFor("backdrop-filter", "blur")).toEqual({ title: "blur", text: "blur(1px)", start: 5, end: 8 });
    expect(presetFor("animation-timing-function", "steps")).toEqual({ title: "steps", text: "steps(5, end)", start: 6, end: 12 });
    expect(presetFor("font-size-adjust", "cap-height")).toEqual({ title: "cap-height", text: "cap-height 0.5", start: 11, end: 14 });
    expect(presetFor("initial-letter", "raise")).toEqual({ title: "raise", text: "raise 2", start: 6, end: 7 });
    expect(presetFor("corner-top-left-shape", "superellipse(0.5)")).toEqual({ title: "superellipse(0.5)", text: "superellipse(0.5)", start: 13, end: 16 });
    // No pipes: the caret at the end, where DevTools would put it at the start.
    expect(presetFor("text-box-edge", "cap")).toEqual({ title: "cap", text: "cap alphabetic", start: 14, end: 14 });
    expect(presetFor("border-image-slice", "fill").text).toBe("fill 10%");
    // A prefixed name is a property of its own, as DevTools looks it up, and a word with no preset stays as it is.
    expect(presetFor("-webkit-transform", "translate").text).toBe("translate");
    expect(presetFor("list-style-type", "circle").text).toBe("circle");
    expect(presetFor("constructor", "toString").text).toBe("toString");
  });

  test("bring their words into the property's list, with DevTools' extra values", () => {
    const supportsAll = (property: string) => ["box-shadow", "text-shadow", "clip-path"].includes(property);
    const all: CssWorld = { supports: (property, value) => supportsAll(property) && value === "inherit", properties: () => [], customs: () => [] };
    expect(titles(valueSuggestions("box-shadow", all))).toEqual(["inset", ...GLOBAL_KEYWORDS]);
    expect(titles(valueSuggestions("text-shadow", all))).toEqual(["0 0 black", ...GLOBAL_KEYWORDS]);
    expect(titles(valueSuggestions("clip-path", all))).toEqual(["circle", "ellipse", "inset", "polygon", "url", ...GLOBAL_KEYWORDS]);
  });

  test("a number or a # color marks none, and a ; ends a value only outside quotes and parens", () => {
    expect([marks("tr"), marks(""), marks("1"), marks(".5"), marks("-2"), marks("#f")]).toEqual([true, false, false, false, false, false]);
    expect(endsValue("red", 3)).toBe(true);
    expect(endsValue('url("a', 6)).toBe(false);
    expect(endsValue("translate(1px", 13)).toBe(false);
    expect(endsValue('url("a;b")', 10)).toBe(true);
  });
});

describe("where the list goes", () => {
  const field = { top: 300, bottom: 320 };

  test("under the field where it fits there", () => {
    expect(listPlace(field, { top: 0, bottom: 600 }, 200, 110)).toEqual({ top: 320, height: 200, above: false });
  });

  test("over the field where it fits there and not under", () => {
    expect(listPlace(field, { top: 0, bottom: 400 }, 200, 110)).toEqual({ top: 100, height: 200, above: true });
  });

  test("where it fits on no side, under the field while six lines fit there, as tall as the room", () => {
    expect(listPlace(field, { top: 200, bottom: 450 }, 200, 110)).toEqual({ top: 320, height: 130, above: false });
  });

  test("where it fits on no side and six lines do not fit under, on the side with more room", () => {
    expect(listPlace(field, { top: 150, bottom: 380 }, 200, 110)).toEqual({ top: 150, height: 150, above: true });
    expect(listPlace(field, { top: 280, bottom: 380 }, 200, 110)).toEqual({ top: 320, height: 60, above: false });
  });

  test("a short list stays under while it fits, however little room there is", () => {
    expect(listPlace(field, { top: 0, bottom: 360 }, 36, 110)).toEqual({ top: 320, height: 36, above: false });
  });

  test("a field behind the foot of the view opens the list over it", () => {
    expect(listPlace({ top: 560, bottom: 580 }, { top: 40, bottom: 540 }, 200, 110)).toEqual({ top: 360, height: 200, above: true });
  });
});

describe("the suggestions for what was typed", () => {
  test("are those that start with it first, then those that hold it, case aside", () => {
    expect(matching(["padding", "scroll-padding", "padding-top", "margin"], "PAD")).toEqual(["padding", "padding-top", "scroll-padding"]);
    expect(matching(["a", "b"], "")).toEqual(["a", "b"]);
    expect(matching(Array.from({ length: 80 }, (_, at) => `p${at}`), "p")).toHaveLength(MOST);
    expect(matching(Array.from({ length: 80 }, (_, at) => `p${at}`), "")).toHaveLength(80);
  });

  test("of a value, are for the word the caret is in", () => {
    expect(wordAt("1px so", 6)).toEqual({ start: 4, end: 6, word: "so" });
    expect(wordAt("var(--br)", 8)).toEqual({ start: 4, end: 8, word: "--br" });
    expect(wordAt("a, bl", 5)).toEqual({ start: 3, end: 5, word: "bl" });
  });
});

describe("the keys of the list", () => {
  const press = (key: string, shiftKey = false) => ({ key, shiftKey, metaKey: false, ctrlKey: false, altKey: false });

  test("↓ and ↑ mark one, round the ends, from none marked", () => {
    expect(listKey(press("ArrowDown"), true, 3, -1)).toEqual({ act: "move", to: 0 });
    expect(listKey(press("ArrowDown"), true, 3, 2)).toEqual({ act: "move", to: 0 });
    expect(listKey(press("ArrowUp"), true, 3, -1)).toEqual({ act: "move", to: 2 });
    expect(listKey(press("ArrowUp"), true, 3, 1)).toEqual({ act: "move", to: 0 });
  });

  test("↩ takes the one marked, and with none marked is the field's; Tab takes one; ⇧Tab and esc close it", () => {
    expect(listKey(press("Enter"), true, 3, 1)).toEqual({ act: "take" });
    expect(listKey(press("Enter"), true, 3, -1)).toEqual({ act: "take" });
    expect(listKey(press("Tab"), true, 3, -1)).toEqual({ act: "take" });
    expect(listKey(press("Tab", true), true, 3, 0)).toEqual({ act: "close" });
    expect(listKey(press("Escape"), true, 3, 0)).toEqual({ act: "close" });
  });

  test("with the list closed, only ↓ is its own, to open it", () => {
    expect(listKey(press("ArrowDown"), false, 0, -1)).toEqual({ act: "move", to: -1 });
    for (const key of ["Enter", "Tab", "Escape", "ArrowUp"]) expect(listKey(press(key), false, 0, -1)).toBeNull();
    expect(listKey({ ...press("ArrowDown"), metaKey: true }, true, 3, 0)).toBeNull();
  });
});

describe("the list under a field", () => {
  const GLOBALS = ["document", "window"] as const;
  const saved = GLOBALS.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));

  beforeEach(() => {
    jest.useFakeTimers();
    Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (tag: string) => new FakeNode(tag) } });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: Object.assign(new EventTarget(), { setTimeout: (run: () => void, delay: number) => setTimeout(run, delay) }),
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    GLOBALS.forEach((name, index) => {
      const descriptor = saved[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  });

  /** A field in a row, as the editor puts one. */
  function field(): { row: FakeNode; input: FakeNode } {
    const row = new FakeNode("div");
    row.root = true;
    const input = new FakeNode("input");
    row.append(input);
    return { row, input };
  }

  const typed = (input: FakeNode, text: string) => {
    input.value = text;
    Reflect.set(input, "selectionStart", text.length);
    input.fire("input");
  };
  const options = (row: FakeNode) => row.find("ac-item").map((one) => one.textContent);
  const key = (input: FakeNode, auto: ReturnType<typeof autocomplete>, name: string, shiftKey = false) => {
    const event = input.fire("keydown", { key: name, shiftKey });
    return { mine: auto.key(event as unknown as KeyboardEvent), prevented: event.prevented };
  };

  test("opens as the field is typed in, filtered, as a listbox the field points at", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["padding", "padding-top", "margin"], "name");
    expect(input.getAttribute("role")).toBe("combobox");
    typed(input, "pad");
    expect(options(row)).toEqual(["padding", "padding-top"]);
    const [list] = row.find("ac-list");
    expect(list?.getAttribute("role")).toBe("listbox");
    expect(input.getAttribute("aria-controls")).toBe(Reflect.get(list ?? {}, "id"));
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(row.find("ac-item").map((one) => one.getAttribute("role"))).toEqual(["option", "option"]);
    expect(auto.open()).toBe(true);
    // Nothing left to suggest: the list goes.
    typed(input, "padding-top");
    expect(row.find("ac-list")).toEqual([]);
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  test("the first is marked as a word is typed, ↓ ↑ mark one, ↩ takes it and is then the field's, and esc closes the list as the field's own", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["block", "inline-block", "flex"], "value");
    typed(input, "bl");
    expect(input.getAttribute("aria-activedescendant")).toBe(Reflect.get(row.find("ac-item")[0] ?? {}, "id"));
    expect(row.find("ac-item").map((one) => one.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(key(input, auto, "ArrowDown")).toEqual({ mine: true, prevented: true });
    expect(row.find("ac-item").map((one) => one.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    key(input, auto, "ArrowUp");
    expect(key(input, auto, "Enter")).toEqual({ mine: false, prevented: false });
    expect(input.value).toBe("block");
    expect(auto.open()).toBe(false);
    typed(input, "fl");
    expect(key(input, auto, "Escape")).toEqual({ mine: true, prevented: true });
    expect(auto.open()).toBe(false);
    expect(input.value).toBe("fl");
    // A second escape is the field's, which leaves the edit.
    expect(key(input, auto, "Escape").mine).toBe(false);
  });

  test("↩ takes the first, marked as typed, as Tab does, and a list with no match leaves what was typed", () => {
    const { input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["solid", "dashed"], "value");
    typed(input, "1px so");
    expect(key(input, auto, "Enter").mine).toBe(false);
    expect(input.value).toBe("1px solid");
    typed(input, "1px zz");
    expect(key(input, auto, "Enter").mine).toBe(false);
    expect(input.value).toBe("1px zz");
  });

  test("↩ and Tab keep a number or an ended word as typed, which mark none, and still finish a word", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["auto", "none", "100%", "block"], "value");
    typed(input, "1");
    // The one match is not marked, so it shows in the list, with no grey text.
    expect(options(row)).toEqual(["100%"]);
    expect(row.find("ac-ghost")).toEqual([]);
    expect(key(input, auto, "Enter").mine).toBe(false);
    expect(input.value).toBe("1");
    expect(auto.open()).toBe(false);
    typed(input, "1");
    key(input, auto, "Tab");
    expect(input.value).toBe("1");
    // After a word and a space, DevTools stays quiet until the next word starts.
    typed(input, "1px ");
    expect(auto.open()).toBe(false);
    key(input, auto, "Enter");
    expect(input.value).toBe("1px ");
    typed(input, "bl");
    key(input, auto, "Enter");
    expect(input.value).toBe("block");
  });

  test("inside var( the custom properties are suggested, and one taken keeps one var( and one )", () => {
    const { row, input } = field();
    const asked: (string | null)[] = [];
    const auto = autocomplete(
      input as unknown as HTMLInputElement,
      (inside) => {
        asked.push(inside);
        return valueSuggestions("transform", world(), inside);
      },
      "value",
    );
    // `var(` itself is no suggestion; typed, it lists the custom properties.
    typed(input, "va");
    expect(auto.open()).toBe(false);
    typed(input, "var(");
    expect(asked).toEqual([null, "var"]);
    expect(options(row)).toEqual(["--brand", "--gap"]);
    typed(input, "var(--b");
    expect(row.find("ac-ghost")[0]?.textContent).toBe("rand)");
    key(input, auto, "Enter");
    expect(input.value).toBe("var(--brand)");
    input.value = "var(--br)";
    Reflect.set(input, "selectionStart", "var(--br".length);
    input.fire("input");
    key(input, auto, "Enter");
    expect(input.value).toBe("var(--brand)");
    typed(input, "1px var(--g");
    key(input, auto, "Tab");
    expect(input.value).toBe("1px var(--gap)");
  });

  /** The field's selection as the widget sets it. */
  function selects(input: FakeNode): () => [number, number] {
    Reflect.set(input, "setSelectionRange", (start: number, end: number) => {
      Reflect.set(input, "selectionStart", start);
      Reflect.set(input, "selectionEnd", end);
    });
    return () => [Reflect.get(input, "selectionStart"), Reflect.get(input, "selectionEnd")];
  }

  /** Text typed with the caret at its end. */
  const typedEnd = (input: FakeNode, text: string) => {
    Reflect.set(input, "selectionEnd", text.length);
    typed(input, text);
  };

  const transform = () => valueSuggestions("transform", world());
  const ghost = (row: FakeNode) => row.find("ac-ghost")[0]?.textContent ?? null;

  test("the list shows the functions' names, and the grey text after the caret the rest of the one marked, with its arguments", () => {
    const { row, input } = field();
    autocomplete(input as unknown as HTMLInputElement, transform, "value");
    typedEnd(input, "tran");
    expect(options(row)).toEqual(["translate", "translate3d", "translateX", "translateY", "translateZ"]);
    expect(ghost(row)).toBe("slate(10px, 10px)");
    // The grey text stands right after the field.
    expect(row.children.indexOf(row.find("ac-ghost")[0] ?? "")).toBe(row.children.indexOf(input) + 1);
    // A caret short of the end shows no grey text.
    Reflect.set(input, "selectionStart", 2);
    input.fire("input");
    expect(ghost(row)).toBeNull();
  });

  test("a word that starts one suggestion alone shows no list, only the grey text", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    typedEnd(input, "translate3");
    expect(row.find("ac-list")).toEqual([]);
    expect(auto.open()).toBe(false);
    expect(auto.marked()).toBe(true);
    expect(ghost(row)).toBe("d(10px, 10px, 10px)");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  test("→ and end take the one marked at the end, its arguments selected, and the field stays", () => {
    for (const name of ["ArrowRight", "End"]) {
      const { row, input } = field();
      const selected = selects(input);
      const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
      typedEnd(input, "tran");
      expect(key(input, auto, name)).toEqual({ mine: true, prevented: true });
      expect(input.value).toBe("translate(10px, 10px)");
      expect(selected()).toEqual([10, 20]);
      expect(auto.open()).toBe(false);
      expect(ghost(row)).toBeNull();
    }
  });

  test("→ with the caret short of the end closes the list and moves the caret", () => {
    const { input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    typedEnd(input, "tran");
    Reflect.set(input, "selectionStart", 1);
    Reflect.set(input, "selectionEnd", 1);
    expect(key(input, auto, "ArrowRight")).toEqual({ mine: false, prevented: false });
    expect(auto.open()).toBe(false);
    expect(input.value).toBe("tran");
  });

  test("( after a function's whole name takes it, its arguments selected; after part of one it is typed", () => {
    const { input } = field();
    const selected = selects(input);
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    typedEnd(input, "tran");
    expect(key(input, auto, "(")).toEqual({ mine: false, prevented: false });
    typedEnd(input, "translate");
    expect(key(input, auto, "(")).toEqual({ mine: true, prevented: true });
    expect(input.value).toBe("translate(10px, 10px)");
    expect(selected()).toEqual([10, 20]);
  });

  test("Tab and ↩ take the function with its arguments, and url() leaves the caret between its parens", () => {
    const { input } = field();
    const selected = selects(input);
    const auto = autocomplete(input as unknown as HTMLInputElement, () => valueSuggestions("background-image", world()), "value");
    typedEnd(input, "ur");
    expect(key(input, auto, "Tab").mine).toBe(false);
    expect(input.value).toBe("url()");
    expect(selected()).toEqual([4, 4]);
    typedEnd(input, "linear");
    key(input, auto, "Enter");
    expect(input.value).toBe("linear-gradient(45deg, black, transparent)");
    expect(selected()).toEqual([16, 41]);
  });

  test("a ) typed before the ) of a function taken steps over it", () => {
    const { input } = field();
    const selected = selects(input);
    const auto = autocomplete(input as unknown as HTMLInputElement, () => valueSuggestions("background-image", world()), "value");
    typedEnd(input, "url");
    key(input, auto, "ArrowRight");
    expect(selected()).toEqual([4, 4]);
    expect(key(input, auto, ")")).toEqual({ mine: true, prevented: true });
    expect(selected()).toEqual([5, 5]);
    expect(input.value).toBe("url()");
    // That ( is spent: a second ) there is typed.
    Reflect.set(input, "selectionStart", 4);
    Reflect.set(input, "selectionEnd", 4);
    expect(key(input, auto, ")").mine).toBe(false);
  });

  test("the caret moved off the end closes the list, the grey text and the preview, by a key or a click", () => {
    for (const name of ["ArrowLeft", "Home", "PageUp"]) {
      const { row, input } = field();
      const shown: string[] = [];
      const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value", (text) => shown.push(text));
      typedEnd(input, "tran");
      expect(key(input, auto, name)).toEqual({ mine: false, prevented: false });
      expect(auto.open()).toBe(false);
      expect(ghost(row)).toBeNull();
      expect(shown.at(-1)).toBe("tran");
    }
    for (const type of ["selectionchange", "click"]) {
      const { row, input } = field();
      const shown: string[] = [];
      const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value", (text) => shown.push(text));
      typedEnd(input, "tran");
      // Its own news of the caret where typing left it closes nothing.
      input.fire(type);
      expect(auto.open()).toBe(true);
      Reflect.set(input, "selectionStart", 2);
      Reflect.set(input, "selectionEnd", 2);
      input.fire(type);
      expect(auto.open()).toBe(false);
      expect(ghost(row)).toBeNull();
      expect(shown.at(-1)).toBe("tran");
    }
  });

  test("with the grey text alone, ↓ takes it only with the caret at the end", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    typedEnd(input, "translate3");
    expect(ghost(row)).toBe("d(10px, 10px, 10px)");
    Reflect.set(input, "selectionStart", 3);
    Reflect.set(input, "selectionEnd", 3);
    expect(key(input, auto, "ArrowDown").mine).toBe(true);
    expect(input.value).toBe("translate3");
  });

  test("right after var( the first custom property is marked, with its grey text; after a comma, the fallback gets the property's values", () => {
    const { row, input } = field();
    const shown: string[] = [];
    autocomplete(input as unknown as HTMLInputElement, (inside) => valueSuggestions("color", world(), inside), "value", (text) => shown.push(text));
    typedEnd(input, "var(");
    expect(options(row)).toEqual(["--brand", "--gap"]);
    expect(row.find("ac-item")[0]?.getAttribute("aria-selected")).toBe("true");
    expect(ghost(row)).toBe("--brand)");
    expect(shown.at(-1)).toBe("var(--brand)");
    // The fallback is quiet until a word starts, then gets the color's values, no custom property.
    typedEnd(input, "var(--brand, ");
    expect(options(row)).toEqual([]);
    typedEnd(input, "var(--brand, re");
    expect(options(row)).toContain("red");
    expect(options(row).some((one) => one.startsWith("--"))).toBe(false);
  });

  test("a single match that is not marked shows in the list", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["#fff", "red"], "value");
    typedEnd(input, "#f");
    expect(options(row)).toEqual(["#fff"]);
    expect(auto.open()).toBe(true);
    expect(auto.marked()).toBe(false);
    expect(ghost(row)).toBeNull();
  });

  test("the grey text steps back over the room a field of under three characters leaves", () => {
    const { row, input } = field();
    autocomplete(input as unknown as HTMLInputElement, () => ["block", "blue"], "value");
    const margin = () => (row.find("ac-ghost")[0] as FakeNode | undefined)?.style.marginLeft;
    typedEnd(input, "b");
    expect(margin()).toBe("-2ch");
    typedEnd(input, "bl");
    expect(margin()).toBe("-1ch");
    typedEnd(input, "blo");
    expect(margin()).toBe("-1ch");
  });

  test("with the grey text alone, ↓ takes it and ↑ drops it", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    typedEnd(input, "translate3");
    expect(key(input, auto, "ArrowUp").mine).toBe(false);
    expect(ghost(row)).toBeNull();
    expect(auto.marked()).toBe(false);
    typedEnd(input, "translate3");
    expect(key(input, auto, "ArrowDown")).toEqual({ mine: true, prevented: true });
    expect(input.value).toBe("translate3d(10px, 10px, 10px)");
  });

  test("the page is shown the value with the one marked taken, and what is typed once the list closes", () => {
    const { input } = field();
    const shown: string[] = [];
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value", (text) => shown.push(text));
    typedEnd(input, "tran");
    expect(shown.at(-1)).toBe("translate(10px, 10px)");
    key(input, auto, "ArrowDown");
    expect(shown.at(-1)).toBe("translate3d(10px, 10px, 10px)");
    key(input, auto, "Escape");
    expect(shown.at(-1)).toBe("tran");
  });

  test("an empty value shows its list with none marked and no grey text, until ↓", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    input.fire("focus");
    expect(options(row).slice(0, 3)).toEqual(["matrix", "matrix3d", "none"]);
    expect(auto.marked()).toBe(false);
    expect(ghost(row)).toBeNull();
    key(input, auto, "ArrowDown");
    expect(row.find("ac-item")[0]?.getAttribute("aria-selected")).toBe("true");
    expect(ghost(row)).toBe("matrix(1, 0, 0, 1, 0, 0)");
  });

  test("⌃space opens the list for an empty word, and a word in capitals gets capitals with no preset", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    typedEnd(input, "1px ");
    expect(auto.open()).toBe(false);
    const event = input.fire("keydown", { key: " ", ctrlKey: true });
    expect(auto.key(event as unknown as KeyboardEvent)).toBe(true);
    expect(auto.open()).toBe(true);
    typedEnd(input, "TRANSL");
    expect(options(row)).toEqual(["TRANSLATE", "TRANSLATE3D", "TRANSLATEX", "TRANSLATEY", "TRANSLATEZ"]);
    expect(ghost(row)).toBe("ATE");
    key(input, auto, "Enter");
    expect(input.value).toBe("TRANSLATE");
    typedEnd(input, "!i");
    expect(ghost(row)).toBe("mportant");
  });

  test("a function whose parens are typed already is taken by its name, its arguments kept", () => {
    const { input } = field();
    const selected = selects(input);
    const auto = autocomplete(input as unknown as HTMLInputElement, transform, "value");
    input.value = "tra(1px)";
    Reflect.set(input, "selectionStart", 3);
    Reflect.set(input, "selectionEnd", 3);
    input.fire("input");
    key(input, auto, "Enter");
    expect(input.value).toBe("translate(1px)");
    expect(selected()).toEqual([10, 10]);
  });

  test("Tab takes the first, and a value keeps the words around its own", () => {
    const { input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["solid", "dashed"], "value");
    typed(input, "1px so");
    key(input, auto, "Tab");
    expect(input.value).toBe("1px solid");
  });

  test("a value selected whole, as the field opens with it, is what a suggestion replaces", () => {
    const { input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["auto", "none"], "value");
    input.value = "1px solid red";
    Reflect.set(input, "selectionStart", 0);
    Reflect.set(input, "selectionEnd", input.value.length);
    key(input, auto, "ArrowDown");
    expect(auto.open()).toBe(true);
    key(input, auto, "Enter");
    expect(input.value).toBe("auto");
  });

  test("⇧Tab closes the list and still moves the focus, as the field's own", () => {
    const { input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["solid", "dashed"], "value");
    typed(input, "so");
    expect(key(input, auto, "Tab", true)).toEqual({ mine: false, prevented: false });
    expect(auto.open()).toBe(false);
    expect(input.value).toBe("so");
  });

  test("an empty field shows the whole list as it gets the focus, a filled one does not, and blur closes it", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["padding", "margin"], "name");
    input.fire("focus");
    expect(options(row)).toEqual(["padding", "margin"]);
    input.fire("blur");
    expect(auto.open()).toBe(false);
    input.value = "pad";
    input.fire("focus");
    expect(auto.open()).toBe(false);
  });

  test("a field with nothing to suggest shows nothing as it gets the focus", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => [], "value");
    input.fire("focus");
    expect(auto.open()).toBe(false);
    expect(row.find("ac-list")).toEqual([]);
  });

  test("↩ in an empty field takes from the list only once it was moved in, and typing still filters", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["padding", "margin"], "name");
    input.fire("focus");
    expect(auto.open()).toBe(true);
    expect(key(input, auto, "Enter").mine).toBe(false);
    expect(input.value).toBe("");
    input.fire("focus");
    key(input, auto, "ArrowDown");
    key(input, auto, "ArrowDown");
    key(input, auto, "Enter");
    expect(input.value).toBe("margin");
    input.value = "";
    input.fire("focus");
    typed(input, "ma");
    expect(options(row)).toEqual([]);
    expect(row.find("ac-ghost")[0]?.textContent).toBe("rgin");
    key(input, auto, "Tab");
    expect(input.value).toBe("margin");
  });

  test("a click on one takes it, and the escape the panel heard first closes the list alone", () => {
    const { row, input } = field();
    const auto = autocomplete(input as unknown as HTMLInputElement, () => ["red", "rebeccapurple"], "value");
    typed(input, "re");
    const [list] = row.find("ac-list");
    // A press on the list, its scrollbar too, leaves the focus in the field.
    expect(list?.fire("mousedown", { target: list }).prevented).toBe(true);
    list?.fire("click", { target: list });
    expect(auto.open()).toBe(true);
    list?.fire("click", { target: row.find("ac-item")[1] });
    expect(input.value).toBe("rebeccapurple");
    expect(input.focused).toBe(true);
    typed(input, "re");
    expect(auto.dismiss()).toBe(true);
    expect(auto.dismiss()).toBe(false);
    // The same escape reaches the field after the panel: the field leaves it alone.
    expect(key(input, auto, "Escape").mine).toBe(true);
    expect(key(input, auto, "Escape").mine).toBe(false);
  });
});

describe("the editor's fields with their suggestions", () => {
  let log: EditLog;
  const GLOBALS = ["document", "window", "CSS"] as const;
  const saved = GLOBALS.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));

  beforeEach(() => {
    jest.useFakeTimers();
    log = createEditLog();
    Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (tag: string) => new FakeNode(tag) } });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: Object.assign(new EventTarget(), { setTimeout: (run: () => void, delay: number) => setTimeout(run, delay) }),
    });
    Object.defineProperty(globalThis, "CSS", { configurable: true, value: { supports } });
  });

  afterEach(() => {
    jest.useRealTimers();
    GLOBALS.forEach((name, index) => {
      const descriptor = saved[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  });

  test("Tab in the name takes the one marked and goes on to the value, whose list follows the name", () => {
    const element = {
      tagName: "DIV",
      getAttribute: () => null,
      ownerDocument: {
        documentElement: {},
        styleSheets: [{ cssRules: [{ style: Object.assign(["--brand"], { length: 1 }) }] }],
        defaultView: { CSS: { supports }, getComputedStyle: () => computed() },
      },
    } as unknown as Element;
    const node = new FakeNode("div");
    node.root = true;
    const style = new Block("color: red;") as Block & CSSStyleDeclaration;
    const editor = createCssEditor({ log, node: node as unknown as HTMLElement, locate: async () => null, settled: () => undefined });
    node.append(fake(editor.addLine({ style, element })));
    node.find("css-add")[0]?.fire("click");
    const [name, value] = node.find("css-edit");
    if (!name || !value) throw new Error("no fields");
    name.value = "disp";
    name.fire("input");
    // One match alone: the grey text, no list.
    expect(node.find("ac-item")).toEqual([]);
    expect(node.find("ac-ghost")[0]?.textContent).toBe("lay");
    name.fire("keydown", { key: "Tab" });
    expect(name.value).toBe("display");
    expect(value.focused).toBe(true);
    value.fire("focus");
    value.value = "f";
    Reflect.set(value, "selectionStart", 1);
    value.fire("input");
    expect(node.find("ac-ghost")[0]?.textContent).toBe("lex");
    value.fire("keydown", { key: "Enter" });
    expect(log.list()).toMatchObject([{ kind: "css-add", property: "display", after: "flex" }]);
    expect(node.find("ac-list")).toEqual([]);
    editor.destroy();
  });

  test("down opens the value's list where it holds no number, and steps the number where it does", () => {
    const element = {
      tagName: "DIV",
      getAttribute: () => null,
      ownerDocument: { documentElement: {}, styleSheets: [], defaultView: { CSS: { supports }, getComputedStyle: () => computed() } },
    } as unknown as Element;
    const node = new FakeNode("div");
    node.root = true;
    const style = new Block("") as Block & CSSStyleDeclaration;
    const editor = createCssEditor({ log, node: node as unknown as HTMLElement, locate: async () => null, settled: () => undefined });
    node.append(fake(editor.addLine({ style, element })));
    node.find("css-add")[0]?.fire("click");
    const [name, value] = node.find("css-edit");
    if (!name || !value) throw new Error("no fields");
    name.value = "display";
    name.fire("keydown", { key: "Enter" });
    value.value = "n";
    value.fire("keydown", { key: "ArrowDown" });
    expect(node.find("ac-item").map((one) => one.textContent)).toEqual(["none", "contents", "inline", "inherit", "initial", "unset"]);
    // With the list open, the arrows are the list's.
    value.fire("keydown", { key: "ArrowUp" });
    expect(value.value).toBe("n");
    value.fire("keydown", { key: "Escape" });
    editor.destroy();
    node.find("css-add")[0]?.fire("click");
    const [width, size] = node.find("css-edit");
    if (!width || !size) throw new Error("no fields");
    width.value = "padding";
    width.fire("keydown", { key: "Enter" });
    size.value = "4px";
    size.fire("keydown", { key: "ArrowDown" });
    expect(size.value).toBe("3px");
    expect(node.find("ac-list")).toEqual([]);
    expect(style.getPropertyValue("padding")).toBe("3px");
    editor.destroy();
  });

  test("a function taken shows on the page while marked, goes in with its arguments selected for the arrows to step, and ; adds it", () => {
    const element = {
      tagName: "DIV",
      getAttribute: () => null,
      ownerDocument: { documentElement: {}, styleSheets: [], defaultView: { CSS: { supports }, getComputedStyle: () => computed() } },
    } as unknown as Element;
    const node = new FakeNode("div");
    node.root = true;
    const style = new Block("") as Block & CSSStyleDeclaration;
    const editor = createCssEditor({ log, node: node as unknown as HTMLElement, locate: async () => null, settled: () => undefined });
    node.append(fake(editor.addLine({ style, element })));
    node.find("css-add")[0]?.fire("click");
    const [name, value] = node.find("css-edit");
    if (!name || !value) throw new Error("no fields");
    Reflect.set(value, "setSelectionRange", (start: number, end: number) => {
      Reflect.set(value, "selectionStart", start);
      Reflect.set(value, "selectionEnd", end);
    });
    name.value = "transform";
    name.fire("keydown", { key: "Enter" });
    value.fire("focus");
    // Backspace in the empty value goes back to the name.
    Reflect.set(value, "selectionStart", 0);
    Reflect.set(value, "selectionEnd", 0);
    expect(value.fire("keydown", { key: "Backspace" }).prevented).toBe(true);
    expect(name.focused).toBe(true);
    value.value = "tran";
    Reflect.set(value, "selectionStart", 4);
    Reflect.set(value, "selectionEnd", 4);
    value.fire("input");
    expect(style.getPropertyValue("transform")).toBe("translate(10px, 10px)");
    value.fire("keydown", { key: "ArrowDown" });
    expect(style.getPropertyValue("transform")).toBe("translate3d(10px, 10px, 10px)");
    value.fire("keydown", { key: "ArrowUp" });
    value.fire("keydown", { key: "ArrowRight" });
    expect(value.value).toBe("translate(10px, 10px)");
    expect([Reflect.get(value, "selectionStart"), Reflect.get(value, "selectionEnd")]).toEqual([10, 20]);
    value.fire("keydown", { key: "ArrowUp", shiftKey: true });
    expect(value.value).toBe("translate(20px, 10px)");
    expect(style.getPropertyValue("transform")).toBe("translate(20px, 10px)");
    // Inside the parens a ; is the value's own; at its end it adds the property.
    Reflect.set(value, "selectionStart", 12);
    Reflect.set(value, "selectionEnd", 12);
    expect(value.fire("keydown", { key: ";" }).prevented).toBe(false);
    Reflect.set(value, "selectionStart", value.value.length);
    Reflect.set(value, "selectionEnd", value.value.length);
    expect(value.fire("keydown", { key: ";" }).prevented).toBe(true);
    expect(log.list()).toMatchObject([{ kind: "css-add", property: "transform", after: "translate(20px, 10px)" }]);
    editor.destroy();
  });
});
