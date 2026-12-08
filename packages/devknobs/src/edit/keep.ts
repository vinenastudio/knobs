/**
 * Edits saved for a reload. With the settings' keep switch on, the edits in
 * force are saved for the page, its address without the query, as plain
 * json: each one's kind, target, property and values, no node of the page.
 * The switch is off at first, and then nothing is saved or offered. Nothing
 * is made again on its own as the page loads: once the store is known, the
 * saved edits are offered, and the changes list asks the user to restore or
 * dismiss them. While the offer stands, nothing new is saved over them, so a
 * second reload offers them again. Restore waits for the page to settle and
 * makes them again in order, each only where the page still has its target
 * and the value before it, through the same log as the panel's, so undo and
 * the changes list take them as any other. An html or attribute edit, which
 * could change what a script of the page does, and all after it wait for the
 * user's click on `apply`, as a page script may have planted them. Dismiss
 * forgets them, and so does a new edit, which starts a new saved set. Turning
 * the switch off forgets them and ends the offer. Forced states are no
 * edits, and are never saved, nor one that could run a script (`risk.ts`).
 * While the page shows in devknobs' frame, for a pinned panel or a device,
 * the edits made in it are the page's, saved while the frame shows the page
 * they are saved for, and made again in it; those of any other window are not saved.
 *
 * Without the extension they are in the page's `localStorage`, one item per
 * page (`EDITS_KEY` and the path), none in fresh mode; the extension keeps
 * them in its own storage through an `EditsStore`. The item is there, with
 * no edits too, only while the switch is on. To use it:
 *
 *   const keep = startKeep();          // at mount: offers what the page saved
 *   keep.set(true); keep.on();         // the switch
 *   keep.offered(); keep.restore();    // or keep.dismiss()
 *   stopKeep();                        // at unmount, before the edits are undone
 */

import { realNow } from "../engine/clock";
import { webStorage } from "../engine/fresh";
import { newer, stamped } from "../engine/stored";
import { itemKeys, readItem, removeItem, sameItem, writeItem } from "../engine/storekeys";
import { cut, type Edit, type EditKind, type EditLog, type EditOrigin, type EditPlace, type EditTarget, edits, NAME_MAX, ORIGIN_MAX, TEXT_MAX } from "./log";
import { riskyEdit } from "./risk";

/** An edit as kept and as `setEdits` takes it: an `edits()` entry, its id left out. */
export type SavedEdit = Omit<Edit, "id">;

/** What is kept for a page: its edits, oldest first, with their version. */
export interface KeptEdits {
  v: number;
  edits: SavedEdit[];
}

/** An edit that was not made again, and why. */
export interface Skipped {
  edit: unknown;
  reason: string;
}

/** What making a list of edits again came to. */
export interface Replayed {
  applied: Edit[];
  skipped: Skipped[];
}

/** Where the edits of a page are kept in `localStorage`, its path after it. */
export const EDITS_KEY = "knobs:edits:";

/**
 * The version `EDITS_KEY` keeps. Bump it with a new shape, see stored.ts.
 * A page keeps one only while its keep switch is on, at any version.
 */
export const EDITS_VERSION = 2;

/** The most edits kept for a page: the first ones, as a later edit goes on from those before. */
export const MAX_EDITS = 200;

/** The most a page's kept edits take, as json, in characters. */
export const MAX_BYTES = 256 * 1024;

/** The most pages edits are kept for: the page kept longest ago goes first. */
export const MAX_PAGES = 20;

/** The longest text one field of a kept edit takes, past which it is not read. */
const FIELD_MAX = 64 * 1024;

const KINDS: readonly EditKind[] = ["css-value", "css-toggle", "css-add", "css-rule", "text", "attr", "html", "hide", "delete", "move"];

/** Why an edit was not made again. */
export const REASONS = {
  invalid: "not an edit knobs reads",
  missing: "not found on the page",
  rule: "its rule is not on the page",
  changed: "the page has another value now",
  refused: "the page did not take it",
} as const;

function isFields(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max = FIELD_MAX): value is string {
  return typeof value === "string" && value.length <= max;
}

function textOrNull(value: unknown): value is string | null {
  return value === null || text(value);
}

