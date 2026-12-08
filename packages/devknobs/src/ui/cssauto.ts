/**
 * The suggestions of the styles view's fields, as the browsers' tools have
 * them: under a property's name, every property the browser knows and the
 * custom properties the page sets; under a value, the keywords and the
 * functions the browser takes for that property, named colors where it takes
 * a color, `var()` of each custom property, and the global keywords; inside a
 * function's parens, `var()` of each custom property, and named colors where
 * the function takes a color. What the browser knows is asked of it, never
 * listed here: the names come from a style's own keys, and a keyword or a
 * function shows only where `CSS.supports` takes it. A function shows as
 * `translate()`, and taken it leaves the caret between its parens. The list
 * opens as the field is typed in, filtered by what was typed, its start
 * first, and whole as an empty field gets the focus. It opens under the
 * field, or over it where the room under it that shows is too short, and is
 * never taller than the room on its side:
 *
 *   ↑ ↓      mark one in the list     ↩ Tab   take the one marked, then the field goes on
 *   esc      close the list           click   take it, the field stays open
 *
 * None is marked as the list opens. With none marked, ↩ and Tab take the
 * first only where it completes the word typed: a number, a `#` color or an
 * empty field keeps what was typed. ↩ in an empty field takes from the list
 * only once it was moved in.
 *
 * To use it:
 *
 *   const auto = autocomplete(input, (inside) => valueSuggestions("display", browserCss(element), inside), "value");
 *   if (auto.key(event)) return; auto.close();
 */

import { el } from "./dom";

/** The keywords every property takes. */
export const GLOBAL_KEYWORDS = ["inherit", "initial", "unset", "revert", "revert-layer"];

/** Keywords that properties take, each shown only where the browser takes it for the property. */
export const KEYWORDS = (
  "auto none normal 0 100% block inline inline-block flex inline-flex grid inline-grid contents flow-root table " +
  "table-row table-cell list-item static relative absolute fixed sticky visible hidden clip scroll row row-reverse " +
  "column column-reverse wrap nowrap wrap-reverse start end center flex-start flex-end self-start self-end left right " +
  "top bottom middle space-between space-around space-evenly stretch baseline justify uppercase lowercase capitalize " +
  "underline overline line-through italic oblique bold bolder lighter pre pre-wrap pre-line break-spaces break-all " +
  "keep-all break-word anywhere pointer default text move grab grabbing not-allowed wait help crosshair solid dashed " +
  "dotted double groove ridge inset outset border-box content-box padding-box cover contain fill scale-down repeat " +
  "no-repeat repeat-x repeat-y round ease ease-in ease-out ease-in-out linear step-start step-end infinite alternate " +
  "reverse forwards backwards both running paused fit-content min-content max-content sub super text-top text-bottom " +
  "collapse separate ltr rtl horizontal-tb vertical-rl vertical-lr isolate multiply screen overlay darken lighten " +
  "difference exclusion disc circle square decimal outside inside ellipsis dense smooth thin medium thick small large " +
  "x-small x-large smaller larger light dark all manual"
).split(" ");

/** Words for properties that take a name of the page's own, where the browser takes any word. */
export const NAMED_KEYWORDS: Record<string, string[]> = {
  "font-family": ["system-ui", "sans-serif", "serif", "monospace", "ui-monospace", "ui-sans-serif", "ui-serif", "cursive", "fantasy"],
  "transition-property": ["all", "none", "opacity", "transform", "color", "background-color"],
  "will-change": ["auto", "transform", "opacity", "scroll-position", "contents"],
  "animation-name": ["none"],
  "grid-area": ["auto"],
  "grid-template-areas": ["none"],
  "counter-reset": ["none"],
  "counter-increment": ["none"],
  "view-transition-name": ["none"],
  "container-name": ["none"],
  "list-style-type": ["none", "disc", "circle", "square", "decimal"],
};

/** The colors css names, for a property that takes a color. */
export const NAMED_COLORS = (
  "currentcolor transparent aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue " +
  "blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue " +
  "darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid " +
  "darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink " +
  "deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold " +
  "goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush " +
  "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey " +
  "lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime " +
  "limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen " +
  "mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin " +
  "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise " +
  "palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue " +
  "saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow " +
  "springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
).split(" ");

