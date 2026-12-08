/**
 * The hub: a small HTTP inbox on 127.0.0.1 that pages and the extension send
 * items to. Every `knobs mcp` process tries to bind its port; the first one
 * that does is the hub and routes each item to the right session's inbox,
 * the others try again every few seconds, so one takes over when it exits.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename } from "node:path";
import process from "node:process";
import { writeItem } from "./inbox";
import { EXTENSION_ID_PATTERN, isLocalOrigin, liveSessions, originOf, route } from "./sessions";

/** The hub's port, unless `KNOBS_PORT` says another. */
export const DEFAULT_PORT = 47816;

/** The knobs Chrome extension's id in the Chrome Web Store. */
export const EXTENSION_ID = "cpdmafeojnbdnnhldafobkaajiemcidj";

/** The most a request body may hold, in bytes. */
export const MAX_BODY = 256 * 1024;

/** The most an item's text may hold, in bytes. */
export const MAX_TEXT = 32 * 1024;

/** How many items one origin may send in `RATE_WINDOW` ms. */
export const RATE = 30;
export const RATE_WINDOW = 60_000;

/** How long a process that is not the hub waits before it tries the port again, in ms. */
export const RETRY = 3000;

/** The port from the environment, or the default. */
export function hubPort(env: NodeJS.ProcessEnv = process.env): number {
  const port = Number(env.KNOBS_PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

/** The extension ids in `KNOBS_EXTENSION_IDS`, a comma list. */
export function extraExtensionIds(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.KNOBS_EXTENSION_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => EXTENSION_ID_PATTERN.test(id));
}

/** The extension ids allowed to send: knobs' own and those in `KNOBS_EXTENSION_IDS`. */
export function extensionIds(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set([EXTENSION_ID, ...extraExtensionIds(env)]);
}

/** Whether a request's `Origin` may reach the hub: none, one of the extensions, or a page on this machine. */
export function allowedOrigin(origin: string | undefined, extensions: ReadonlySet<string>): boolean {
  if (origin === undefined) return true;
  const extension = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin);
  if (extension) return extensions.has(extension[1] ?? "");
  return isLocalOrigin(origin) && originOf(origin) === origin;
}

/** Whether a request's `Host` names the hub itself, so a rebound DNS name cannot reach it. */
export function allowedHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

