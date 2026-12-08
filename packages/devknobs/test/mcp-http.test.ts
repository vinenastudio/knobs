import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { allowedHost, allowedOrigin, EXTENSION_ID, extensionIds, MAX_BODY, MAX_PAGE, MAX_TEXT, parseItem, RATE, startHub } from "../src/mcp/http";
import { inboxDir, pendingItems } from "../src/mcp/inbox";
import { orphanOwner, removeSession, route, type Session, saveSession, sessionsDir } from "../src/mcp/sessions";

let home = "";
const before = process.env.HOME;
const port = 20000 + Math.floor(Math.random() * 30000);
let stop: () => void = () => {};
const sleepers: ChildProcess[] = [];

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "knobs-mcp-home-"));
  process.env.HOME = home;
  stop = startHub(port, { KNOBS_EXTENSION_IDS: "abcdefghijklmnopabcdefghijklmnop" });
  for (let i = 0; i < 50; i += 1) {
    if ((await call("OPTIONS", "/items")).status === 204) break;
    await Bun.sleep(20);
  }
});

afterAll(() => {
  stop();
  for (const one of sleepers) one.kill();
  process.env.HOME = before;
  rmSync(home, { recursive: true, force: true });
});

afterEach(() => {
  rmSync(sessionsDir(), { recursive: true, force: true });
});

/** A session in its own folder, for a process that lives until the tests end. */
function session(origins: string[], started = Date.now(), extensions: string[] = []): Session {
  const sleeper = spawn("sleep", ["60"], { stdio: "ignore" });
  sleepers.push(sleeper);
  const cwd = mkdtempSync(join(home, "project-"));
  const one: Session = { pid: sleeper.pid ?? 0, cwd, inbox: inboxDir(cwd), origins, extensions, started };
  saveSession(one);
  return one;
}

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A request with exactly these headers; `Host` defaults to the hub's own. */
function call(method: string, path: string, headers: Record<string, string> = {}, body?: string | Buffer): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const json = { "Content-Type": "application/json" };
const item = (page: string, extra: object = {}): string => JSON.stringify({ type: "knobs.grab", page, text: "make it red", payload: { content: "make it red" }, ...extra });

describe("route", () => {
  const a: Session = { pid: 1, cwd: "/a", inbox: "", origins: ["http://localhost:3000"], extensions: [], started: 1 };
  const b: Session = { pid: 2, cwd: "/b", inbox: "", origins: ["http://localhost:3000", "https://web.localhost"], extensions: [], started: 2 };
  const bare: Session = { pid: 3, cwd: "/c", inbox: "", origins: [], extensions: [], started: 3 };
  test("the newest session serving the origin, else the only one when it serves none, else none", () => {
    expect(route([a, b], "http://localhost:3000")).toBe(b);
    expect(route([a, b], "https://web.localhost")).toBe(b);
    expect(route([bare], "http://localhost:4000")).toBe(bare);
    expect(route([a], "http://localhost:4000")).toBeNull();
    expect(route([a, bare], "http://localhost:4000")).toBeNull();
    expect(route([a, b], "http://localhost:4000")).toBeNull();
    expect(route([], "http://localhost:3000")).toBeNull();
  });
});

describe("parseItem", () => {
  test("a page on another origin than the body's is an origin mismatch", () => {
    const body = (extra: object): string => JSON.stringify({ type: "knobs.grab", text: "x", ...extra });
    expect(parseItem(body({ origin: "http://localhost:3000", page: "http://localhost:4000/" }), `chrome-extension://${EXTENSION_ID}`)).toBe("origin mismatch");
    expect(parseItem(body({ origin: "http://localhost:3000", page: "http://localhost:3000/a" }), undefined)).toMatchObject({ origin: "http://localhost:3000", page: "http://localhost:3000/a" });
    expect(parseItem(body({ origin: "http://localhost:3000" }), undefined)).toMatchObject({ origin: "http://localhost:3000", page: "http://localhost:3000" });
  });

  test("a page address over 2 KB is refused", () => {
    const page = (length: number): string => `http://localhost:3000/${"a".repeat(length - "http://localhost:3000/".length)}`;
    expect(parseItem(JSON.stringify({ type: "knobs.grab", text: "x", page: page(MAX_PAGE) }), undefined)).toMatchObject({ page: page(MAX_PAGE) });
    expect(parseItem(JSON.stringify({ type: "knobs.grab", text: "x", page: page(MAX_PAGE + 1) }), undefined)).toBe("page too long");
  });
});

