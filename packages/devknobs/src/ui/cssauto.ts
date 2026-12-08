/**
 * The suggestions of the styles view's fields, as Chrome's DevTools has
 * them: under a property's name, every property the browser knows and the
 * custom properties the page sets; under a value, the keywords the browser
 * takes for that property, the functions DevTools suggests for it, named
 * colors where it takes a color, and the global keywords; inside `var(`, the
 * custom properties, each with its `)`; inside another function's parens,
 * named colors where the function takes a color. What the browser knows is
 * asked of it: the names come from a style's own keys, and a keyword shows
 * only where `CSS.supports` takes it. The functions and their default
 * arguments are DevTools' own (`cssdefaults.ts`): the list shows `translate`,
 * and the grey text after the caret, the value tried on the page and the one
 * taken are `translate(10px, 10px)`, its arguments selected once it goes in,
 * for the arrow keys to step.
 *
 * The list opens as the field is typed in, filtered by what was typed, its
 * start first, the first marked, and whole, none marked, as an empty field
 * gets the focus. A word that is the start of only one suggestion shows no
 * list, only the grey text. It opens under the field, or over it where the
 * room under it that shows is too short, and is never taller than the room
 * on its side:
 *
 *   ↑ ↓      mark one in the list        ↩ Tab   take the one marked, then the field goes on
 *   → end    take it, the field stays    (       take a function typed whole, the field stays
 *   esc      close the list              click   take it, the field stays open
 *   ⌃space   open the list
 *
 * A number or a `#` color is a value of its own: typed, it marks none.
 *
 * To use it:
 *
 *   const auto = autocomplete(input, (inside) => valueSuggestions("display", browserCss(element), inside), "value", (text) => trial.set(text));
 *   if (auto.key(event)) return; auto.close();
 */

import { FUNCTION_PRESETS, KEYWORD_PRESETS, LITERALS } from "./cssdefaults";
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
 * A suggestion: the word the list shows, the text it puts in the field, and
 * what of that text is selected once it went in, `start` to `end`, a caret
 * where the two are one.
 */
export interface Suggestion {
  title: string;
  text: string;
  start: number;
  end: number;
}

/**
 * A suggestion from DevTools' preset text, whose pipes mark what is selected
 * once it went in, as its `getValuePreset` reads them. Where it has no pipes,
 * the caret goes at its end, where DevTools would put it at the start.
 */
export function suggestion(title: string, raw = title): Suggestion {
  const text = raw.replace(/\|/g, "");
  const first = raw.indexOf("|");
  if (first < 0) return { title, text, start: text.length, end: text.length };
  const last = raw.lastIndexOf("|");
  return { title, text, start: first, end: first === last ? last : last - 1 };
}

/** What a word of the list puts in the field under a property: DevTools' preset for the two, as it names the property, else the word. */
export function presetFor(property: string, title: string): Suggestion {
  const call = Object.hasOwn(FUNCTION_PRESETS, title) ? FUNCTION_PRESETS[title] : undefined;
  if (call?.properties.includes(property)) return suggestion(title, call.raw);
  const word = Object.hasOwn(KEYWORD_PRESETS, property) ? KEYWORD_PRESETS[property]?.[title] : undefined;
  return suggestion(title, word ?? title);
}

/** The words of the list that have a preset under a property, as DevTools suggests them for it. */
function presetWords(property: string): string[] {
  const calls = Object.entries(FUNCTION_PRESETS).flatMap(([title, call]) => (call.properties.includes(property) ? [title] : []));
  const words = Object.hasOwn(KEYWORD_PRESETS, property) ? Object.keys(KEYWORD_PRESETS[property] ?? {}) : [];
  const literals = Object.hasOwn(LITERALS, property) ? (LITERALS[property] ?? []) : [];
  return [...calls, ...words, ...literals];
}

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

/** The fewest characters wide a field of the editor is, its text however short. */
export const LEAST_CH = 3;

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
 * What a property's value may be: its keywords and the functions DevTools
 * suggests for it, in one alphabetical run, named colors where it takes a
 * color, and the global keywords; for a custom property, the named colors
 * and the global keywords. Inside the parens of a function, `inside` names
 * it (empty for bare parens): inside `var(`, the custom properties, each
 * taken with the `)` that closes it; inside another, the named colors where
 * the function takes a color, and no more, as a function's own grammar is
 * not known here. None for a property the browser does not know.
 */