function readPlace(value: unknown): EditPlace | null {
  if (!isFields(value) || !text(value.parent) || value.parent === "" || !(value.next === null || (text(value.next) && value.next !== ""))) return null;
  return { parent: value.parent, next: value.next };
}

function readRule(value: unknown): Edit["target"]["rule"] | null {
  if (!isFields(value)) return null;
  const { selectorText, sheet, owner, sheetId, path, context } = value;
  if (!text(selectorText) || !text(sheet) || !textOrNull(owner)) return null;
  if (typeof sheetId !== "number" || !Number.isSafeInteger(sheetId)) return null;
  if (!Array.isArray(path) || path.length > 64 || !path.every((step) => typeof step === "number" && Number.isSafeInteger(step) && step >= 0)) return null;
  if (!Array.isArray(context) || context.length > 64 || !context.every((one) => text(one))) return null;
  return { selectorText, sheet, owner, sheetId, path: path.map(Number), context: context.map(String) };
}

/** A text that is not empty, cut to `max`, or undefined for anything else. */
function capped(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value !== "" ? cut(value, max) : undefined;
}

/** What a target says of its element, each field that is not of its type left out. They only help an agent find the element, so none of them makes an edit unreadable. */
function readIdentity(from: Record<string, unknown>, into: EditTarget): void {
  const fields: [keyof EditTarget, string | undefined][] = [
    ["component", capped(from.component, NAME_MAX)],
    ["tag", capped(from.tag, NAME_MAX)],
    ["text", capped(from.text, TEXT_MAX)],
    ["classes", capped(from.classes, NAME_MAX)],
  ];
  for (const [key, text] of fields) if (text !== undefined) Reflect.set(into, key, text);
  // A selector cut short would find nothing: one too long is left out.
  if (typeof from.stable === "string" && from.stable !== "" && [...from.stable].length <= NAME_MAX) into.stable = from.stable;
  if (from.inlineStyle === true) into.inlineStyle = true;
}

/** Where an edit's value came from, or undefined where it is not one of the shapes an origin has. */
function readOrigin(value: unknown): EditOrigin | undefined {
  if (!isFields(value)) return undefined;
  if (value.kind === "none") return { kind: "none" };
  const origin = capped(value.value, ORIGIN_MAX);
  if (origin === undefined) return undefined;
  if (value.kind === "inline") return { kind: "inline", value: origin };
  const selector = capped(value.selector, ORIGIN_MAX);
  if (selector === undefined) return undefined;
  if (value.kind === "inherited") return { kind: "inherited", selector, value: origin };
  if (value.kind !== "rule") return undefined;
  const sheet = capped(value.sheet, ORIGIN_MAX);
  return sheet === undefined ? { kind: "rule", selector, value: origin } : { kind: "rule", selector, value: origin, sheet };
}

/** One edit in `edits()`'s shape, read field by field, or null where it is not one. Its id, where it has one, is left out. */
export function readSavedEdit(value: unknown): SavedEdit | null {
  if (!isFields(value)) return null;
  const kind = KINDS.find((one) => one === value.kind);
  const target = value.target;
  if (!kind || !isFields(target) || !text(target.selector) || target.selector === "") return null;
  if (!text(value.property) || !textOrNull(value.before) || !textOrNull(value.after)) return null;
  const read: SavedEdit = { kind, target: { selector: target.selector }, property: value.property, before: value.before, after: value.after };
  if (target.source !== undefined) {
    if (!text(target.source)) return null;
    read.target.source = target.source;
  }
  if (target.rule !== undefined) {
    const rule = readRule(target.rule);
    if (!rule) return null;
    read.target.rule = rule;
  }
  readIdentity(target, read.target);
  const origin = readOrigin(value.origin);
  if (origin) read.origin = origin;
  if (kind === "move") {
    const from = readPlace(value.from);
    const to = readPlace(value.to);
    if (!from || !to) return null;
    read.from = from;
    read.to = to;
  }
  return read;
}

/**
 * What a page keeps, or null where it keeps nothing devknobs reads: no
 * object, a newer version, too many edits, one that is none, or one that
 * could run a script, which devknobs never keeps, so a script planted it.
 */