describe("orphanOwner", () => {
  const base = { cwd: "/a", origins: [], extensions: [] };
  const pull: Session = { ...base, pid: 1, inbox: "in", started: 3 };
  const hand: Session = { ...base, pid: 2, inbox: "in", started: 2, hand: true };
  const channel: Session = { ...base, pid: 3, inbox: "in", started: 1, channel: true };
  const elsewhere: Session = { ...base, pid: 4, inbox: "other", started: 4, hand: true };
  test("the newest session in the inbox that hands items over itself, else the newest", () => {
    expect(orphanOwner([pull, hand, channel, elsewhere], "in")).toBe(hand);
    expect(orphanOwner([pull, channel], "in")).toBe(channel);
    expect(orphanOwner([pull, elsewhere], "in")).toBe(pull);
    expect(orphanOwner([elsewhere], "in")).toBeNull();
  });
});

describe("checks", () => {
  test("Host must be the hub itself", () => {
    expect(allowedHost(`127.0.0.1:${port}`, port)).toBe(true);
    expect(allowedHost(`localhost:${port}`, port)).toBe(true);
    expect(allowedHost(`evil.com:${port}`, port)).toBe(false);
    expect(allowedHost("127.0.0.1", port)).toBe(false);
    expect(allowedHost(undefined, port)).toBe(false);
  });

  test("Origin is none, knobs' extension or a local page", () => {
    const ids = extensionIds({ KNOBS_EXTENSION_IDS: "abcdefghijklmnopabcdefghijklmnop, bad" });
    expect(ids.has(EXTENSION_ID)).toBe(true);
    expect(ids.size).toBe(2);
    for (const origin of [undefined, `chrome-extension://${EXTENSION_ID}`, "chrome-extension://abcdefghijklmnopabcdefghijklmnop", "http://localhost:3000", "https://knobs.localhost", "http://127.0.0.1:8080", "http://[::1]:5173"]) {
      expect(allowedOrigin(origin, ids)).toBe(true);
    }
    for (const origin of ["null", "https://evil.com", "http://localhost.evil.com", "chrome-extension://ppppppppppppppppppppppppppppppppp", "chrome-extension://pppppppppppppppppppppppppppppppp", "file://", "http://localhost:3000/path"]) {
      expect(allowedOrigin(origin, ids)).toBe(false);
    }
  });
});