/** The body as text, or null where it is longer than `MAX_BODY`. */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) over = true;
      else chunks.push(chunk);
    });
    req.on("end", () => resolve(over ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** An item from a request body, or the reason it is not one. */
export function parseItem(raw: string, requestOrigin: string | undefined): { origin: string; page: string; text: string; payload: unknown } | string {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return "bad json";
  }
  if (typeof body !== "object" || body === null) return "bad json";
  if (Reflect.get(body, "type") !== "knobs.grab") return "bad type";
  const payload: unknown = Reflect.get(body, "payload") ?? null;
  const rawPage: unknown = Reflect.get(body, "page");
  const rawOrigin: unknown = Reflect.get(body, "origin");
  const rawText: unknown = Reflect.get(body, "text");
  let page: string | null = null;
  if (typeof rawPage === "string" && originOf(rawPage)) page = new URL(rawPage).href;
  const origin = originOf(typeof rawOrigin === "string" ? rawOrigin : (page ?? requestOrigin ?? ""));
  if (!origin) return "bad origin";
  if (page && originOf(page) !== origin) return "origin mismatch";
  const content: unknown = typeof payload === "object" && payload !== null ? Reflect.get(payload, "content") : undefined;
  const text = typeof rawText === "string" ? rawText : typeof content === "string" ? content : "";
  if (text.trim() === "") return "no text";
  if (Buffer.byteLength(text, "utf8") > MAX_TEXT) return "too big";
  return { origin, page: page ?? origin, text, payload };
}

/** The hub's request handler. */
export function handler(port: number, env: NodeJS.ProcessEnv = process.env, log: (line: string) => void = () => {}) {
  const own = extensionIds(env);
  const sent = new Map<string, number[]>();
  /** Whether one more item from this origin fits under `RATE`; counts it where it does. */
  const take = (key: string): boolean => {
    const now = Date.now();
    const recent = (sent.get(key) ?? []).filter((at) => now - at < RATE_WINDOW);
    for (const [other, times] of sent) {
      if (other !== key && times.every((at) => now - at >= RATE_WINDOW)) sent.delete(other);
    }
    if (recent.length >= RATE) {
      sent.set(key, recent);
      return false;
    }
    recent.push(now);
    sent.set(key, recent);
    return true;
  };
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const origin = req.headers.origin;
    const fromExtension = origin?.startsWith("chrome-extension://") ?? false;
    // Any live session may let more extensions send, from its own KNOBS_EXTENSION_IDS.
    const extensions = fromExtension ? new Set([...own, ...liveSessions().flatMap((session) => session.extensions)]) : own;
    if (!allowedHost(req.headers.host, port) || !allowedOrigin(origin, extensions)) {
      send(res, 403, { error: "forbidden" });
      return;
    }
    const cors: Record<string, string> = origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {};
    const path = (req.url ?? "/").split("?", 1)[0];
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...cors,
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Private-Network": "true",
        "Access-Control-Max-Age": "600",
      });
      res.end();
      return;
    }
    if (path === "/sessions" && req.method === "GET") {
      send(res, 200, { sessions: liveSessions().map((session) => ({ cwd: basename(session.cwd), origins: session.origins })) }, cors);
      return;
    }
    if (path !== "/items") {
      send(res, 404, { error: "not found" }, cors);
      return;
    }
    if (req.method !== "POST") {
      send(res, 405, { error: "method" }, { ...cors, Allow: "POST" });
      return;
    }
    if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
      send(res, 415, { error: "json only" }, cors);
      return;
    }
    const raw = await readBody(req);
    if (raw === null) {
      send(res, 413, { error: "too large" }, cors);
      return;
    }
    const item = parseItem(raw, origin);
    if (typeof item === "string") {
      send(res, item === "too big" ? 413 : 400, { error: item }, cors);
      return;
    }
    // A page speaks only for itself; the extension sends for the page it runs on.
    if (origin !== undefined && !fromExtension && item.origin !== origin) {
      send(res, 400, { error: "origin mismatch" }, cors);
      return;
    }
    const session = route(liveSessions(), item.origin);
    if (!session) {
      send(res, 409, { error: "no session" }, cors);
      return;
    }
    if (!take(origin ?? item.origin)) {
      send(res, 429, { error: "too many" }, cors);
      return;
    }
    const written = writeItem(session.inbox, { type: "knobs.grab", ...item, to: session.pid });
    log(`item ${written.id} from ${item.origin} to ${session.cwd}`);
    send(res, 200, { ok: true, session: { cwd: basename(session.cwd) } }, cors);
  };
}

/**
 * Keep trying to be the hub: bind the port on 127.0.0.1, and while another
 * process has it, try again every `RETRY` ms. Gives a stop function.
 */
export function startHub(port: number, env: NodeJS.ProcessEnv = process.env, log: (line: string) => void = () => {}): () => void {
  let server: Server | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const handle = handler(port, env, log);
  const attempt = (): void => {
    if (stopped) return;
    const next = createServer((req, res) => {
      handle(req, res).catch(() => {
        if (!res.headersSent) send(res, 500, { error: "failed" });
        else res.end();
      });
    });
    next.once("error", (error) => {
      next.close();
      if (Reflect.get(error, "code") !== "EADDRINUSE") log(`hub: ${error.message}`);
      timer = setTimeout(attempt, RETRY);
      timer.unref();
    });
    next.listen(port, "127.0.0.1", () => {
      if (stopped) {
        next.close();
        return;
      }
      server = next;
      server.unref();
      log(`hub on 127.0.0.1:${port}`);
    });
  };
  attempt();
  return () => {
    stopped = true;
    clearTimeout(timer);
    server?.close();
    server?.closeAllConnections();
  };
}
