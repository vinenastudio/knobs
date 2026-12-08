/**
 * The changes at the foot of the Elements view: how many edits are in force,
 * each as a `-` line before and a `+` line after under the place it is in,
 * and the ways to hand them on: the prompt for an agent, the diff, and undo
 * all, shown only while there is a change. The diff lines are folded away until the count's button shows them,
 * and the way the user leaves them is kept where `diff` says. While edits
 * saved from before the reload are offered, with the settings' keep switch on, one line says how many, with
 * `restore` and `dismiss`, and under it each as the diff says it under the element it is on,
 * the first few until `and N more` shows them all. Restored html and attribute edits wait there,
 * listed, for a click on their `apply`: they could change what a script of
 * the page does, so only the user makes them again. After a restore that
 * missed some, one line says how many, until the next edit. It shows only while there is something to say. To use it:
 *
 *   const changes = createChanges(edits, copy, isMac(), keeper(), { get, set });
 *   view.append(changes.node); changes.destroy();
 */

import { findElement } from "../edit/find";
import { type Keeper, readSavedEdit, type SavedEdit } from "../edit/keep";
import type { EditLog } from "../edit/log";
import { changeCount, data, diffLines, diffText, netChanges, placeLine, promptText, quoted } from "../edit/text";
import { isMac } from "../engine/ua";
import { collapse, descendantText } from "../grab/preview";
import { button, el } from "./dom";
import { cut } from "./domtree";
import { comboLabel, withShift } from "./keys";

/** What the copy buttons say for a moment after a copy, and after one that did not go. */
export const COPIED = "copied";
export const NOT_COPIED = "could not copy";

/** Copies a text, and says whether it went, at once or once the clipboard answers. */
export type Copy = (text: string) => boolean | Promise<boolean>;

/** How long a copy button says it copied, in ms. */
const COPIED_FOR = 1200;

/** What the line under the buttons says, for agents that run code in the page. */
export const AGENT_NOTE = "agents read and apply edits: knobs.edits() / setEdits()";

/** What the line of the edits offered after a reload says, before its buttons. */
export function offerLine(count: number): string {
  return `${count} ${count === 1 ? "edit" : "edits"} from before reload`;
}

/** How many of the offered edits the list under the offer shows before its `and N more`. */
export const OFFER_FIRST = 3;

/** What the head of an offered edit whose element the page does not have says after its selector. */
export const NOT_ON_PAGE = "(not on page)";

/** The most characters an element's text shows in its label, a value in an offered edit's lines, and a selector, each cut. */
export const LABEL_TEXT_MAX = 30;
export const OFFER_VALUE_MAX = 40;
export const SELECTOR_MAX = 40;

/** An element as grab names it: its tag and the start of its text, `<p> "Reading at any size…"`. */
export function elementLabel(element: Element): string {
  const tag = `<${element.tagName.toLowerCase()}>`;
  const parts: string[] = [];
  descendantText(element, parts, LABEL_TEXT_MAX * 2);
  const text = collapse(parts.join(" "));
  return text === "" ? tag : `${tag} ${quoted(cut(text, LABEL_TEXT_MAX))}`;
}

/** A selector cut at its start where long, as its end names the element: `…main > p.lead`. */
export function shortSelector(selector: string): string {
  const chars = [...selector];
  return data(chars.length > SELECTOR_MAX ? `…${chars.slice(1 - SELECTOR_MAX).join("")}` : selector);
}

/** What an offered edit changes, as the diff says it: `- color: #8a8a8a;` and `+ color: red;`, each value cut. A move's places are not cut: their ends tell them apart. */
export function offerDiff(edit: SavedEdit): string[] {
  const value = (text: string | null): string | null => (text === null || edit.kind === "move" ? text : cut(text, OFFER_VALUE_MAX));
  return diffLines({ kind: edit.kind, property: edit.property, before: value(edit.before), after: value(edit.after) });
}

/** The head of an element's offered edits: the element on the page now and where it is written, or its selector, its source where known, and that the page does not have it. */
function offerPlace(target: SavedEdit["target"], doc: Document | null): HTMLElement {
  const element = doc ? findElement(doc, target.selector) : null;
  const head = el("div", "diff-place");
  if (element) head.append(`${elementLabel(element)} ${target.source ? data(target.source) : shortSelector(target.selector)}`);
  else head.append(target.source ? `${shortSelector(target.selector)} · ${data(target.source)}` : shortSelector(target.selector), " ", el("span", "changes-offered-gone", NOT_ON_PAGE));
  return head;
}

