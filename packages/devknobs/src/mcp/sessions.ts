/**
 * The agents' sessions running now: one `knobs mcp` process each, a file
 * `~/.knobs/sessions/<pid>.json` that says which folder it works in and which
 * page origins it serves. The hub reads them to route what a page sends, and
 * lets the extensions any of them names send.
 */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { inboxDir, knobsHome, privateDirs, writeAtomic } from "./inbox";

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
    if (!Number.isInteger(pid) || typeof cwd !== "string" || !Array.isArray(origins)) return null;
    return {
      pid: pid as number,
      cwd,
      // From the folder, not the file, so a session file cannot point the hub elsewhere.
      inbox: inboxDir(cwd),
      origins: origins.filter((origin): origin is string => typeof origin === "string"),
      extensions: Array.isArray(extensions) ? extensions.filter((id): id is string => typeof id === "string" && EXTENSION_ID_PATTERN.test(id)) : [],
      started: typeof started === "number" ? started : 0,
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
 * The session a page's item goes to: the newest that serves its origin,
 * else the only session there is, else null.
 */
export function route(sessions: readonly Session[], origin: string): Session | null {
  const serving = sessions.filter((session) => session.origins.includes(origin)).sort((a, b) => b.started - a.started);
  if (serving[0]) return serving[0];
  return sessions.length === 1 ? (sessions[0] ?? null) : null;
}