/**
 * The functions values take, each with an argument the browser takes, so
 * `CSS.supports` can say which properties take it. A function shows as its
 * name and empty parens. `var()` is not here: each custom property is a
 * suggestion of its own.
 */
export const FUNCTIONS = [
  "translate(0)",
  "translateX(0)",
  "translateY(0)",
  "translateZ(0)",
  "translate3d(0,0,0)",
  "rotate(0deg)",
  "rotateX(0deg)",
  "rotateY(0deg)",
  "rotateZ(0deg)",
  "rotate3d(0,0,1,0deg)",
  "scale(1)",
  "scaleX(1)",
  "scaleY(1)",
  "scaleZ(1)",
  "scale3d(1,1,1)",
  "skew(0deg)",
  "skewX(0deg)",
  "skewY(0deg)",
  "matrix(1,0,0,1,0,0)",
  "matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)",
  "perspective(0)",
  "calc(1px)",
  "min(1px)",
  "max(1px)",
  "clamp(1px,1px,1px)",
  "round(1px,1px)",
  "mod(1px,1px)",
  "rem(1px,1px)",
  "abs(1px)",
  "calc-size(auto,size)",
  "anchor(--a top)",
  "anchor-size(width)",
  "env(safe-area-inset-top)",
  "rgb(0 0 0)",
  "rgba(0,0,0,0)",
  "hsl(0 0% 0%)",
  "hsla(0,0%,0%,0)",
  "hwb(0 0% 0%)",
  "lab(0 0 0)",
  "lch(0 0 0)",
  "oklab(0 0 0)",
  "oklch(0 0 0)",
  "color(srgb 0 0 0)",
  "color-mix(in srgb, red, blue)",
  "light-dark(red, blue)",
  "linear-gradient(red, blue)",
  "radial-gradient(red, blue)",
  "conic-gradient(red, blue)",
  "repeating-linear-gradient(red, blue 1px)",
  "repeating-radial-gradient(red, blue 1px)",
  "repeating-conic-gradient(red, blue 1deg)",
  "url(a)",
  "image-set(url(a) 1x)",
  "blur(0)",
  "brightness(1)",
  "contrast(1)",
  "drop-shadow(0 0 0 red)",
  "grayscale(0)",
  "hue-rotate(0deg)",
  "invert(0)",
  "opacity(1)",
  "saturate(1)",
  "sepia(0)",
  "cubic-bezier(0,0,1,1)",
  "steps(1)",
  "linear(0, 1)",
  "repeat(1, 1fr)",
  "minmax(0, 1fr)",
  "fit-content(1px)",
  "attr(a)",
  "counter(a)",
  "counters(a, '.')",
  "symbols(cyclic '*')",
  "inset(0)",
  "circle(1px)",
  "ellipse(1px 1px)",
  "polygon(0 0)",
  "path('M0 0')",
  "rect(0 0 0 0)",
  "xywh(0 0 1px 1px)",
  "scroll()",
  "view()",
];

/** The functions whose arguments take a color, where the named colors are suggested inside the parens. */
const COLOR_ARGUMENTS = new Set([
  "color-mix",
  "light-dark",
  "drop-shadow",
  "linear-gradient",
  "radial-gradient",
  "conic-gradient",
  "repeating-linear-gradient",
  "repeating-radial-gradient",
  "repeating-conic-gradient",
]);

/** The most suggestions a list shows. */
export const MOST = 50;

/** What the suggestions are drawn from: the browser's word on a value, the properties it knows, the page's custom properties. */
export interface CssWorld {
  supports(property: string, value: string): boolean;
  /** Every property the browser knows, as css writes it. */
  properties(): string[];
  /** The custom properties the page sets, as `--name`. */
  customs(): string[];
}

/** A key of a style object as css writes it: `backgroundColor` as `background-color`, `webkitMask` as `-webkit-mask`. */
export function cssName(key: string): string {
  if (key.includes("-")) return key;
  const dashed = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  return /^(webkit|moz|ms)-/.test(dashed) ? `-${dashed}` : dashed;
}

/**
 * The properties a style object names: its keys and the longhands it lists,
 * those the browser takes, the prefixed ones last. Method names and the
 * like are not properties, and the browser refuses them.
 */
