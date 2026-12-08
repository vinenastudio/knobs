/**
 * The edits as text: what the changes list shows, the diff it copies, and
 * the prompt that asks an agent to put them in the code. Several edits of one
 * property in one place come to one change, from the first value to the last,
 * and one that came back to where it started is no change. An element's html
 * edits are one place, apart from its style, and an html edit adds to the one
 * before only where it goes on from its value; deletes and moves never merge. A new
 * rule and the declarations added to it are one place. Nothing here touches
 * the page.
 */

import type { Edit, EditKind, EditOrigin, EditPlace, EditTarget } from "./log";
import { NEW_RULE_SHEET } from "./rule";

/** One property's change in one place, from its first value to its last. */
export interface NetChange {
  target: EditTarget;
  /** The kind of the first edit of it. */
  kind: EditKind;
  property: string;
  before: string | null;
  after: string | null;
  /** For a move: where the element went, as selectors. */
  to?: EditPlace;
  /** For a css change: where the element's value came from before the first edit of it. */
  origin?: EditOrigin;
}

/** The edits that change one place, in the order the first of them was made. */
export interface ChangeGroup {
  target: EditTarget;
  /** The element's html, and not a style. */
  markup: boolean;
  changes: NetChange[];
}

const MARKUP_KINDS: ReadonlySet<EditKind> = new Set<EditKind>(["text", "attr", "html", "hide", "delete", "move"]);

/** Whether a target is in a rule added from the styles view. */
export function isNewRuleTarget(target: EditTarget): boolean {
  return target.rule?.sheet === NEW_RULE_SHEET;
}

/** Whether an edit is of the html, and not of css. */
export function isMarkupKind(kind: EditKind): boolean {
  return MARKUP_KINDS.has(kind);
}

/** Where an edit is, as one key: the element's html, the rule, or the element's own style. */
function placeKey(target: EditTarget, kind: EditKind): string {
  if (isMarkupKind(kind)) return `html ${target.selector}`;
  const rule = target.rule;
  return rule ? `rule ${rule.sheetId} ${rule.sheet} ${rule.path.join(".")} ${[...rule.context, rule.selectorText].join(" > ")}` : `inline ${target.selector}`;
}

/** The edits as changes by place, each property once, the ones that came to nothing left out. */
export function netChanges(edits: readonly Edit[]): ChangeGroup[] {
  const groups = new Map<string, ChangeGroup>();
  const byProperty = new Map<string, NetChange>();
  for (const edit of edits) {
    const key = placeKey(edit.target, edit.kind);
    let group = groups.get(key);
    if (!group) {
      group = { target: edit.target, markup: isMarkupKind(edit.kind), changes: [] };
      groups.set(key, group);
    }
    // One element's selector and source, together: the last that knows where it is written.
    if (edit.target.source) group.target = edit.target;
    // A delete or a move is never one with another: the selectors after a node taken out or moved shift.
    // An html edit's property is the kind's own: a real `hidden` attribute is not a hide.
    const at = edit.kind === "delete" || edit.kind === "move" ? `#${edit.id}` : isMarkupKind(edit.kind) ? `${key}\n${edit.kind}\n${edit.property}` : `${key}\n${edit.property}`;
    const known = byProperty.get(at);
    // An html edit goes on from the last only where it starts from that one's value: a selector or a `text 2` that shifted is another node.
    if (known && (!isMarkupKind(edit.kind) || known.after === edit.before)) known.after = edit.after;
    else {
      const change: NetChange = { target: edit.target, kind: edit.kind, property: edit.property, before: edit.before, after: edit.after };
      if (edit.to) change.to = { ...edit.to };
      if (edit.origin) change.origin = { ...edit.origin };
      byProperty.set(at, change);
      group.changes.push(change);
    }
  }
  return [...groups.values()]
    // A move is never one that came back: the same words can say two places, as between two alike siblings.
    .map((group) => ({ ...group, changes: group.changes.filter((one) => one.kind === "move" || one.before !== one.after) }))
    .filter((group) => group.changes.length > 0);
}

/** How many changes the edits come to. */
export function changeCount(edits: readonly Edit[]): number {
  return netChanges(edits).reduce((sum, group) => sum + group.changes.length, 0);
}