/** The offered edits as a diff: a head for each element, in the order they first show, then a `-` and a `+` line for each edit on it. */
function offerLines(edits: readonly SavedEdit[], doc: Document | null): HTMLElement[] {
  const groups = new Map<string, { target: SavedEdit["target"]; edits: SavedEdit[] }>();
  for (const edit of edits) {
    const group = groups.get(edit.target.selector);
    if (!group) groups.set(edit.target.selector, { target: edit.target, edits: [edit] });
    else {
      group.edits.push(edit);
      // The last that knows where it is written, as the changes diff says it.
      if (edit.target.source) group.target = edit.target;
    }
  }
  const lines: HTMLElement[] = [];
  for (const group of groups.values()) {
    lines.push(offerPlace(group.target, doc));
    for (const edit of group.edits) {
      for (const text of offerDiff(edit)) lines.push(el("div", text.startsWith("-") ? "diff-del" : "diff-add", text));
    }
  }
  return lines;
}

/** What the button under the offered edits says: how many more it shows, or that it shows fewer. */
export function moreLabel(more: number, open: boolean): string {
  return open ? "show fewer" : `and ${more} more`;
}

/** What the line after a restore that missed some edits says. */
export function missedLine(count: number): string {
  return `${count} ${count === 1 ? "edit" : "edits"} could not be restored`;
}

/** What the line over the kept edits that wait says: how many html and attribute edits, and the edits after them. */
export function waitLine(html: number, attributes: number, more: number): string {
  const parts: string[] = [];
  if (html > 0) parts.push(`${html} kept html ${html === 1 ? "edit" : "edits"}`);
  if (attributes > 0) parts.push(`${attributes} kept attribute ${attributes === 1 ? "edit" : "edits"}`);
  const said = `${parts.join(" and ")} ${html + attributes === 1 ? "waits" : "wait"}`;
  return more > 0 ? `${said}, with ${more} ${more === 1 ? "edit" : "edits"} after them` : said;
}

/** What the line under them says: a page script may have planted them. */
export const WAIT_NOTE = "apply only edits you made on this page";

/** The most characters a waiting edit's value shows, cut at its end. */
export const WAIT_MAX = 120;

/** What a waiting edit makes, as apply would: the markup, `name="value"`, or the value after. */
function waitText(edit: SavedEdit): string {
  return edit.after === null ? "(removed)" : edit.kind === "attr" ? `${edit.property}="${edit.after}"` : edit.after;
}

/** Whether a waiting edit's value is longer than its line shows at first. */
export function waitCut(edit: SavedEdit): boolean {
  return [...waitText(edit)].length > WAIT_MAX;
}

/** A waiting edit's value as data, cut short unless `full`. */
export function waitValue(edit: SavedEdit, full = false): string {
  const text = waitText(edit);
  return data(full ? text : cut(text, WAIT_MAX));
}

/** An edit that waits: `text on h1.title`, `padding on a.cta`. */
function editLine(value: unknown): string | null {
  const edit = readSavedEdit(value);
  if (!edit) return null;
  const what = edit.kind === edit.property || edit.kind.startsWith("css-") || edit.kind === "attr" ? data(edit.property) : edit.kind;
  return `${what} on ${data(edit.target.selector)}`;
}

/** How many sections were made, for each list's own id. */
let made = 0;

export interface Changes {
  node: HTMLElement;
  /** Draw the offered edits again, against the page shown now. */
  refresh(): void;
  destroy(): void;
}

/** What the head says of the keys that undo and redo: `Z` and `⇧Z` on a Mac, `Z` and `Shift Z` elsewhere. */
export function undoHint(mac: boolean): string {
  const undo = comboLabel({ meta: false, ctrl: false, shift: false, alt: false, key: "z" }, mac);
  return `undo ${undo}, redo ${comboLabel(withShift("z"), mac)}`;
}

/** Whether the diff lines show, and where the way the user leaves them is kept. */
export interface DiffShown {
  get(): boolean;
  set(open: boolean): void;
}