describe("hub", () => {
  test("a rebound Host or a foreign Origin is refused", async () => {
    session(["http://localhost:3000"]);
    expect((await call("POST", "/items", { ...json, Host: `evil.com:${port}` }, item("http://localhost:3000/"))).status).toBe(403);
    expect((await call("POST", "/items", { ...json, Origin: "https://evil.com" }, item("http://localhost:3000/"))).status).toBe(403);
    expect((await call("POST", "/items", { ...json, Origin: "chrome-extension://pppppppppppppppppppppppppppppppp" }, item("http://localhost:3000/"))).status).toBe(403);
  });

  test("preflight answers allowed origins only", async () => {
    const ok = await call("OPTIONS", "/items", { Origin: "http://localhost:3000", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" });
    expect(ok.status).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(ok.headers["access-control-allow-headers"]).toBe("Content-Type");
    const ext = await call("OPTIONS", "/items", { Origin: `chrome-extension://${EXTENSION_ID}` });
    expect(ext.headers["access-control-allow-origin"]).toBe(`chrome-extension://${EXTENSION_ID}`);
    const no = await call("OPTIONS", "/items", { Origin: "https://evil.com", "Access-Control-Request-Method": "POST" });
    expect(no.status).toBe(403);
    expect(no.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test("an item goes to the session serving its origin", async () => {
    const a = session(["http://localhost:3000"], 1);
    const b = session(["http://localhost:4000"], 2);
    const answer = await call("POST", "/items", { ...json, Origin: "http://localhost:4000" }, item("http://localhost:4000/pricing"));
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ ok: true, session: { cwd: basename(b.cwd) } });
    expect(answer.headers["access-control-allow-origin"]).toBe("http://localhost:4000");
    expect(pendingItems(a.inbox)).toEqual([]);
    const [got] = pendingItems(b.inbox);
    expect(got?.page).toBe("http://localhost:4000/pricing");
    expect(got?.origin).toBe("http://localhost:4000");
    expect(got?.text).toBe("make it red");
    expect(got?.to).toBe(b.pid);
  });

  test("a page cannot send for another origin; the extension can", async () => {
    const one = session(["http://localhost:3000"]);
    const spoof = await call("POST", "/items", { ...json, Origin: "http://localhost:4000" }, item("http://localhost:3000/"));
    expect(spoof.status).toBe(400);
    expect(JSON.parse(spoof.body)).toEqual({ error: "origin mismatch" });
    const byBody = await call("POST", "/items", { ...json, Origin: "http://localhost:4000" }, item("http://localhost:4000/", { origin: "http://localhost:3000" }));
    expect(byBody.status).toBe(400);
    expect(pendingItems(one.inbox)).toEqual([]);
    expect((await call("POST", "/items", { ...json, Origin: `chrome-extension://${EXTENSION_ID}` }, item("http://localhost:3000/"))).status).toBe(200);
  });

  test("an extension id is allowed while a live session names it", async () => {
    const id = "bcdefghijklmnopabcdefghijklmnopa";
    const ext = { ...json, Origin: `chrome-extension://${id}` };
    expect((await call("POST", "/items", ext, item("http://localhost:3000/"))).status).toBe(403);
    const one = session(["http://localhost:3000"], Date.now(), [id]);
    expect((await call("POST", "/items", ext, item("http://localhost:3000/"))).status).toBe(200);
    removeSession(one.pid);
    expect((await call("POST", "/items", ext, item("http://localhost:3000/"))).status).toBe(403);
  });

  test("text over 32 KB is 413; more than 30 items a minute from one origin is 429", async () => {
    const one = session(["http://localhost:7000", "http://localhost:7001"]);
    const big = await call("POST", "/items", json, item("http://localhost:7000/", { text: "a".repeat(MAX_TEXT + 1) }));
    expect(big.status).toBe(413);
    expect(JSON.parse(big.body)).toEqual({ error: "too big" });
    expect((await call("POST", "/items", json, item("http://localhost:7000/", { text: "a".repeat(MAX_TEXT) }))).status).toBe(200);
    for (let i = 1; i < RATE; i += 1) expect((await call("POST", "/items", json, item("http://localhost:7000/"))).status).toBe(200);
    const over = await call("POST", "/items", json, item("http://localhost:7000/"));
    expect(over.status).toBe(429);
    expect(pendingItems(one.inbox)).toHaveLength(RATE);
    expect((await call("POST", "/items", json, item("http://localhost:7001/"))).status).toBe(200);
  });

  test("with no match, the only session gets it where it serves no origin; else 409", async () => {
    const only = session([]);
    const answer = await call("POST", "/items", json, item("http://localhost:5173/"));
    expect(answer.status).toBe(200);
    expect(pendingItems(only.inbox)).toHaveLength(1);
    session(["http://localhost:3000"]);
    const two = await call("POST", "/items", json, item("http://localhost:5173/"));
    expect(two.status).toBe(409);
    expect(JSON.parse(two.body)).toEqual({ error: "no session" });
    removeSession(only.pid);
    const registered = await call("POST", "/items", json, item("http://localhost:5173/"));
    expect(registered.status).toBe(409);
    expect(pendingItems(only.inbox)).toHaveLength(1);
  });

  test("with no session at all, 409", async () => {
    expect((await call("POST", "/items", json, item("http://localhost:3000/"))).status).toBe(409);
  });

  test("a dead session is ignored and its file removed", async () => {
    const live = session(["http://localhost:3000"]);
    saveSession({ pid: 2 ** 22 + 12345, cwd: home, inbox: "", origins: ["http://localhost:3000"], extensions: [], started: Date.now() + 1000 });
    const answer = await call("POST", "/items", json, item("http://localhost:3000/"));
    expect(JSON.parse(answer.body).session.cwd).toBe(basename(live.cwd));
    expect(readdirSync(sessionsDir())).toEqual([`${live.pid}.json`]);
    removeSession(live.pid);
  });

  test("there is no GET /sessions", async () => {
    session(["http://localhost:3000"]);
    expect((await call("GET", "/sessions")).status).toBe(404);
  });

  test("bodies over the cap, non-json and bad items are refused", async () => {
    session(["http://localhost:3000"]);
    expect((await call("POST", "/items", json, Buffer.alloc(MAX_BODY + 1, 32))).status).toBe(413);
    expect((await call("POST", "/items", { "Content-Type": "text/plain" }, item("http://localhost:3000/"))).status).toBe(415);
    expect((await call("POST", "/items", json, "{")).status).toBe(400);
    expect((await call("POST", "/items", json, JSON.stringify({ type: "other", page: "http://localhost:3000/", text: "x" }))).status).toBe(400);
    expect((await call("POST", "/items", json, item("http://localhost:3000/", { text: " ", payload: null }))).status).toBe(400);
    expect((await call("GET", "/items")).status).toBe(405);
    expect((await call("GET", "/nope")).status).toBe(404);
  });
});