export function propertyNames(style: object, supports: CssWorld["supports"]): string[] {
  const found = new Set<string>();
  // Its keys, own and inherited: a for-in walks them all.
  for (const key in style) if (!/^\d/.test(key)) found.add(cssName(key));
  const listed: unknown = Reflect.get(style, "length");
  for (let at = 0; typeof listed === "number" && at < listed; at++) {
    const name: unknown = Reflect.get(style, at);
    if (typeof name === "string" && !name.startsWith("--")) found.add(name);
  }
  const names = [...found].filter((name) => !name.startsWith("--") && supports(name, "inherit"));
  const plain = names.filter((name) => !name.startsWith("-")).sort();
  return [...plain, ...names.filter((name) => name.startsWith("-")).sort()];
}

/** A rule that holds declarations, or rules of its own. */
interface RuleLike {
  style?: { length: number; [at: number]: string };
  cssRules?: ArrayLike<RuleLike>;
}

/** The most rules a walk for custom properties reads, so a huge stylesheet does not hold the field up. */
const RULES_READ = 5000;

/** The custom properties that rules set, read from the sheets the page may read, in the order found. */
export function customsIn(sheets: ArrayLike<{ cssRules?: ArrayLike<RuleLike> }>, more: readonly string[] = []): string[] {
  const found = new Set<string>(more.filter((name) => name.startsWith("--")));
  let read = 0;
  const walk = (rules: ArrayLike<RuleLike> | undefined): void => {
    for (let at = 0; rules && at < rules.length && read < RULES_READ; at++) {
      const rule = rules[at];
      read++;
      const style = rule?.style;
      for (let one = 0; style && one < style.length; one++) {
        const name = style[one];
        if (name?.startsWith("--")) found.add(name);
      }
      walk(rule?.cssRules);
    }
  };
  for (let at = 0; at < sheets.length; at++) {
    try {
      walk(sheets[at]?.cssRules);
    } catch {
      // A sheet from another origin: the browser does not let the page read it.
    }
  }
  return [...found];
}

/** What an element's window knows of css, asked as the field opens, or nothing where it cannot be asked. */
export function browserCss(element: Element): CssWorld {
  const view = element.ownerDocument?.defaultView ?? null;
  const css = view?.CSS ?? null;
  const supports = (property: string, value: string): boolean => {
    try {
      return css !== null && css.supports(property, value);
    } catch {
      return false;
    }
  };
  /** Read once for each field. */
  let customs: string[] | null = null;
  return {
    supports,
    properties() {
      try {
        const doc = element.ownerDocument;
        const cached = KNOWN.get(doc);
        if (cached) return cached;
        const names = view ? propertyNames(view.getComputedStyle(doc.documentElement), supports) : [];
        KNOWN.set(doc, names);
        return names;
      } catch {
        return [];
      }
    },
    customs() {
      if (customs) return customs;
      try {
        const computed = view?.getComputedStyle(element);
        const seen: string[] = [];
        for (let at = 0; computed && at < computed.length; at++) seen.push(computed[at] ?? "");
        customs = customsIn(element.ownerDocument.styleSheets as unknown as ArrayLike<{ cssRules?: ArrayLike<RuleLike> }>, seen);
      } catch {
        customs = [];
      }
      return customs;
    },
  };
}

/** The properties each document's browser knows, read once. */
const KNOWN = new WeakMap<Document, string[]>();

/** A property's names, the custom properties of the page after the browser's. */
export function nameSuggestions(world: CssWorld): string[] {
  return [...world.properties(), ...world.customs()];
}

/** A word no property takes as a keyword: where the browser takes it, the property takes any word, a name of the page's own. */
const ANY_WORD = "devknobs-any-word";

/**
 * What a property's value may be: its keywords and functions, in one
 * alphabetical run, named colors where it takes a color, `var()` of each
 * custom property, and the global keywords. Inside the parens of a function,
 * `inside` names it (empty for bare parens): then `var()` of each custom
 * property, with the named colors where the function takes a color, and no
 * more, as a function's own grammar is not known here. None for a property
 * the browser does not know.
 */