export function readKept(value: unknown): KeptEdits | null {
  if (!isFields(value) || newer(value, EDITS_VERSION) || !Array.isArray(value.edits) || value.edits.length > MAX_EDITS) return null;
  if (JSON.stringify(value.edits).length > MAX_BYTES) return null;
  const list: SavedEdit[] = [];
  for (const one of value.edits) {
    const read = readSavedEdit(one);
    if (!read || riskyEdit(read)) return null;
    list.push(read);
  }
  return { v: EDITS_VERSION, edits: list };
}

/** Whether a stored value says the keep switch is on: one `readKept` reads, at any version. */
export function keptOn(value: unknown): boolean {
  return readKept(value) !== null;
}

/**
 * Edits as kept: the first that fit in `MAX_EDITS` and `MAX_BYTES`, as the
 * list's json counts them, up to the first that `readSavedEdit` would not
 * read back or that could run a script, and how many more there were. A
 * later edit goes on from those before it, so none past that point is kept.
 */
export function toKept(list: readonly (Edit | SavedEdit)[]): { kept: KeptEdits; cut: number } {
  const kept: SavedEdit[] = [];
  // The list's brackets, and a comma or the closing bracket after each edit.
  let size = 1;
  for (const edit of list) {
    const { id: _id, ...saved }: SavedEdit & { id?: number } = edit;
    size += JSON.stringify(saved).length + 1;
    if (kept.length >= MAX_EDITS || size > MAX_BYTES || !readSavedEdit(saved) || riskyEdit(saved)) break;
    kept.push(saved);
  }
  return { kept: stamped({ edits: kept }, EDITS_VERSION), cut: list.length - kept.length };
}

/**
 * @internal Where a mount keeps the edits of the page in place of
 * `localStorage`, for the devknobs extension. `load` gives what is kept for
 * this page, read as `readKept` reads it, null for nothing, and undefined
 * until it is known. `save` keeps the edits for this page, or with null
 * forgets them. `subscribe` hears what is kept change and returns the way to stop.
 */
export interface EditsStore {
  load(): unknown;
  save(kept: KeptEdits | null): void;
  subscribe(listener: () => void): () => void;
}

/** When a kept item was written, 0 where it does not say. */
function writtenAt(text: string | null): number {
  try {
    const at: unknown = text ? Reflect.get(Object(JSON.parse(text)), "at") : 0;
    return typeof at === "number" ? at : 0;
  } catch {
    return 0;
  }
}

/** The other pages kept, newest first, never `kept`. */
function otherPages(storage: Storage, kept: string): string[] {
  const pages: { key: string; at: number }[] = [];
  for (const key of itemKeys(storage, EDITS_KEY)) {
    if (key !== kept) pages.push({ key, at: writtenAt(readItem(storage, key)) });
  }
  return pages.sort((a, b) => b.at - a.at).map((page) => page.key);
}

/** Forget the pages kept longest ago, past `MAX_PAGES`, never `kept`, the one just written. */
function evict(storage: Storage, kept: string): void {
  for (const key of otherPages(storage, kept).slice(MAX_PAGES - 1)) removeItem(storage, key);
}

/** Write a page's item; where the storage is full, forget the pages kept longest ago, one at a time, until it fits. */
function write(storage: Storage, key: string, text: string): void {
  // Read only once the storage is full: a save that fits reads no other page.
  let older: string[] | null = null;
  for (;;) {
    try {
      writeItem(storage, key, text);
      return;
    } catch (error) {
      older ??= otherPages(storage, key);
      const oldest = older.pop();
      if (!oldest) throw error;
      removeItem(storage, oldest);
    }
  }
}

/** The page's path now, `/` where it has none to read. */
export function pathNow(): string {
  try {
    return window.location?.pathname ?? "/";
  } catch {
    return "/";
  }
}

/**
 * The page's own `localStorage`, an item per path. The path is the one the
 * page loaded at, read once, so a move of the app's router to another path
 * keeps and forgets the edits of the page they were made on. In fresh mode
 * nothing is read or written.
 */
