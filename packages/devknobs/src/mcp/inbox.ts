/**
 * The inbox of one project: what the page sent for the agent working in it,
 * one JSON file per item under `~/.knobs/inbox/<id>/`. A new item is written
 * to a temporary name and renamed in, so a reader never sees half of one. An
 * agent claims it by renaming it into `taken/`, and it ends in `done/`. The
 * folders are the user's own (0700), and so are the files (0600).
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

/** What the page sent, as the inbox keeps it. */
export interface Item {
  id: string;
  type: "knobs.grab";
  /** The page's origin, such as `http://localhost:3000`. */
  origin: string;
  /** The page's address. */
  page: string;
  /** What the agent reads. */
  text: string;
  payload: unknown;
  /** When the inbox got it, in ms since the epoch. */
  received: number;
  /** The pid of the session the hub sent it to. */
  to?: number;
  /** The pid of the session that claimed it. */
  claimedBy?: number;
  /** When it was marked done, and the agent's note. */
  done?: number;
  note?: string;
}

/** How long an item is kept, in ms: 7 days. */
export const KEEP = 7 * 24 * 60 * 60 * 1000;

const ID = /^\d{13,}-[0-9a-f]{8}$/;

/** `~/.knobs`, where the inboxes and the sessions are. `HOME` is read each time, as bun caches `homedir()`. */
export function knobsHome(): string {
  return join(process.env.HOME || homedir(), ".knobs");
}

/** The inbox of the project in this folder, the same for every process that finds it at the same real path. */
export function inboxDir(cwd: string): string {
  let path = resolve(cwd);
  try {
    path = realpathSync(path);
  } catch {
    // A folder that is gone keeps its resolved path.
  }
  const key = createHash("sha256").update(path).digest("hex").slice(0, 16);
  return join(knobsHome(), "inbox", key);
}

/** Whether an id is one the inbox could have made, so it is safe in a path. */
export function isItemId(id: unknown): id is string {
  return typeof id === "string" && ID.test(id);
}

/** Make folders only the user can open, and make those already there so. */
export function privateDirs(...dirs: string[]): void {
  for (const dir of dirs) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
}

/** Make the inbox and its two folders, and `~/.knobs` and `~/.knobs/inbox` above them. */
export function ensureInbox(dir: string): void {
  privateDirs(knobsHome(), join(knobsHome(), "inbox"), dir, join(dir, "taken"), join(dir, "done"));
}

/** Write a file whole, only the user can read it: a temporary name in the same folder, then a rename. */
export function writeAtomic(dir: string, name: string, data: string): void {
  const tmp = join(dir, `.tmp-${randomBytes(6).toString("hex")}`);
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, join(dir, name));
}

/** Put an item in an inbox, and give it with its new id. */
export function writeItem(dir: string, item: Omit<Item, "id" | "received" | "claimedBy">, now = Date.now()): Item {
  ensureInbox(dir);
  const full: Item = { ...item, id: `${now}-${randomBytes(4).toString("hex")}`, received: now };
  writeAtomic(dir, `${full.id}.json`, JSON.stringify(full));
  return full;
}

function readItem(file: string): Item | null {
  try {
    const item: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof item === "object" && item !== null && isItemId(Reflect.get(item, "id")) ? (item as Item) : null;
  } catch {
    return null;
  }
}

function idsIn(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json") && isItemId(name.slice(0, -5)))
      .map((name) => name.slice(0, -5))
      .sort();
  } catch {
    return [];
  }
}

/** The items nobody has claimed, oldest first. */
export function pendingItems(dir: string): Item[] {
  return idsIn(dir)
    .map((id) => readItem(join(dir, `${id}.json`)))
    .filter((item): item is Item => item !== null);
}

/** Put a claimed item back among the pending, in whichever inbox holds it. A rename, so of two releasers one moves it. */
export function releaseItem(id: string): void {
  if (!isItemId(id)) return;
  const root = join(knobsHome(), "inbox");
  let keys: string[];
  try {
    keys = readdirSync(root);
  } catch {
    return;
  }
  for (const key of keys) {
    const taken = join(root, key, "taken");
    const item = readItem(join(taken, `${id}.json`));
    if (item === null) continue;
    try {
      const { claimedBy: _, ...unclaimed } = item;
      writeAtomic(taken, `${id}.json`, JSON.stringify(unclaimed));
      renameSync(join(taken, `${id}.json`), join(root, key, `${id}.json`));
      return;
    } catch {
      // Not claimed in this inbox.
    }
  }
}

/** A claimed item, or null with none. */
export function takenItem(dir: string, id: string): Item | null {
  return isItemId(id) ? readItem(join(dir, "taken", `${id}.json`)) : null;
}

/** A claimed item, and whether it is the claimer's own. */
export interface Claim {
  item: Item;
  mine: boolean;
}

/**
 * Claim an item for `by`: move it into `taken/` and write `claimedBy` in it.
 * The rename decides, so of two claimers one gets it. One already taken is
 * given again with `mine` true where `by` took it, so an agent can read it
 * twice, or where `gone` says its taker no longer runs, and then `by` takes
 * it over. Null for none.
 */
export function claimItem(dir: string, id: string, by: number, gone: (claimedBy: Item["claimedBy"]) => boolean = () => false): Claim | null {
  if (!isItemId(id)) return null;
  const taken = join(dir, "taken", `${id}.json`);
  let won = false;
  try {
    renameSync(join(dir, `${id}.json`), taken);
    won = true;
  } catch {
    // Taken already, by this agent or another, or not there at all.
  }
  const item = readItem(taken);
  if (!item) return null;
  if (!won && item.claimedBy === by) return { item, mine: true };
  if (!won && (item.claimedBy === undefined || !gone(item.claimedBy))) return { item, mine: false };
  const claimed: Item = { ...item, claimedBy: by };
  writeAtomic(join(dir, "taken"), `${id}.json`, JSON.stringify(claimed));
  return { item: claimed, mine: true };
}

/** Move an item, claimed or not, into `done/` with a note. False where there is no such item. */
export function markDone(dir: string, id: string, note?: string, now = Date.now()): boolean {
  if (!isItemId(id)) return false;
  ensureInbox(dir);
  const done = join(dir, "done", `${id}.json`);
  let moved = false;
  for (const from of [join(dir, "taken", `${id}.json`), join(dir, `${id}.json`)]) {
    try {
      renameSync(from, done);
      moved = true;
      break;
    } catch {
      // Not here; try the next place.
    }
  }
  if (!moved) return false;
  const item = readItem(done);
  if (item) writeAtomic(join(dir, "done"), `${id}.json`, JSON.stringify({ ...item, done: now, ...(note ? { note } : {}) }));
  return true;
}

/** Remove the items, and the temporary files a crash left, older than `keep`, from all three folders. */
export function prune(dir: string, keep = KEEP, now = Date.now()): number {
  let removed = 0;
  for (const folder of [dir, join(dir, "taken"), join(dir, "done")]) {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      const isItem = name.endsWith(".json") && isItemId(name.slice(0, -5));
      if (!isItem && !name.startsWith(".tmp-")) continue;
      const file = join(folder, name);
      try {
        const at = isItem ? Number(name.split("-")[0]) : statSync(file).mtimeMs;
        if (now - at <= keep) continue;
        rmSync(file, { force: true });
        removed += 1;
      } catch {
        // Gone already.
      }
    }
  }
  return removed;
}
