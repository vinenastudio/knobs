/**
 * What an edited element is, for an agent to find it in the code. At once,
 * as the edit is recorded and before it goes on the page: its tag, the start
 * of its text, its classes, a selector that holds across renders, whether it
 * had a `style` of its own, and for a css edit where its value came from.
 * Later, found as grab finds it: the app's file, line and column of the
 * component that rendered it, through the page's source maps, and that
 * component's name, which fill in its target then. Grab loads only the first
 * time an edit asks for it.
 */

import { elementSelector, nearestSemanticSelector } from "../grab/selector";
import { type Change, cut, type Edit, type EditLog, type EditTarget, NAME_MAX, TEXT_MAX } from "./log";
import { originOf } from "./origin";

/** Where an element is written and the component that rendered it, as far as they are found. */
export type Located = Pick<EditTarget, "source" | "component">;

/** Where an element is written, `file:line:col`, with its component where that is known; or null where neither is found. */
export type Locate = (element: Element) => Promise<Located | string | null>;

const found = new WeakMap<Element, Promise<Located | null>>();

export const locateSource: Locate = (element) => {
  let pending = found.get(element);
  if (!pending) {
    pending = import("../grab/context")
      .then(({ grabEntry }) => grabEntry(element))
      .then(({ source, componentName }): Located | null => {
        const located: Located = {};
        if (source && source.origin === "app") {
          const at = source.lineNumber ? `${source.filePath}:${source.lineNumber}${source.columnNumber ? `:${source.columnNumber}` : ""}` : source.filePath;
          located.source = at;
        }
        if (componentName) located.component = cut(componentName, NAME_MAX);
        return located.source || located.component ? located : null;
      })
      .catch(() => null);
    found.set(element, pending);
    // A lookup that found nothing, or gave up, goes, so the next edit asks again.
    const own = pending;
    void own.then((located) => {
      if (located === null && found.get(element) === own) found.delete(element);
    });
  }
  return pending;
};

/** Whether each element had a `style` attribute when an edit of it was first recorded, before the panel wrote one. */
const styledFirst = new WeakMap<Element, boolean>();

/** A class name a selector can carry as it is, with no escapes. */
const PLAIN_CLASS = /^-?[a-z_][\w-]*$/i;

/** `tag.one.two`, from the element's plain class names, or its tag alone. */
function step(element: Element): { text: string; classy: boolean } {
  const tag = element.tagName.toLowerCase();
  const names = (element.getAttribute("class") ?? "").split(/\s+/).filter((one) => PLAIN_CLASS.test(one)).slice(0, 3);
  return { text: `${tag}${names.map((one) => `.${one}`).join("")}`, classy: names.length > 0 };
}

function unique(element: Element, selector: string): boolean {
  try {
    const all = element.ownerDocument.querySelectorAll(selector);
    return all.length === 1 && all[0] === element;
  } catch {
    return false;
  }
}

/**
 * A selector for the element that holds across renders: grab's, where it
 * is built from an id, a test id, a label or the like; else the element's
 * classes, with an ancestor's in front until it is the one element found.
 * Undefined where only `nth-child` steps would find it.
 */
export function stableSelector(element: Element): string | undefined {
  const own = elementSelector(element);
  if (own.semantic) return own.selector;
  // In a shadow root or another frame, the classes alone would not reach it from the page.
  if (element.getRootNode() !== element.ownerDocument) return undefined;
  const near = nearestSemanticSelector(element);
  if (near && !near.selector.includes(">>")) {
    const scoped = `${near.selector} ${step(element).text}`;
    if (unique(element, scoped)) return scoped;
  }
  const steps: string[] = [];
  let classy = false;
  for (let at: Element | null = element; at && steps.length < 4; at = at.parentElement) {
    const one = step(at);
    classy ||= one.classy;
    steps.unshift(one.text);
    if (classy && unique(element, steps.join(" "))) return steps.join(" ");
  }
  return undefined;
}

/** What an element is, read at once, before an edit changes it. Each part left out where it cannot be read. */
export function identify(element: Element): Pick<EditTarget, "tag" | "text" | "classes" | "stable"> {
  const known: Pick<EditTarget, "tag" | "text" | "classes" | "stable"> = {};
  try {
    if (typeof element.tagName === "string" && element.tagName !== "") known.tag = cut(element.tagName.toLowerCase(), NAME_MAX);
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text !== "") known.text = cut(text, TEXT_MAX);
    const classes = (element.getAttribute("class") ?? "").replace(/\s+/g, " ").trim();
    if (classes !== "") known.classes = cut(classes, NAME_MAX);
    const stable = stableSelector(element);
    // A selector cut short would find nothing: one that long is left out.
    if (stable && [...stable].length <= NAME_MAX) known.stable = stable;
  } catch {
    // A node that is not a whole element keeps what was read of it.
  }
  return known;
}

/** Whether the element had a `style` of its own before the panel's first edit of it. Null where it cannot be read. */
function styledBefore(element: Element): boolean | null {
  let first = styledFirst.get(element);
  if (first === undefined) {
    try {
      first = (element.getAttribute("style") ?? "").trim() !== "";
    } catch {
      return null;
    }
    styledFirst.set(element, first);
  }
  return first;
}

const CSS_KINDS: ReadonlySet<string> = new Set(["css-value", "css-add", "css-toggle"]);

/** What a locate answers, as the fields of a target. */
function located(answer: Located | string | null): Located | null {
  if (answer === null) return null;
  if (typeof answer === "string") return answer === "" ? null : { source: answer };
  const patch: Located = {};
  if (answer.source) patch.source = answer.source;
  if (answer.component) patch.component = answer.component;
  return patch.source || patch.component ? patch : null;
}

/**
 * Record a change with what its element is, read before it goes on the
 * page, and once it is known, where the element is written.
 */
export function recordAt(log: EditLog, change: Change, element: Element, locate: Locate = locateSource): Edit | null {
  const target: EditTarget = { ...change.edit.target, ...identify(element) };
  const styled = styledBefore(element);
  if (styled) target.inlineStyle = true;
  // The change keeps its object: the css edits know their block by it.
  change.edit = { ...change.edit, target };
  if (CSS_KINDS.has(change.edit.kind)) {
    const origin = originOf(element, change.edit.property);
    if (origin) change.edit.origin = origin;
  }
  const edit = log.record(change);
  if (!edit) return null;
  void locate(element).then((answer) => {
    const patch = located(answer);
    if (patch) log.locate(edit.id, patch);
  });
  return edit;
}