export function valueSuggestions(property: string, world: CssWorld, inside: string | null = null): string[] {
  const name = property.trim().toLowerCase();
  const vars = world.customs().map((custom) => `var(${custom})`);
  const custom = name.startsWith("--");
  if (!custom && !world.supports(name, "inherit")) return [];
  if (inside !== null) return [...vars, ...(COLOR_ARGUMENTS.has(inside) ? NAMED_COLORS : [])];
  if (custom) return [...vars, ...GLOBAL_KEYWORDS];
  const anyWord = world.supports(name, ANY_WORD);
  const own = NAMED_KEYWORDS[name] ?? [];
  const words = anyWord ? own : [...new Set([...KEYWORDS, ...own])].filter((word) => world.supports(name, word));
  const functions = FUNCTIONS.filter((sample) => world.supports(name, sample)).map((sample) => `${sample.slice(0, sample.indexOf("("))}()`);
  const keywords = anyWord ? [...words, ...functions] : [...words, ...functions].sort();
  const colors = !anyWord && world.supports(name, "red") ? NAMED_COLORS : [];
  return [...new Set([...keywords, ...colors, ...vars, ...GLOBAL_KEYWORDS])];
}

/**
 * The function whose parens hold the caret's word, which starts at `start`,
 * lowercased: `translate` in `translate(1px, |`, empty for bare parens, null
 * outside of any.
 */
export function enclosing(text: string, start: number): string | null {
  let depth = 0;
  for (let at = start - 1; at >= 0; at--) {
    const char = text[at];
    if (char === ")") depth++;
    else if (char === "(") {
      if (depth === 0) return (/[\w-]*$/.exec(text.slice(0, at))?.[0] ?? "").toLowerCase();
      depth--;
    }
  }
  return null;
}

/** A span of the window from top to bottom, in its pixels. */
export interface Span {
  top: number;
  bottom: number;
}

/**
 * Where the list goes beside a field, as the browsers' tools place theirs:
 * under it where its `natural` height fits in the `room` that shows, over it
 * where it fits there and not under, and else under it while the room there
 * holds `least`, or as much of the list as is natural, and over it where the
 * room there is larger. It is as tall as the room on its side lets it be.
 * `top` is in the spans' pixels.
 */
export function listPlace(field: Span, room: Span, natural: number, least: number): { top: number; height: number; above: boolean } {
  const below = Math.max(0, room.bottom - field.bottom);
  const over = Math.max(0, field.top - room.top);
  const above = natural > below && (natural <= over || (below < Math.min(natural, least) && over > below));
  const height = Math.min(natural, above ? over : below);
  return { top: above ? field.top - height : field.bottom, height, above };
}

/**
 * The suggestions for what was typed: those that start with it first, then
 * those that hold it, case aside, at most `MOST`. Nothing typed keeps them all.
 */
export function matching(items: readonly string[], typed: string, most = MOST): string[] {
  const word = typed.toLowerCase();
  const starts: string[] = [];
  const holds: string[] = [];
  for (const item of items) {
    const lower = item.toLowerCase();
    if (lower.startsWith(word)) starts.push(item);
    else if (word !== "" && lower.includes(word)) holds.push(item);
  }
  return word === "" ? starts : [...starts, ...holds].slice(0, most);
}