/**
 * `away` takes the focus where the keys still reach, when a redraw hides or
 * takes out the button that had it and no restore shows to take it.
 */
export function createChanges(log: EditLog, copy: Copy, mac = isMac(), keep: Keeper | null = null, diffShown: DiffShown | null = null, away: (() => void) | null = null): Changes {
  const node = el("section", "changes");
  node.setAttribute("aria-label", "changes");
  const head = el("div", "changes-head");
  /** Shows and folds the diff lines. Folded unless the user left them shown. */
  const fold = button("changes-toggle", "");
  let open = diffShown?.get() ?? false;
  const keys = el("span", "", ` · ${undoHint(mac)}`);
  head.append(fold, keys);
  const kept = el("div", "changes-kept");
  const apply = button("chip changes-apply", "apply");
  /** The waiting edits the user showed whole. */
  const shownWhole = new WeakSet<SavedEdit>();
  /** The `show all` buttons drawn now, in order. */
  let shows: HTMLButtonElement[] = [];
  // Only the user's own click on this button makes the kept html edits: a page script's click is no trusted one.
  apply.addEventListener("click", (event: Event) => {
    if (event.isTrusted && event.currentTarget === apply && !apply.disabled) keep?.applyWaiting();
  });
  // So with the saved edits offered after a reload: a page script must not restore or forget them.
  const restore = button("chip changes-restore", "restore");
  restore.addEventListener("click", (event: Event) => {
    if (event.isTrusted && event.currentTarget === restore) keep?.restore();
  });
  const dismiss = button("chip changes-dismiss", "dismiss");
  dismiss.addEventListener("click", (event: Event) => {
    if (event.isTrusted && event.currentTarget === dismiss) keep?.dismiss();
  });
  /** What the offered edits are, the first few at first, and the button that shows them all and fewer again. */
  const offeredList = el("div", "changes-offered");
  offeredList.id = `devknobs-offered-${++made}`;
  let offeredAll = false;
  const more = button("chip changes-offered-more", "");
  more.setAttribute("aria-controls", offeredList.id);
  more.addEventListener("click", () => {
    offeredAll = !offeredAll;
    draw();
    // The button went out and back with the redraw: the focus stays on it.
    more.focus({ preventScroll: true });
  });
  const list = el("div", "changes-list");
  list.id = `devknobs-changes-${++made}`;
  fold.setAttribute("aria-controls", list.id);
  fold.addEventListener("click", () => {
    open = !open;
    diffShown?.set(open);
    draw();
  });
  const prompt = button("chip changes-go", "copy prompt for agent");
  const diff = button("chip", "copy diff");
  const undoAll = button("chip", "undo all");
  const acts = el("div", "changes-acts");
  acts.append(prompt, diff, undoAll);
  const note = el("div", "changes-note", AGENT_NOTE);
  node.append(head, kept, list, acts, note);
  const timers = new Map<HTMLButtonElement, number>();
  const labels = new Map<HTMLButtonElement, string>();
  /** The section went: a copy that answers after that changes nothing. */
  let gone = false;

  /** Copy a text, and let the button say for a moment whether it went. */
  async function copied(control: HTMLButtonElement, text: string): Promise<void> {
    if (text === "") return;
    const label = labels.get(control) ?? control.textContent ?? "";
    labels.set(control, label);
    let went = false;
    try {
      went = await copy(text);
    } catch {
      went = false;
    }
    if (gone) return;
    control.textContent = went ? COPIED : NOT_COPIED;
    clearTimeout(timers.get(control));
    timers.set(
      control,
      window.setTimeout(() => {
        control.textContent = label;
      }, COPIED_FOR),
    );
  }

  prompt.addEventListener("click", () => void copied(prompt, promptText(log.list())));
  diff.addEventListener("click", () => void copied(diff, diffText(log.list())));
  undoAll.addEventListener("click", () => log.undoAll());

  /** Whether a node is out of the section now, or in a part of it that is hidden. */
  function unseen(at: Element): boolean {
    if (node.hidden || !node.contains(at)) return true;
    if ("hidden" in at && at.hidden) return true;
    for (let up = at.parentElement; up && up !== node; up = up.parentElement) if (up.hidden) return true;
    return false;
  }

  function draw(): void {
    const root = node.getRootNode?.() as Document | ShadowRoot | undefined;
    const active = root?.activeElement ?? null;
    const had = active !== null && node.contains(active) ? active : null;
    paint();
    // The button that had the focus went or hid: the focus goes where Z and ⇧Z still reach.
    if (!had || !unseen(had)) return;
    if (!unseen(restore)) restore.focus({ preventScroll: true });
    else away?.();
  }

  function paint(): void {
    const edits = log.list();
    const count = changeCount(edits);
    const said: HTMLElement[] = [];
    const offered = keep?.offered() ?? 0;
    if (offered > 0) {
      const line = el("div", "changes-kept-line changes-offer", `${offerLine(offered)} `);
      line.append(restore, " ", dismiss);
      said.push(line);
      const all = keep?.offeredEdits() ?? [];
      const listed = offeredAll ? all : all.slice(0, OFFER_FIRST);
      const doc = keep?.page() ?? null;
      offeredList.replaceChildren(...offerLines(listed, doc));
      said.push(offeredList);
      if (all.length > OFFER_FIRST) {
        more.textContent = moreLabel(all.length - OFFER_FIRST, offeredAll);
        more.setAttribute("aria-expanded", String(offeredAll));
        said.push(more);
      }
    } else offeredAll = false;
    const missed = keep?.missed() ?? 0;
    if (missed > 0) said.push(el("div", "changes-kept-line", missedLine(missed)));
    const waiting = keep?.waiting() ?? [];
    shows = [];
    if (waiting.length > 0) {
      const html = waiting.filter((one) => one.kind === "html").length;
      const attributes = waiting.filter((one) => one.kind === "attr").length;
      const head = el("div", "changes-kept-line changes-wait", `${waitLine(html, attributes, waiting.length - html - attributes)}: `);
      head.append(apply);
      said.push(head, el("div", "changes-kept-line changes-wait-note", WAIT_NOTE));
      // Each with what apply makes, as text. A long one is cut, with `show all` for the rest, and apply waits until each is shown whole.
      for (const one of waiting) {
        const line = el("div", "changes-missed", `${editLine(one) ?? ""}: ${waitValue(one, shownWhole.has(one))}`);
        if (waitCut(one) && !shownWhole.has(one)) {
          const more = button("chip changes-show", "show all");
          more.addEventListener("click", () => {
            shownWhole.add(one);
            draw();
            // The button went with the redraw: the focus goes on to the next `show all`, or to apply once it is on.
            const next = shows[0];
            if (next) next.focus({ preventScroll: true });
            else if (!apply.disabled) apply.focus({ preventScroll: true });
          });
          line.append(" ", more);
          shows.push(more);
        }
        said.push(line);
      }
      apply.disabled = waiting.some((one) => waitCut(one) && !shownWhole.has(one));
      apply.title = apply.disabled ? "show each edit whole first" : "";
    }
    kept.replaceChildren(...said);
    kept.hidden = said.length === 0;
    node.hidden = count === 0 && said.length === 0;
    // With no change there is nothing to count, hand on or undo.
    head.hidden = count === 0;
    acts.hidden = count === 0;
    note.hidden = count === 0;
    fold.textContent = `changes (${count})`;
    fold.setAttribute("aria-expanded", String(open));
    list.hidden = count === 0 || !open;
    const lines: HTMLElement[] = [];
    for (const group of netChanges(edits)) {
      lines.push(el("div", "diff-place", placeLine(group.target, group.markup)));
      for (const change of group.changes) {
        for (const text of diffLines(change)) lines.push(el("div", text.startsWith("-") ? "diff-del" : "diff-add", text));
      }
    }
    list.replaceChildren(...lines);
  }

  const stop = log.subscribe(draw);
  const stopKeep = keep?.subscribe(draw) ?? null;
  draw();

  return {
    node,
    refresh(): void {
      if ((keep?.offered() ?? 0) > 0) draw();
    },
    destroy(): void {
      gone = true;
      stop();
      stopKeep?.();
      // What the last restore missed is said until the panel closes.
      keep?.clearMissed();
      for (const timer of timers.values()) clearTimeout(timer);
    },
  };
}