export function localEditsStore(path: string = pathNow()): EditsStore {
  const pageKey = (): string => `${EDITS_KEY}${path}`;
  return {
    load() {
      try {
        const kept = readItem(webStorage("local"), pageKey());
        return kept ? JSON.parse(kept) : null;
      } catch {
        return null;
      }
    },
    save(kept) {
      const storage = webStorage("local");
      if (!storage) return;
      try {
        if (kept === null) removeItem(storage, pageKey());
        else {
          write(storage, pageKey(), JSON.stringify({ ...kept, at: realNow() }));
          evict(storage, pageKey());
        }
      } catch {
        // Private mode, a full storage: the edits hold until the page goes.
      }
    },
    subscribe(listener) {
      const onStorage = (event: StorageEvent): void => {
        if (event.key === null || sameItem(event.key, pageKey())) listener();
      };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
  };
}

/** What making kept edits again came to, with those that wait for the user. */
export interface Replaying extends Replayed {
  /** The edits from the first one that waits for the user's click on: an html or attribute edit. */
  waiting: SavedEdit[];
}

/** Makes kept edits again on `doc`, through the log. With `hold`, an html or attribute edit and all after it wait. */
export type Replay = (log: EditLog, list: readonly unknown[], hold: boolean, doc: Document) => Replaying;

export interface Keeper {
  /** Whether what the page saved is known yet: the extension's store tells it a moment after the mount. Until then nothing is saved or offered, and the switch does nothing. */
  known(): boolean;
  /** Whether the page saves its edits for a reload: the switch, off at first. */
  on(): boolean;
  /** Turn the switch on, which saves the edits in force now, or off, which forgets them, ends the offer, and drops those that wait. */
  set(on: boolean): void;
  /** How many saved edits from before the reload are offered, 0 with no offer. */
  offered(): number;
  /** Make the offered edits again once the page settled, and end the offer. Only for a trusted click on the panel's own button. */
  restore(): void;
  /** Forget the offered edits, and end the offer. Only for a trusted click on the panel's own button. */
  dismiss(): void;
  /** How many edits the last restore could not make again, 0 once the next edit is made or `clearMissed` is called. */
  missed(): number;
  /** Stop saying what the last restore missed, as the panel closes. */
  clearMissed(): void;
  /**
   * The restored edits that wait for the user: from the first html or
   * attribute edit on, which could change what a script of the page does,
   * so none is made by restore alone. Until they are made, nothing new is saved.
   */
  waiting(): readonly SavedEdit[];
  /** Make the edits that wait. Only for a trusted click on the panel's own button. */
  applyWaiting(): void;
  /** Hear the offer, the restore or what it missed change. Returns the way to stop. */
  subscribe(listener: () => void): () => void;
  stop(): void;
}

export interface KeeperOptions {
  log: EditLog;
  store: EditsStore;
  /** The page's window: an edit made in another, as the width knob's frame, is not kept. */
  view: Window;
  /** Loads what makes edits again. Defaults to `replay.ts`, loaded once there is something to make. */
  replay?: () => Promise<Replay>;
  /** Waits for the page to be loaded and still. */
  settled?: () => Promise<void>;
  /** The window inside devknobs' frame while it shows this page, else null: edits made in it are kept, and made again in it. */
  frame?: () => Window | null;
}

/**
 * On the page's window once what the store holds for it is in force on it,
 * restored or saved as the edits were made, until they are undone with the
 * panel's unmount: a mount meanwhile, as one the panel is handed to, offers nothing.
 */
const REPLAYED = Symbol.for("devknobs.edits.replayed");

/** How long the page has to be still before kept edits are made again, and the longest it is waited for, in ms. */
export const QUIET = 300;
export const SETTLE_MAX = 3000;

/**
 * The window inside devknobs' frame, from `inner`, while it shows the page
 * `view` loaded at `path`: on its origin, at that path, and loaded so far.
 * Null for no frame, for one still blank or on another page, or another origin,
 * and while `framed` is false, as the frame is closing and takes its document with it.
 */
export function framedPage(view: Window, inner: Window | null, path: string, framed: boolean): Window | null {
  if (!inner || !framed) return null;
  try {
    return inner.location.origin === view.location.origin && inner.location.pathname === path ? inner : null;
  } catch {
    return null;
  }
}

/**
 * The page settled, as `settled` says, and where it shows in devknobs'
 * frame, as `framing` says it does, the frame's page too: up to `longest` ms
 * for `frame` to give it, then as long as `settled` waits for it.
 */
export async function pageSettled(
  view: Window,
  framing: () => boolean,
  frame: () => Window | null,
  longest = SETTLE_MAX,
  settle: (view: Window) => Promise<void> = settled,
): Promise<void> {
  await settle(view);
  const until = realNow() + longest;
  for (;;) {
    if (!framing()) return;
    const inner = frame();
    if (inner) return settle(inner);
    if (realNow() > until) return;
    await new Promise((resolve) => view.setTimeout(resolve, 50));
  }
}

/** The page loaded, and nothing on it changed for `quiet` ms, or `longest` ms went by: a framework has drawn it. */
export function settled(view: Window, quiet = QUIET, longest = SETTLE_MAX): Promise<void> {
  return new Promise((resolve) => {
    const watch = (): void => {
      let timer = 0;
      const done = (): void => {
        observer?.disconnect();
        view.clearTimeout(timer);
        view.clearTimeout(limit);
        resolve();
      };
      const observer =
        typeof MutationObserver === "function"
          ? new MutationObserver(() => {
              view.clearTimeout(timer);
              timer = view.setTimeout(done, quiet);
            })
          : null;
      observer?.observe(view.document.documentElement, { childList: true, subtree: true });
      timer = view.setTimeout(done, quiet);
      const limit = view.setTimeout(done, longest);
    };
    if (view.document.readyState === "complete") watch();
    else view.addEventListener("load", watch, { once: true });
  });
}

export function createKeeper(options: KeeperOptions): Keeper {
  const { log, store, view } = options;
  const loadReplay = options.replay ?? (() => import("./replay").then(({ replayEdits }) => replayEdits));
  const wait = options.settled ?? (() => settled(view));
  const frame = options.frame ?? (() => null);
  /** Each edit's window as it was recorded: true for this page, shown in the window or in devknobs' frame. */
  const ours = new WeakMap<object, boolean>();
  const listeners = new Set<() => void>();
  let known = false;
  let on = false;
  /** Counts the turns of the switch off: a restore that waits sees one, and makes nothing. */
  let offs = 0;
  /** The saved edits offered after the reload, null with no offer. */
  let offer: SavedEdit[] | null = null;
  /** How many edits the last restore could not make again. */
  let missed = 0;
  let waiting: SavedEdit[] = [];
  /** What makes edits again, once loaded, for those that wait. */
  let run: Replay | null = null;
  /** The restored edits wait to be made again, or are being made: nothing is saved meanwhile. */
  let pending = false;
  /** The edits changed while pending, or before the store was known: they are saved once it ends. */
  let dirty = false;
  let stopped = false;

  function tell(): void {
    for (const listener of Array.from(listeners)) listener();
  }

  /** Tell the edits recorded since of this page from those of another window, while each window still shows the page it was made on. */
  function sort(): void {
    for (const one of log.recorded()) {
      if (ours.has(one)) continue;
      ours.set(one, !one.view || one.view === view || one.view === frame());
    }
  }

  /** The edits in force made on this page, as recorded, and not in another window. */
  function keepable(): Edit[] {
    sort();
    const recorded = log.recorded();
    return log.list().filter((_edit, at) => {
      const one = recorded[at];
      return !one || ours.get(one) === true;
    });
  }

  /** The document the page shows in: the frame's while it shows the page. */
  function shown(): Document {
    return (frame() ?? view).document;
  }

  /** Write to the store, or with null forget the page's edits. */
  function put(kept: KeptEdits | null): void {
    try {
      store.save(kept);
    } catch {
      // A store that went, as an extension reloaded: the edits hold until the page goes.
    }
  }

  /**
   * Save the edits in force, and after them the restored edits that wait for apply, which are not on the page yet:
   * a reload offers them all again, and restore holds them again. Not while restored edits are being made, or the store is not known, which would lose them.
   * With the switch off nothing is saved. With it on the item is written with no edits too: it says the switch is on.
   */
  function save(): void {
    if (pending || !known) {
      dirty = true;
      return;
    }
    dirty = false;
    if (!on) return;
    const { kept } = toKept([...keepable(), ...waiting]);
    // What the store holds is in force now: a mount before the panel's unmount offers nothing.
    Reflect.set(view, REPLAYED, true);
    put(kept);
  }

  /** The switch went off, here or in another tab: the offer ends, and a restore that waits makes nothing. */
  function off(): void {
    on = false;
    offs++;
    pending = false;
    dirty = false;
    offer = null;
    missed = 0;
    waiting = [];
  }

  /** Make edits again through the log, and count those it could not. */
  function make(replay: Replay, list: readonly unknown[], hold: boolean): void {
    let result: Replaying;
    // The edits it makes are those saved already: only a change of the user's meanwhile is new.
    const changed = dirty;
    pending = true;
    try {
      result = replay(log, list, hold, shown());
    } finally {
      pending = false;
      dirty = changed;
    }
    waiting = result.waiting;
    missed += result.skipped.length;
    // Those not made stay saved until the next change; the ones that waited, once made, are saved in the order they were made.
    if (dirty || !hold) save();
    tell();
  }

  async function replay(list: SavedEdit[]): Promise<void> {
    pending = true;
    const turn = offs;
    try {
      await wait();
      const loaded = await loadReplay();
      // Stopped, or the switch went off meanwhile, which forgot them.
      if (stopped || turn !== offs) {
        if (turn === offs) pending = false;
        return;
      }
      Reflect.set(view, REPLAYED, true);
      run = loaded;
      make(loaded, list, true);
    } catch {
      // What makes them again did not load: the page stays as it was written, and the offer stands again.
      if (stopped || turn !== offs) return;
      pending = false;
      if (dirty) save();
      else offer = list;
      tell();
    }
  }

  function heard(): void {
    let value: unknown;
    try {
      value = store.load();
    } catch {
      value = null;
    }
    if (value === undefined) return;
    const saved = readKept(value)?.edits ?? [];
    const wasOn = on;
    on = keptOn(value);
    if (!known) {
      known = true;
      // Edits made before the store was known are the page's set now; else what it saved is offered, unless it is in force already.
      if (dirty) save();
      else if (on && saved.length > 0 && Reflect.get(view, REPLAYED) !== true) offer = saved;
      dirty = false;
    } else if (!on) {
      // Turned off in another tab.
      if (wasOn) off();
    } else if (offer) {
      // Changed in another tab while offered: the offer follows the store.
      offer = saved.length > 0 ? saved : null;
    }
    tell();
  }

  const stopStore = store.subscribe(heard);
  const stopLog = log.subscribe(() => {
    sort();
    // With the switch off nothing is saved, and there is no offer. Before the store is known, `save` marks them for it.
    if (known && !on) return;
    // The edits restore makes are saved as it ends.
    if (pending) {
      dirty = true;
      return;
    }
    // One made in another window leaves the offer, and the saved set, as they were.
    if (offer && !log.recorded().some((one) => ours.get(one) === true)) return;
    // A new edit ends the offer, and starts a new saved set.
    offer = null;
    missed = 0;
    save();
    tell();
  });
  heard();

  return {
    known: () => known,
    on: () => on,
    set(next) {
      if (!known || next === on) return;
      if (next) {
        on = true;
        save();
      } else {
        off();
        put(null);
      }
      tell();
    },
    offered: () => offer?.length ?? 0,
    restore() {
      const list = offer;
      if (!list || pending) return;
      offer = null;
      missed = 0;
      tell();
      void replay(list);
    },
    dismiss() {
      if (!offer) return;
      offer = null;
      // The switch stays on: the edits in force now are the saved set, none as a rule.
      save();
      tell();
    },
    missed: () => missed,
    clearMissed() {
      if (missed === 0) return;
      missed = 0;
      tell();
    },
    waiting: () => waiting,
    applyWaiting() {
      if (!on || !run || waiting.length === 0 || pending) return;
      make(run, waiting, false);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      stopStore();
      stopLog();
      listeners.clear();
    },
  };
}

let running: Keeper | null = null;

/** Start saving the page's edits while the switch is on, in `store` or the page's `localStorage`, and offer those it saved, to be made again where `page` says the page shows. */
export function startKeep(store: EditsStore = localEditsStore(), page: Pick<KeeperOptions, "frame" | "settled"> = {}): Keeper {
  running?.stop();
  running = createKeeper({ log: edits, store, view: window, ...page });
  return running;
}

/** Stop keeping them: what the page does to its edits from now on is not kept. */
export function stopKeep(): void {
  running?.stop();
  running = null;
}

/** The page's edits were undone: the next mount offers what the store holds again. */
export function forgetReplay(): void {
  if (typeof window !== "undefined") Reflect.deleteProperty(window, REPLAYED);
}

/** The keeper of the page, or null while devknobs is not mounted. */
export function keeper(): Keeper | null {
  return running;
}