/** The word of a value the caret is in, which a suggestion takes the place of: after the last space, comma, slash or paren. */
export function wordAt(text: string, caret: number): { start: number; end: number; word: string } {
  let start = caret;
  while (start > 0 && !/[\s,/(]/.test(text[start - 1] ?? "")) start--;
  let end = caret;
  while (end < text.length && !/[\s,/()]/.test(text[end] ?? "")) end++;
  return { start, end, word: text.slice(start, caret) };
}

/**
 * Whether a suggestion completes the word typed, so ↩ with none marked may
 * take it: it starts with the word, case aside, past a `var(` of its own.
 * A number or a `#` color is a value of its own, never the start of a keyword.
 */
export function completes(word: string, suggestion: string): boolean {
  if (word === "" || /^(\d|\.|-\d|#)/.test(word)) return false;
  const typed = word.toLowerCase();
  const lower = suggestion.toLowerCase();
  return lower.startsWith(typed) || lower.startsWith(`var(${typed}`);
}

/** What a key does while the list is open: move the mark to `to`, close it, take the one marked, or nothing of the list's. */
export type ListKey = { act: "move"; to: number } | { act: "close" } | { act: "take" } | null;

/** What a key does to a list of `count`, marked at `at` (-1 for none), open or not. Down opens a closed one. */
export function listKey(event: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">, open: boolean, count: number, at: number): ListKey {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (!open) return event.key === "ArrowDown" && !event.shiftKey ? { act: "move", to: -1 } : null;
  if (event.key === "ArrowDown") return { act: "move", to: (at + 1) % count };
  if (event.key === "ArrowUp") return { act: "move", to: at <= 0 ? count - 1 : at - 1 };
  if (event.key === "Escape") return { act: "close" };
  if (event.key === "Enter") return { act: "take" };
  if (event.key === "Tab") return event.shiftKey ? { act: "close" } : { act: "take" };
  return null;
}

export interface Autocomplete {
  /** A key on the field. True where it was the list's own: the field leaves it alone. Enter and Tab take the one marked, else the first where it completes the word, and still go to the field. */
  key(event: KeyboardEvent): boolean;
  /** Whether the list shows. */
  open(): boolean;
  /** Close the list, and take it off the page. */
  close(): void;
  /**
   * Escape, as the panel hears it before the field: close the list where it
   * shows, and say so. The field then leaves that escape alone.
   */
  dismiss(): boolean;
}

/** How many lists were made, for their ids. */
let made = 0;

/**
 * Suggestions under a field: the whole of it for a name, the word at the
 * caret for a value. `items` is asked as the list opens, with the function
 * whose parens hold the word, as `enclosing` names it, or null outside of any.
 */
export function autocomplete(input: HTMLInputElement | HTMLTextAreaElement, items: (inside: string | null) => string[], kind: "name" | "value"): Autocomplete {
  const list = el("div", "ac-list");
  const id = `devknobs-ac-${++made}`;
  list.id = id;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", kind === "name" ? "properties" : "values");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", id);
  /** What `items` said for each function the word was inside, asked once a focus. */
  const all = new Map<string | null, string[]>();
  let shown: string[] = [];
  /** The suggestion marked, -1 for none. */
  let at = -1;
  let options: HTMLElement[] = [];
  /** The escape that closed the list from the panel, which the field is still to hear. */
  let ate = false;

  function place(): { start: number; end: number; word: string } {
    const text = input.value;
    if (kind === "name") return { start: 0, end: text.length, word: text.trim() };
    const from = input.selectionStart ?? text.length;
    const to = input.selectionEnd ?? from;
    // A selection, as the field opens with its value selected, is replaced whole, as typing would.
    if (to > from) return { start: from, end: to, word: "" };
    return wordAt(text, from);
  }

  function mark(to: number): void {
    at = to;
    options.forEach((option, index) => option.setAttribute("aria-selected", String(index === at)));
    const on = options[at];
    if (!on) {
      input.removeAttribute?.("aria-activedescendant");
      return;
    }
    input.setAttribute("aria-activedescendant", on.id);
    // Scrolled into sight inside the list alone, so the panel under it stays where it is.
    const top = on.offsetTop;
    const height = list.clientHeight;
    if (typeof top !== "number" || typeof height !== "number" || height <= 0) return;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + on.offsetHeight > list.scrollTop + height) list.scrollTop = top + on.offsetHeight - height;
  }

  function close(): void {
    shown = [];
    options = [];
    list.replaceChildren();
    list.remove();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute?.("aria-activedescendant");
  }

  function take(value: string): void {
    let { start, end } = place();
    const text = input.value;
    // `var(` typed already, and its `)`, are the suggestion's own.
    // Another function's `)` is not, as `translate(--g|)` takes `var(--gap)`.
    if (value.startsWith("var(") && text.slice(0, start).endsWith("var(")) {
      start -= 4;
      if (text[end] === ")") end++;
    }
    // A function goes in with its caret between its parens, or, where its parens are typed already, by its name alone.
    const call = value.endsWith("()");
    const typedParens = call && text[end] === "(";
    const put = typedParens ? value.slice(0, -2) : value;
    input.value = `${text.slice(0, start)}${put}${text.slice(end)}`;
    const caret = start + put.length + (typedParens ? 1 : call ? -1 : 0);
    input.setSelectionRange?.(caret, caret);
    close();
    // The field fits its width to what it holds.
    input.dispatchEvent?.(new Event("input"));
  }

  /** Open the list for what is typed now, or close it where nothing is left to suggest. */
  function update(): void {
    const { start, word } = place();
    const inside = kind === "value" ? enclosing(input.value, start) : null;
    let some = all.get(inside);
    if (!some) {
      some = items(inside);
      all.set(inside, some);
    }
    const found = matching(some, word);
    if (found.length === 0 || (found.length === 1 && found[0] === word)) {
      close();
      return;
    }
    shown = found;
    options = found.map((value, index) => {
      const option = el("div", "ac-item", value);
      option.id = `${id}-${index}`;
      option.setAttribute("role", "option");
      return option;
    });
    list.replaceChildren(...options);
    if (!list.parentNode) input.parentNode?.append(list);
    // Kept inside the field's row, where a long name would run past the panel.
    const room = (list.parentNode as HTMLElement | null)?.clientWidth;
    const left = input.offsetLeft ?? 0;
    list.style.left = `${typeof room === "number" && room > 0 ? Math.max(0, Math.min(left, room - (list.offsetWidth ?? 0))) : left}px`;
    list.style.top = `${(input.offsetTop ?? 0) + (input.offsetHeight ?? 0)}px`;
    list.style.maxHeight = "";
    fit();
    input.setAttribute("aria-expanded", "true");
    mark(-1);
  }

  /**
   * Keep the list in the part of the view that shows: the field is scrolled
   * into it first, out from under the changes at the view's foot, then the
   * list goes under or over the field, as `listPlace` says, as tall as the
   * room there lets it be. Its top is the field's own offset, moved by what
   * the window's pixels say, so it holds wherever the list's box sits.
   */
  function fit(): void {
    if (typeof input.getBoundingClientRect !== "function") return;
    const view = input.ownerDocument?.defaultView;
    const body = input.closest?.(".view-body") as HTMLElement | null;
    const roomOf = (): Span => {
      const screen = { top: 0, bottom: view?.innerHeight ?? Infinity };
      if (!body) return screen;
      const box = body.getBoundingClientRect();
      const foot = (body.querySelector(".changes") as HTMLElement | null)?.offsetHeight ?? 0;
      return { top: Math.max(box.top, screen.top), bottom: Math.min(box.bottom - foot, screen.bottom) };
    };
    let field = input.getBoundingClientRect();
    const room = roomOf();
    if (body && room.bottom - room.top >= field.height) {
      if (field.bottom > room.bottom) body.scrollTop += field.bottom - room.bottom;
      else if (field.top < room.top) body.scrollTop -= room.top - field.top;
      field = input.getBoundingClientRect();
    }
    // Six lines where the room has them, and the list's padding.
    const least = (options[0]?.offsetHeight || 18) * 6 + 4;
    const spot = listPlace(field, room, list.offsetHeight, least);
    list.style.maxHeight = `${spot.height}px`;
    list.style.top = `${input.offsetTop + spot.top - field.top}px`;
  }

  // A press on the list, an option or its scrollbar, leaves the focus in the field.
  list.addEventListener("mousedown", (event: Event) => event.preventDefault());
  list.addEventListener("click", (event: Event) => {
    const option = (event.target as Element | null)?.closest?.(".ac-item");
    const value = shown[options.indexOf(option as HTMLElement)];
    if (value === undefined) return;
    take(value);
    input.focus({ preventScroll: true });
  });

  input.addEventListener("input", (event: Event) => {
    // A suggestion taken says so too, and leaves the list closed.
    if (event.isTrusted === false && shown.length === 0) return;
    update();
  });
  input.addEventListener("blur", close);
  // What a value may be follows the name, which may have changed since.
  input.addEventListener("focus", () => {
    all.clear();
    // An empty field shows all it may take, with nothing typed.
    if (input.value !== "") return;
    update();
  });

  return {
    key(event) {
      if (event.isComposing) return false;
      if (event.key === "Escape" && ate) {
        ate = false;
        event.preventDefault();
        return true;
      }
      const what = listKey(event, shown.length > 0, shown.length, at);
      if (!what) return false;
      if (what.act === "take") {
        const { word } = place();
        const first = shown[0];
        const value = at >= 0 ? shown[at] : first !== undefined && completes(word, first) ? first : undefined;
        if (value !== undefined && value !== word) take(value);
        else close();
        return false;
      }
      // ⇧Tab closes the list and still moves the focus.
      if (event.key !== "Tab") event.preventDefault();
      if (what.act === "close") close();
      else if (shown.length === 0) {
        // Down opens the list for what is typed, the first marked.
        update();
        if (shown.length > 0) mark(0);
      } else mark(what.to);
      return what.act !== "close" || event.key === "Escape";
    },
    open: () => shown.length > 0,
    close,
    dismiss() {
      if (shown.length === 0) return false;
      close();
      ate = true;
      // The same keydown reaches the field at once, or never.
      setTimeout(() => {
        ate = false;
      }, 0);
      return true;
    },
  };
}
