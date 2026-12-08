/**
 * The agents' sessions running now: one `knobs mcp` process each, a file
 * `~/.knobs/sessions/<pid>.json` that says which folder it works in and which
 * page origins it serves. The hub reads them to route what a page sends, and
 * lets the extensions any of them names send.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import process from "node:process";
import { inboxDir, isItemId, knobsHome, privateDirs, releaseItem, writeAtomic } from "./inbox";

export interface Session {
  pid: number;
  cwd: string;
  inbox: string;
  /** Page origins, such as `http://localhost:3000`. */
  origins: string[];
  /** The ids of more extensions it lets send, from its `KNOBS_EXTENSION_IDS`. */
  extensions: string[];
  /** When it started, in ms since the epoch. */
  started: number;
  /** The pid of the Claude Code process it runs under, the nearest `claude` above it, or null. The server hands its items to that session's hooks. */
  claude?: number | null;
  /** Whether it hands each new item to its agent at once: as a channel event, or to its session's plugin hooks. */
  channel?: boolean;
  hand?: boolean;
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/;

/** A Chrome extension id. */
export const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

/** Where the session files are. */
export function sessionsDir(): string {
  return join(knobsHome(), "sessions");
}

/** A page address or origin as its origin, such as `http://localhost:3000`, or null where it is not http(s). */
export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Whether an origin is http(s) on this machine: localhost, 127.0.0.1, [::1] or a `.localhost` name, any port. */
export function isLocalOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && LOCAL.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * The nearest process at or above `pid` whose command is `claude`, Claude
 * Code, walking parents with `ps` at most `depth` steps; null with none or
 * no `ps`. The same walk as `claudeAbove` in plugins/knobs/hooks/knobs-hook.mjs.
 */
export function claudeAbove(pid: number, depth = 12): number | null {
  let at = pid;
  for (let i = 0; i < depth && at > 1; i += 1) {
    let out: string;
    try {
      out = execFileSync("ps", ["-o", "ppid=,comm=", "-p", String(at)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return null;
    }
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(out);
    if (!match) return null;
    if (basename(match[2] ?? "") === "claude") return at;
    at = Number(match[1]);
  }
  return null;
}

/** Where the server under a Claude Code process puts the items it hands to that session, for the plugin's hooks. */
export function handDir(claude: number): string {
  return join(knobsHome(), "hand", String(claude));
}

/**
 * Remove the hand folders of Claude Code processes that no longer run. An item
 * handed to one and never shown goes back among the pending first, so another
 * session gets it; one the hooks showed was delivered and stays claimed. Of
 * two servers pruning at once, the one that removes a text releases its item.
 */
export function pruneHands(): void {
  const root = join(knobsHome(), "hand");
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name) || alive(Number(name))) continue;
    const dir = join(root, name);
    let texts: string[] = [];
    try {
      texts = readdirSync(dir).filter((text) => text.endsWith(".txt") && isItemId(text.slice(0, -4)));
    } catch {
      // Removed by another server first.
    }
    for (const text of texts) {
      try {
        unlinkSync(join(dir, text));
      } catch {
        continue;
      }
      releaseItem(text.slice(0, -4));
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Write a session's file whole. */
export function saveSession(session: Session): void {
  const dir = sessionsDir();
  privateDirs(knobsHome(), dir);
  writeAtomic(dir, `${session.pid}.json`, JSON.stringify(session));
}

/** Remove a session's file. */
export function removeSession(pid: number): void {
  rmSync(join(sessionsDir(), `${pid}.json`), { force: true });
}

/** Whether a process is running. One owned by another user counts. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && Reflect.get(error, "code") === "EPERM";
  }
}

function readSession(file: string): Session | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof raw !== "object" || raw === null) return null;
    const pid: unknown = Reflect.get(raw, "pid");
    const cwd: unknown = Reflect.get(raw, "cwd");
    const origins: unknown = Reflect.get(raw, "origins");
    const started: unknown = Reflect.get(raw, "started");
    const extensions: unknown = Reflect.get(raw, "extensions");
    const claude: unknown = Reflect.get(raw, "claude");
    if (!Number.isInteger(pid) || typeof cwd !== "string" || !Array.isArray(origins)) return null;
    return {
      pid: pid as number,
      cwd,
      // From the folder, not the file, so a session file cannot point the hub elsewhere.
      inbox: inboxDir(cwd),
      origins: origins.filter((origin): origin is string => typeof origin === "string"),
      extensions: Array.isArray(extensions) ? extensions.filter((id): id is string => typeof id === "string" && EXTENSION_ID_PATTERN.test(id)) : [],
      started: typeof started === "number" ? started : 0,
      claude: Number.isInteger(claude) ? (claude as number) : null,
      channel: Reflect.get(raw, "channel") === true,
      hand: Reflect.get(raw, "hand") === true,
    };
  } catch {
    return null;
  }
}

/** Every session whose process still runs. The files of the others are removed. */
export function liveSessions(): Session[] {
  const dir = sessionsDir();
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const live: Session[] = [];
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    const session = readSession(join(dir, name));
    if (!session) continue;
    if (alive(session.pid)) live.push(session);
    else removeSession(session.pid);
  }
  return live;
}

/**
 * The session in an inbox that owns the items whose session is gone: the
 * newest that hands items over itself (a channel, or hand mode), else the
 * newest, whose agent pulls them with `pending_items`.
 */
export function orphanOwner(sessions: readonly Session[], inbox: string): Session | null {
  const here = sessions.filter((session) => session.inbox === inbox).sort((a, b) => b.started - a.started);
  return here.find((session) => session.channel === true || session.hand === true) ?? here[0] ?? null;
}

/**
 * The session a page's item goes to: the newest that serves its origin,
 * else the only session there is when it serves no origin at all, else null.
 */
export function route(sessions: readonly Session[], origin: string): Session | null {
  const serving = sessions.filter((session) => session.origins.includes(origin)).sort((a, b) => b.started - a.started);
  if (serving[0]) return serving[0];
  const only = sessions.length === 1 ? sessions[0] : undefined;
  return only && only.origins.length === 0 ? only : null;
}