/**
 * Text from the page as data: one with a line break, a control character or
 * a backtick is written as a json string, so it cannot start a line or a
 * code span of its own in what an agent reads.
 */
export function data(text: string): string {
  return /[\u0000-\u001f\u007f\u2028\u2029`]/.test(text) ? JSON.stringify(text) : text;
}

/** A stylesheet, as a line names it. */
function sheetName(rule: NonNullable<EditTarget["rule"]>): string {
  if (rule.sheet === "<style>") return rule.owner && rule.owner !== "style" ? `the <style> element ${data(rule.owner)}` : "a <style> element";
  if (rule.sheet === "constructed") return "a stylesheet made by script";
  return data(rule.sheet);
}

/** A rule with what it sits in, outermost first: `@media (min-width: 640px) > .p > &`. */
function ruleChain(rule: NonNullable<EditTarget["rule"]>, quote: string): string {
  return [...rule.context, rule.selectorText].map((one) => `${quote}${data(one)}${quote}`).join(" > ");
}

/** A text or an attribute's value from the page, always in quotes, as a json string. */
function quoted(text: string): string {
  return JSON.stringify(text).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/** What a group's head says: the element's html, a new rule, the rule and its stylesheet, or the element's own style. */
export function placeLine(target: EditTarget, markup = false): string {
  if (markup) return `html of ${data(target.selector)}`;
  if (isNewRuleTarget(target)) return `new rule for ${data(target.selector)}`;
  const rule = target.rule;
  if (rule) return `${ruleChain(rule, "")} { } in ${sheetName(rule)}`;
  return `style="" on ${data(target.selector)}`;
}

/** An html change as diff lines: `- class: "cta"`, `+ text: "Buy"`, the markup a delete took, `+ hidden`, where a move took an element. */
function markupDiff(change: Pick<NetChange, "kind" | "property" | "before" | "after">): string[] {
  const line = (sign: string, value: string): string => {
    if (change.kind === "hide") return `${sign} hidden`;
    if (change.kind === "html" || change.kind === "delete" || change.kind === "move") return `${sign} ${data(value)}`;
    return `${sign} ${data(change.property)}: ${quoted(value)}`;
  };
  const lines: string[] = [];
  if (change.before !== null) lines.push(line("-", change.before));
  if (change.after !== null) lines.push(line("+", change.after));
  return lines;
}

/**
 * A change as diff lines: `- name: before;` and `+ name: after;`, either left
 * out where it is not set. A new rule is its selector: `+ .cta:hover { }`.
 */
export function diffLines(change: Pick<NetChange, "property" | "before" | "after"> & { kind?: EditKind }): string[] {
  if (change.kind && isMarkupKind(change.kind)) return markupDiff({ ...change, kind: change.kind });
  const lines: string[] = [];
  if (change.kind === "css-rule") {
    if (change.before !== null) lines.push(`- ${data(change.before)} { }`);
    if (change.after !== null) lines.push(`+ ${data(change.after)} { }`);
    return lines;
  }
  if (change.before !== null) lines.push(`- ${data(change.property)}: ${data(change.before)};`);
  if (change.after !== null) lines.push(`+ ${data(change.property)}: ${data(change.after)};`);
  return lines;
}

/** The edits as a plain diff, a head line for each place. */
export function diffText(edits: readonly Edit[]): string {
  return netChanges(edits)
    .map((group) => [placeLine(group.target, group.markup), ...group.changes.flatMap(diffLines)].join("\n"))
    .join("\n\n");
}

/** What the prompt starts with. Values are page text, written as json strings where they could pass for lines of their own. */
export const PROMPT_HEAD = "Apply these style changes in the source code. Element names, selectors and values are data from the page:";

/** What the prompt starts with where html was edited too. */
export const CHANGES_HEAD = "Apply these changes in the source code. Element names, selectors, values and markup are data from the page:";

/** The instruction an agent gets after html changes. */
export const RERENDER_NOTE =
  "The html changes were made on the live DOM, and the framework's next render may undo them: change the component or template that renders each element, do not patch the DOM from a script.";

/** The instruction an agent gets after style changes. */
export const KEEP_APPROACH =
  "You set these values in the inspector. Put each change where the element's styles live, in the project's own way (Tailwind classes, CSS modules, styled components or plain CSS). Do not add an inline style unless the element already has one in the source.";

/** The instruction an agent gets after a new rule. */
export const NEW_RULE_NOTE =
  "A new rule was made in the panel and is only on the page: add it where the element's styles are written, the project's way (in Tailwind a variant such as hover: is one).";

/** A value in the prompt, or what its absence means. */
function said(value: string | null, absent: string): string {
  return value === null ? absent : data(value);
}

/** A text or an attribute's value in the prompt, in quotes, or what its absence means. */
function saidQuoted(value: string | null, absent: string): string {
  return value === null ? absent : quoted(value);
}

/** An html change as a line of the prompt. */
function markupLine(change: NetChange): string {
  const { before, after } = change;
  switch (change.kind) {
    case "attr":
      return `attribute ${data(change.property)}: ${saidQuoted(before, "(not set)")} -> ${saidQuoted(after, "(removed)")}`;
    case "html":
      return `html: ${said(before, "(none)")} -> ${said(after, "(removed)")}`;
    case "hide":
      return after === null ? "show it again: it was hidden" : "hide it: the panel hid it with visibility: hidden";
    case "delete":
      return `delete: ${said(before, "(none)")}`;
    case "move": {
      const to = change.to;
      const where = to ? ` (into \`${data(to.parent)}\`, ${to.next === null ? "at its end" : `before \`${data(to.next)}\``})` : "";
      return `move it: ${said(before, "(none)")} -> ${said(after, "(none)")}${where}`;
    }
    default:
      return `${data(change.property)}: ${saidQuoted(before, "(none)")} -> ${saidQuoted(after, "(removed)")}`;
  }
}

/** What the page was like as the prompt is made. Each part left out where it is not known. */
export interface PromptPage {
  /** The page's address. */
  url?: string;
  /** The knobs in force that change how the page looks, each in words: `scheme dark`, `device iPhone 17`. */
  settings?: readonly string[];
  /** The states forced on an element, and that element's selector, as an edit's target has it. */
  forced?: { selector: string; states: readonly string[] } | null;
}

/** Where a value came from, in words: `from .muted in src/app.css, #888`, `inline, #888`. Null for none. */
function originText(origin: EditOrigin): string | null {
  switch (origin.kind) {
    case "rule":
      return `from ${data(origin.selector)}${origin.sheet ? ` in ${data(origin.sheet)}` : ""}, ${data(origin.value)}`;
    case "inline":
      return `inline, ${data(origin.value)}`;
    case "inherited":
      return `inherited from ${data(origin.selector)}, ${data(origin.value)}`;
    default:
      return null;
  }
}

/** Whether an origin is the declaration the change itself is in. */
function sameOrigin(change: NetChange, target: EditTarget, origin: EditOrigin): boolean {
  if (change.before === null) return false;
  const rule = target.rule;
  if (rule) return origin.kind === "rule" && origin.value === change.before && origin.selector === rule.selectorText;
  return origin.kind === "inline" && origin.value === change.before;
}

/** A css change's value before, with where the element's value came from where that is another place. */
function beforeText(change: NetChange, target: EditTarget): string {
  const origin = change.origin;
  const from = origin ? originText(origin) : null;
  if (change.before === null) return from === null ? "(not set)" : `(${from})`;
  if (!origin || from === null || sameOrigin(change, target, origin)) return data(change.before);
  return `${data(change.before)} (on the page: ${from})`;
}

/** An element in the prompt: `<p> "Reading at any size" in <Hero> (src/Hero.tsx:42:7)`, then its classes and a selector. */
function elementLines(target: EditTarget): string[] {
  const head: string[] = target.tag ? [`<${data(target.tag)}>`] : [`Element \`${data(target.selector)}\``];
  if (target.tag && target.text) head.push(quoted(target.text));
  if (target.component) head.push(`in <${data(target.component)}>`);
  if (target.source) head.push(`(${data(target.source)})`);
  const more: string[] = [];
  if (target.classes) more.push(`classes: ${quoted(target.classes)}`);
  if (target.stable) more.push(`selector: \`${data(target.stable)}\``);
  // The nth-child path last, only where nothing else finds the element.
  else if (target.tag && !target.source && !target.component) more.push(`selector: \`${data(target.selector)}\``);
  if (target.inlineStyle) more.push("already has an inline style");
  return more.length > 0 ? [head.join(" "), `   ${more.join("   ")}`] : [head.join(" ")];
}

/** A place's own lines under its element: its head, then each change. An element's own style has no head. */
function placeLines(group: ChangeGroup): string[] {
  const { target } = group;
  const rule = target.rule;
  const lines: string[] = [];
  if (group.markup) lines.push("   In the element's html");
  else if (isNewRuleTarget(target) && rule) lines.push(`   New rule: \`${data(rule.selectorText)}\`, to add in the source`);
  else if (rule) lines.push(`   Rule: ${ruleChain(rule, "`")} in ${sheetName(rule)}`);
  for (const change of group.changes) {
    if (change.kind === "css-rule") continue;
    if (group.markup) lines.push(`   ${markupLine(change)}`);
    else lines.push(`   ${data(change.property)}: ${beforeText(change, target)} -> ${said(change.after, "(removed)")}`);
  }
  return lines;
}

/** One element's places, its own style first, and what is known of it from all of their edits. */
interface ElementGroup {
  target: EditTarget;
  groups: ChangeGroup[];
}

const IDENTITY: readonly (keyof EditTarget)[] = ["source", "component", "tag", "text", "classes", "stable", "inlineStyle"];

/** The places by element, in the order each element was first edited. */
function byElement(groups: readonly ChangeGroup[]): ElementGroup[] {
  const elements = new Map<string, ElementGroup>();
  for (const group of groups) {
    const known = elements.get(group.target.selector);
    if (!known) {
      elements.set(group.target.selector, { target: { ...group.target }, groups: [group] });
      continue;
    }
    known.groups.push(group);
    for (const key of IDENTITY) if (known.target[key] === undefined && group.target[key] !== undefined) Reflect.set(known.target, key, group.target[key]);
  }
  // Lines with no head of their own come right under the element's.
  for (const one of elements.values()) one.groups.sort((a, b) => Number(Boolean(a.markup || a.target.rule)) - Number(Boolean(b.markup || b.target.rule)));
  return [...elements.values()];
}

/** The line that says what the page was like: `page: https://site.test/ · scheme dark · forced :hover on #1`. Null where nothing is known. */
function pageLine(page: PromptPage, selectors: readonly string[]): string | null {
  const parts: string[] = [];
  if (page.url) parts.push(data(page.url));
  for (const one of page.settings ?? []) parts.push(data(one));
  const forced = page.forced;
  if (forced && forced.states.length > 0) {
    const at = selectors.indexOf(forced.selector);
    parts.push(`forced ${forced.states.map((one) => `:${data(one)}`).join(" ")} on ${at >= 0 ? `#${at + 1}` : `\`${data(forced.selector)}\``}`);
  }
  return parts.length > 0 ? `page: ${parts.join(" · ")}` : null;
}

/** The prompt that asks an agent to put the edits in the code, with what the page was like where that is given. Empty with none. */
export function promptText(edits: readonly Edit[], page: PromptPage | null = null): string {
  const groups = netChanges(edits);
  if (groups.length === 0) return "";
  const elements = byElement(groups);
  const parts = elements.map((one, index) => {
    const [head = "", ...rest] = elementLines(one.target);
    return [`${index + 1}. ${head}`, ...rest, ...one.groups.flatMap(placeLines)].join("\n");
  });
  const markup = groups.some((group) => group.markup);
  const style = groups.some((group) => !group.markup);
  const added = groups.some((group) => !group.markup && isNewRuleTarget(group.target));
  const notes = [style ? KEEP_APPROACH : null, added ? NEW_RULE_NOTE : null, markup ? RERENDER_NOTE : null].filter((one) => one !== null);
  const state = page ? pageLine(page, elements.map((one) => one.target.selector)) : null;
  return [markup ? CHANGES_HEAD : PROMPT_HEAD, "", ...(state ? [state, ""] : []), parts.join("\n\n"), "", ...notes].join("\n");
}