export function valueSuggestions(property: string, world: CssWorld, inside: string | null = null): Suggestion[] {
  const name = property.trim().toLowerCase();
  const custom = name.startsWith("--");
  if (!custom && !world.supports(name, "inherit")) return [];
  if (inside === "var") return world.customs().map((one) => ({ title: one, text: `${one})`, start: one.length + 1, end: one.length + 1 }));
  if (inside !== null) return (COLOR_ARGUMENTS.has(inside) ? NAMED_COLORS : []).map((one) => suggestion(one));
  if (custom) return [...NAMED_COLORS, ...GLOBAL_KEYWORDS].map((one) => suggestion(one));
  const anyWord = world.supports(name, ANY_WORD);
  const own = NAMED_KEYWORDS[name] ?? [];
  const words = anyWord ? own : [...new Set([...KEYWORDS, ...own])].filter((word) => world.supports(name, word));
  const all = [...new Set([...words, ...presetWords(name)])];
  const keywords = anyWord ? all : all.sort();
  const colors = !anyWord && world.supports(name, "red") ? NAMED_COLORS : [];
  return [...new Set([...keywords, ...colors, ...GLOBAL_KEYWORDS])].map((title) => presetFor(name, title));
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
 * The suggestions for what was typed: those whose word starts with it first,
 * then those that hold it, case aside, at most `MOST`. Nothing typed keeps
 * them all.
 */
export function matching<T extends string | Suggestion>(items: readonly T[], typed: string, most = MOST): T[] {
  const word = typed.toLowerCase();
  const starts: T[] = [];
  const holds: T[] = [];
  for (const item of items) {
    const lower = (typeof item === "string" ? item : item.title).toLowerCase();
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
 * Whether the first of the list is marked for the word typed, as DevTools
 * marks it: for any word but none, a number and a `#` color, which are
 * values of their own, never the start of a keyword.
 */
export function marks(word: string): boolean {
  return word !== "" && !/^(\d|\.|-\d|#)/.test(word);
}

/**
 * Whether a `;` typed at `caret` ends the value, as DevTools has it: only
 * outside of quotes and of any parens or brackets, as `url("a;b")` holds one.
 */
export function endsValue(text: string, caret: number): boolean {
  let quote = "";
  const open: string[] = [];
  for (let at = 0; at < caret; at++) {
    const char = text[at];
    if (char === "\\" && quote !== "") at++;
    else if (!quote && (char === '"' || char === "'")) quote = char;
    else if (char === "[") open.push("]");
    else if (char === "{") open.push("}");
    else if (char === "(") open.push(")");
    else if (quote === char) quote = "";
    else if (open.at(-1) === char && !quote) open.pop();
  }
  return !quote && open.length === 0;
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
  /** A key on the field. True where it was the list's own: the field leaves it alone. Enter and Tab take the one marked, and still go to the field. */
  key(event: KeyboardEvent): boolean;
  /** Whether the list shows: with only the grey text after the caret, it does not. */
  open(): boolean;
  /** Whether a suggestion is marked, in the list or as the grey text. */
  marked(): boolean;
  /** Take the suggestion marked, where one is. */
  take(): void;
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
 * `preview` is told what the field would hold with the suggestion marked
 * taken, each time that changes, for the page to show it.
 */
export function autocomplete(
  input: HTMLInputElement | HTMLTextAreaElement,
  items: (inside: string | null) => readonly (string | Suggestion)[],
  kind: "name" | "value",
  preview?: (text: string) => void,
): Autocomplete {
  const list = el("div", "ac-list");
  /** The rest of the suggestion marked, in grey after the caret. */
  const ghost = el("span", "ac-ghost");
  ghost.setAttribute("aria-hidden", "true");
  const id = `devknobs-ac-${++made}`;
  list.id = id;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", kind === "name" ? "properties" : "values");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", id);
  /** What `items` said for each function the word was inside, asked once a focus. */
  const all = new Map<string | null, Suggestion[]>();
  /** The suggestions for what is typed, in the list or, one alone, as the grey text only. */
  let shown: Suggestion[] = [];
  /** Whether the list of them shows. */
  let boxed = false;
  /** The suggestion marked, -1 for none. */
  let at = -1;
  let options: HTMLElement[] = [];
  /** The escape that closed the list from the panel, which the field is still to hear. */
  let ate = false;
  /** Where the `(` of suggestions taken stand, for a `)` typed before their `)` to step over it. */
  const parens = new Set<number>();
  /** The field's text and selection as the list last opened, to tell a caret moved from one moved by typing. */
  let seen: { value: string; from: number | null; to: number | null } | null = null;

  function caretAtEnd(): boolean {
    const from = input.selectionStart ?? input.value.length;
    return from === input.value.length && (input.selectionEnd ?? from) === from;
  }

  /** What the field holds with the suggestion marked taken. */
  function withMarked(): string {
    const one = shown[at];
    const text = input.value;
    if (!one) return text;
    const { start, end } = place();
    return `${text.slice(0, start)}${one.text}${text.slice(end)}`;
  }

  /** The rest of the suggestion marked after the caret, where the caret is at the end and what is typed starts it, as DevTools shows it. */
  function refreshGhost(): void {
    const one = shown[at];
    const text = input.value;
    const { start } = place();
    const typed = text.slice(start);
    const rest = one && caretAtEnd() && one.text.startsWith(typed) ? one.text.slice(typed.length) : "";
    if (rest === "") {
      ghost.remove();
      return;
    }
    ghost.textContent = rest;
    // The field is a character wider than its text, and at least `LEAST_CH`: the grey text steps back over that room.
    ghost.style.marginLeft = `-${Math.max(1, LEAST_CH - text.length)}ch`;
    if (!ghost.parentNode) input.after?.(ghost);
  }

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
    refreshGhost();
    preview?.(withMarked());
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

  /** Take the list off the page. */
  function hideList(): void {
    options = [];
    list.replaceChildren();
    list.remove();
    input.setAttribute("aria-expanded", "false");
  }

  /** Close the list and the grey text, and show the page what the field holds. */
  function close(): void {
    const had = shown.length > 0;
    shown = [];
    at = -1;
    boxed = false;
    hideList();
    ghost.remove();
    input.removeAttribute?.("aria-activedescendant");
    if (had) preview?.(input.value);
  }

  /**
   * Put a suggestion in for the word, and select what its preset says, as
   * `translate(10px, 10px)` goes in with `10px, 10px` selected.
   */
  function take(one: Suggestion): void {
    const spot = place();
    const { start } = spot;
    let { end } = spot;
    const text = input.value;
    // A custom property inside `var(` closes it: a `)` there already is its own.
    if (one.title.startsWith("--") && one.text.endsWith(")") && text[end] === ")") end++;
    // Where a function's parens are typed already, it goes in by its name alone, the caret after its `(`.
    const typedParens = text[end] === "(" && one.text.startsWith(`${one.title}(`);
    const put = typedParens ? one.title : one.text;
    input.value = `${text.slice(0, start)}${put}${text.slice(end)}`;
    if (typedParens) input.setSelectionRange?.(start + put.length + 1, start + put.length + 1);
    else {
      for (let index = put.indexOf("("); index >= 0; index = put.indexOf("(", index + 1)) parens.add(start + index);
      input.setSelectionRange?.(start + one.start, start + one.end);
    }
    close();
    // The field fits its width to what it holds.
    input.dispatchEvent?.(new Event("input"));
  }

  /**
   * A `)` typed right before a `)` that closes the `(` of a suggestion taken
   * steps over it, as DevTools does, so the parens stay one pair. Says
   * whether it did.
   */
  function stepOver(): boolean {
    const text = input.value;
    const caret = input.selectionStart ?? text.length;
    if (text[caret] !== ")" || (input.selectionEnd ?? caret) !== caret) return false;
    let depth = 0;
    for (let index = caret - 1; index >= 0; index--) {
      if (text[index] === ")") depth++;
      else if (text[index] === "(" && depth-- === 0) {
        if (!parens.delete(index)) return false;
        input.setSelectionRange?.(caret + 1, caret + 1);
        return true;
      }
    }
    return false;
  }

  /**
   * Open the list for what is typed now, or close it where nothing is left to
   * suggest. As DevTools does, an empty word after the start of a value asks
   * for none, unless `force`, or inside `var(`.
   */
  function update(force = false): void {
    const { start, word } = place();
    const text = input.value;
    seen = { value: text, from: input.selectionStart, to: input.selectionEnd };
    const before = text.slice(0, start).trim();
    const within = kind === "value" ? enclosing(text, start) : null;
    // After a comma inside `var(` comes its fallback, a value of the property's own, as DevTools has it.
    const inside = within === "var" && !before.endsWith("var(") ? null : within;
    if (kind === "value" && word === "" && !force && inside !== "var" && before !== "") {
      close();
      return;
    }
    let some = all.get(inside);
    if (!some) {
      some = items(inside).map((one) => (typeof one === "string" ? suggestion(one) : one));
      all.set(inside, some);
    }
    let found = matching(some, word);
    // A word typed in capitals gets its suggestions in capitals, with no preset, as DevTools has it.
    if (/[A-Z]/.test(word) && word === word.toUpperCase()) {
      found = found.map((one) => (one.title.startsWith("--") ? one : suggestion(one.title.toUpperCase())));
    }
    if (kind === "value" && found.length === 0 && word.length > 1 && "!important".startsWith(word.toLowerCase())) found = [suggestion("!important")];
    if (found.length === 0 || (found.length === 1 && found[0]?.text === word)) {
      close();
      return;
    }
    shown = found;
    // Right after `var(` the first custom property is marked, as DevTools marks one where the field holds text.
    const first = marks(word) || (inside === "var" && word === "") ? 0 : -1;
    // One suggestion alone, marked, that what is typed starts, is the grey text only, with no list.
    const lone = found[0];
    boxed = !(found.length === 1 && lone !== undefined && first === 0 && caretAtEnd() && lone.text.startsWith(text.slice(start)));
    if (!boxed) {
      hideList();
      mark(first);
      return;
    }
    options = found.map((one, index) => {
      const option = el("div", "ac-item", one.title);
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
    mark(first);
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
    // What is typed shows on the page as it is, where no suggestion marked showed it.
    if (shown[at] === undefined) preview?.(input.value);
  });
  // The caret moved off the end with nothing typed, by a click or a key, closes the list, as DevTools has it.
  const caretMoved = (): void => {
    if (shown.length === 0 || caretAtEnd() || seen === null) return;
    if (input.value === seen.value && input.selectionStart === seen.from && input.selectionEnd === seen.to) return;
    close();
  };
  input.addEventListener("selectionchange", caretMoved);
  input.addEventListener("click", caretMoved);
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
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      // ⌃space opens the list for what is typed, an empty word too.
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === " ") {
        event.preventDefault();
        update(true);
        return true;
      }
      const one = shown[at];
      if (plain && event.key === "(") {
        // A function's name typed whole, then its `(`, takes it, its arguments selected.
        if (!one || !one.text.startsWith(`${place().word}(`)) return false;
        event.preventDefault();
        take(one);
        return true;
      }
      if (plain && event.key === ")") {
        if (!stepOver()) return false;
        event.preventDefault();
        return true;
      }
      if (plain && !event.shiftKey && (event.key === "ArrowRight" || event.key === "End")) {
        // At the end, the suggestion marked is taken and the field stays; elsewhere the caret moves.
        if (one && caretAtEnd()) {
          event.preventDefault();
          take(one);
          return true;
        }
        if (shown.length > 0) close();
        return false;
      }
      // A key that moves the caret back closes the list; the caret then moves.
      if (event.key === "ArrowLeft" || event.key === "Home" || event.key === "PageUp") {
        if (shown.length > 0) close();
        return false;
      }
      // With the grey text alone, ↑ drops it and ↓ takes it at the end, once the field had no number to step.
      if (plain && !event.shiftKey && !boxed && one && caretAtEnd()) {
        if (event.key === "ArrowUp") {
          close();
          return false;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          take(one);
          return true;
        }
      }
      const what = listKey(event, shown.length > 0, shown.length, at);
      if (!what) return false;
      if (what.act === "take") {
        if (one && one.text !== place().word) take(one);
        else close();
        return false;
      }
      // ⇧Tab closes the list and still moves the focus.
      if (event.key !== "Tab") event.preventDefault();
      if (what.act === "close") close();
      else if (shown.length === 0) {
        // Down opens the list for what is typed, the first marked.
        update(true);
        if (shown.length > 0) mark(0);
      } else mark(what.to);
      return what.act !== "close" || event.key === "Escape";
    },
    open: () => boxed && shown.length > 0,
    marked: () => shown[at] !== undefined,
    take() {
      const one = shown[at];
      if (one) take(one);
    },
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
