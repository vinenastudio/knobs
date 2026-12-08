import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RETRY } from "../src/mcp/http";
import { inboxDir, writeItem } from "../src/mcp/inbox";
import { DATA_LINE, DO_LINE } from "../src/mcp/render";

/** The Claude Code plugin's hook script. */
const HOOK = join(import.meta.dir, "../../../plugins/knobs/hooks/knobs-hook.mjs");

let home = "";
let built = "";
let bin = "";
const before = process.env.HOME;
const port = 20000 + Math.floor(Math.random() * 30000);
const running: ChildProcessWithoutNullStreams[] = [];

/** The cli, bundled for node as the package build does, so the test runs what `npx` runs. */
beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "knobs-mcp-home-"));
  built = mkdtempSync(join(tmpdir(), "knobs-mcp-cli-"));
  bin = mkdtempSync(join(tmpdir(), "knobs-mcp-bin-"));
  // A process named `claude`, as Claude Code's is, to run a server under.
  symlinkSync("/bin/sh", join(bin, "claude"));
  process.env.HOME = home;
  const result = await Bun.build({ entrypoints: [join(import.meta.dir, "../src/cli.ts")], outdir: built, target: "node", format: "esm" });
  if (!result.success) throw new Error(result.logs.join("\n"));
});

afterAll(() => {
  for (const one of running) one.kill();
  process.env.HOME = before;
  rmSync(home, { recursive: true, force: true });
  rmSync(built, { recursive: true, force: true });
  rmSync(bin, { recursive: true, force: true });
});

interface Server {
  /** The server, or the `claude` shell it runs under. */
  child: ChildProcessWithoutNullStreams;
  cwd: string;
  /** The next message the server writes that passes the test. */
  next: (test: (message: Record<string, unknown>) => boolean, ms?: number) => Promise<Record<string, unknown>>;
  send: (message: object) => void;
  request: (id: number, method: string, params?: object) => Promise<Record<string, unknown>>;
}

/**
 * Start a server. Not under Claude Code (`KNOBS_CLAUDE_PID=0`), unless
 * `underClaude`: then it runs under a shell named `claude`, found by its walk.
 * Hand mode needs `KNOBS_HAND=1` too, as the plugin sets it.
 */
function start(args: string[] = [], cwd = mkdtempSync(join(home, "project-")), env: Record<string, string> = {}, underClaude = false): Server {
  const fullEnv = { ...process.env, CLAUDE_PROJECT_DIR: "", HOME: home, KNOBS_PORT: String(port), KNOBS_CHANNEL: "", KNOBS_HAND: "", KNOBS_CLAUDE_PID: underClaude ? "" : "0", ...env };
  const child = underClaude
    ? spawn(join(bin, "claude"), ["-c", 'node "$0" mcp "$@"; true', join(built, "cli.js"), ...args], { cwd, env: fullEnv })
    : spawn("node", [join(built, "cli.js"), "mcp", ...args], { cwd, env: fullEnv });
  running.push(child);
  const seen: Record<string, unknown>[] = [];
  const waiting: (() => void)[] = [];
  let rest = "";
  child.stdout.on("data", (chunk: Buffer) => {
    rest += chunk.toString("utf8");
    const lines = rest.split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) seen.push(JSON.parse(line));
    for (const wake of waiting.splice(0)) wake();
  });
  const next: Server["next"] = (pass, ms = 5000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no message")), ms);
      const look = (): void => {
        const at = seen.findIndex(pass);
        if (at < 0) {
          waiting.push(look);
          return;
        }
        clearTimeout(timer);
        resolve(seen.splice(at, 1)[0] ?? {});
      };
      look();
    });
  const send = (message: object): void => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  };
  const request: Server["request"] = (id, method, params) => {
    send({ id, method, ...(params ? { params } : {}) });
    return next((message) => message.id === id);
  };
  return { child, cwd, next, send, request };
}

async function initialize(server: Server, protocolVersion = "2025-06-18"): Promise<Record<string, unknown>> {
  const answer = await server.request(1, "initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "0" } });
  server.send({ method: "notifications/initialized" });
  return answer;
}

function post(origin: string, page: string, text: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/items`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ type: "knobs.grab", origin, page, text, payload: null }),
  });
}

/** Wait until a hub answers on the port. */
async function hubUp(): Promise<void> {
  for (let i = 0; i < 250; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/items`, { method: "OPTIONS" })).ok) return;
    } catch {
      // Not yet.
    }
    await Bun.sleep(20);
  }
  throw new Error("no hub");
}

function textOf(answer: Record<string, unknown>): string {
  const result = answer.result as { content: { text: string }[] };
  return result.content.map((one) => one.text).join("\n");
}

function exited(server: Server): Promise<number | null> {
  return new Promise((resolve) => {
    if (server.child.exitCode !== null) resolve(server.child.exitCode);
    else server.child.once("exit", (code) => resolve(code));
  });
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(20);
  }
}

/** The pid of the server whose session file names `claude` as its Claude Code process. */
async function serverUnder(claude: number): Promise<number> {
  const dir = join(home, ".knobs", "sessions");
  let pid = 0;
  await until(() => {
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
      if (!name.endsWith(".json")) continue;
      const session = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (session.claude === claude) pid = session.pid;
    }
    return pid !== 0;
  });
  return pid;
}

/** A process that stands in for a Claude Code process through `KNOBS_CLAUDE_PID`, and outlives the servers under it. */
function standIn(): ChildProcessWithoutNullStreams {
  const child = spawn("sleep", ["60"]);
  running.push(child);
  return child;
}

/** The texts waiting in a hand folder, not in `shown/`. */
function textsIn(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".txt")) : [];
}

interface HookRun {
  child: ChildProcessWithoutNullStreams;
  done: Promise<{ code: number | null; stdout: string; stderr: string }>;
}

/** The plugin's hook, as the session of Claude Code process `claude` runs it. */
function hook(mode: string, claude: number, env: Record<string, string> = {}): HookRun {
  const child = spawn("node", [HOOK, mode], { env: { ...process.env, HOME: home, KNOBS_CHANNEL: "", KNOBS_HOOK_CLAUDE_PID: String(claude), ...env } });
  running.push(child);
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
  child.stdin.end("{}");
  return { child, done: new Promise((resolve) => child.on("close", (code) => resolve({ code, stdout, stderr }))) };
}

describe("knobs mcp", () => {
  test("initialize, tools, a POST that becomes a channel event with --channel, claim and done", async () => {
    const server = start(["--origin", "http://localhost:3000", "--channel"]);
    const init = await initialize(server);
    const result = init.result as { protocolVersion: string; capabilities: unknown; serverInfo: { name: string }; instructions: string };
    expect(result.protocolVersion).toBe("2025-06-18");
    expect(result.capabilities).toEqual({ tools: {}, experimental: { "claude/channel": {} } });
    expect(result.serverInfo.name).toBe("knobs");
    expect(result.instructions).toContain("pending_items");
    expect(result.instructions).toContain("<channel>");

    const tools = (await server.request(2, "tools/list")).result as { tools: { name: string }[] };
    expect(tools.tools.map((tool) => tool.name)).toEqual(["pending_items", "get_item", "mark_done", "serve_origin"]);
    expect(textOf(await server.request(3, "tools/call", { name: "pending_items", arguments: {} }))).toBe("No pending items.");

    await hubUp();
    const answer = await post("http://localhost:3000", "http://localhost:3000/pricing", "make the heading bigger\nsrc/app/page.tsx:12");
    expect(answer.status).toBe(200);
    const event = await server.next((message) => message.method === "notifications/claude/channel");
    const params = event.params as { content: string; meta: Record<string, string> };
    expect(params.meta.page).toBe("http://localhost:3000/pricing");
    expect(params.meta.item_id).toMatch(/^\d+-[0-9a-f]{8}$/);
    expect(params.content.startsWith(DATA_LINE)).toBe(true);
    expect(params.content.endsWith(DO_LINE)).toBe(true);
    expect(params.content).toContain("```text\npage: http://localhost:3000/pricing\n\nmake the heading bigger\nsrc/app/page.tsx:12\n```");
    const id = params.meta.item_id ?? "";

    // The channel claimed it before it told the agent, so it is no longer pending, and get_item gives it again.
    expect(textOf(await server.request(4, "tools/call", { name: "pending_items", arguments: {} }))).toBe("No pending items.");
    expect(textOf(await server.request(5, "tools/call", { name: "get_item", arguments: { id } }))).toBe(params.content);
    expect(textOf(await server.request(6, "tools/call", { name: "pending_items", arguments: {} }))).toBe("No pending items.");
    expect(textOf(await server.request(7, "tools/call", { name: "mark_done", arguments: { id, note: "done" } }))).toBe(`Done: ${id}.`);
    const missing = await server.request(8, "tools/call", { name: "get_item", arguments: { id: "../x" } });
    expect((missing.result as { isError?: boolean }).isError).toBe(true);
    expect(((await server.request(9, "nope")).error as { code: number }).code).toBe(-32601);

    const sessionFile = join(home, ".knobs", "sessions", `${server.child.pid}.json`);
    expect(existsSync(sessionFile)).toBe(true);
    // Not under Claude Code here (`KNOBS_CLAUDE_PID=0`): no hand folder either.
    expect(JSON.parse(readFileSync(sessionFile, "utf8")).claude).toBeNull();
    expect(existsSync(join(home, ".knobs", "hand", "0"))).toBe(false);
    server.child.stdin.end();
    expect(await exited(server)).toBe(0);
    expect(existsSync(sessionFile)).toBe(false);
  });

  test("serve_origin routes that origin's items here; a newer protocol is not negotiated", async () => {
    const server = start();
    const init = await initialize(server, "2026-07-28");
    expect((init.result as { protocolVersion: string }).protocolVersion).toBe("2025-06-18");
    const other = start(["--origin", "http://localhost:3000"]);
    await initialize(other);
    await hubUp();
    expect((await post("http://localhost:4000", "http://localhost:4000/", "x")).status).toBe(409);
    expect(textOf(await server.request(2, "tools/call", { name: "serve_origin", arguments: { origin: "http://localhost:4000/some/page" } }))).toContain("http://localhost:4000");
    expect((await post("http://localhost:4000", "http://localhost:4000/", "x")).status).toBe(200);
    expect(textOf(await server.request(3, "tools/call", { name: "pending_items", arguments: {} }))).toContain("http://localhost:4000/ x");
    other.child.stdin.end();
    server.child.stdin.end();
    await Promise.all([exited(other), exited(server)]);
  });

  test("two servers in one folder, no channel: each lists only its own items; one item, one taker", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const first = start(["--origin", "http://localhost:3000"], cwd);
    const init = await initialize(first);
    expect((init.result as { capabilities: unknown }).capabilities).toEqual({ tools: {} });
    expect((init.result as { instructions: string }).instructions).not.toContain("<channel>");
    const second = start(["--origin", "http://localhost:3000"], cwd);
    await initialize(second);
    await hubUp();
    // The hub sends it to the newest session that serves the origin, the second; the first does not list it.
    expect((await post("http://localhost:3000", "http://localhost:3000/", "one taker")).status).toBe(200);
    const listed = textOf(await second.request(2, "tools/call", { name: "pending_items", arguments: {} }));
    const id = /(\d{13,}-[0-9a-f]{8}) http:\/\/localhost:3000\/ one taker/.exec(listed)?.[1] ?? "";
    expect(id).not.toBe("");
    expect(textOf(await first.request(2, "tools/call", { name: "pending_items", arguments: {} }))).toBe("No pending items.");
    const answers = await Promise.all([
      first.request(3, "tools/call", { name: "get_item", arguments: { id } }),
      second.request(3, "tools/call", { name: "get_item", arguments: { id } }),
    ]);
    const errors = answers.map((answer) => (answer.result as { isError?: boolean }).isError === true);
    expect(errors.filter(Boolean)).toHaveLength(1);
    const loser = errors[0] ? first : second;
    const winner = errors[0] ? second : first;
    expect(textOf(answers[errors[0] ? 0 : 1] ?? {})).toContain("claimed by another session");
    expect(textOf(await winner.request(4, "tools/call", { name: "get_item", arguments: { id } }))).toContain("one taker");
    expect(textOf(await loser.request(4, "tools/call", { name: "mark_done", arguments: { id } }))).toBe(`Done: ${id}.`);
    await expect(first.next((message) => message.method === "notifications/claude/channel", 300)).rejects.toThrow();
    await expect(second.next((message) => message.method === "notifications/claude/channel", 300)).rejects.toThrow();
    const sessions = join(home, ".knobs", "sessions");
    expect(statSync(sessions).mode & 0o777).toBe(0o700);
    expect(statSync(join(sessions, `${first.child.pid}.json`)).mode & 0o777).toBe(0o600);
    first.child.stdin.end();
    second.child.stdin.end();
    await Promise.all([exited(first), exited(second)]);
  });

  test("two channel servers in one folder: only the one the item was sent to claims it and tells its agent", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const first = start(["--origin", "http://localhost:3000", "--channel"], cwd);
    await initialize(first);
    const second = start(["--origin", "http://localhost:3000"], cwd, { KNOBS_CHANNEL: "1" });
    const init = await initialize(second);
    expect((init.result as { capabilities: unknown }).capabilities).toEqual({ tools: {}, experimental: { "claude/channel": {} } });
    await hubUp();
    expect((await post("http://localhost:3000", "http://localhost:3000/", "to the newest")).status).toBe(200);
    const event = await second.next((message) => message.method === "notifications/claude/channel");
    const id = (event.params as { meta: Record<string, string> }).meta.item_id ?? "";
    await expect(first.next((message) => message.method === "notifications/claude/channel", 2 * 2000 + 500)).rejects.toThrow();
    const taken = await first.request(2, "tools/call", { name: "get_item", arguments: { id } });
    expect((taken.result as { isError?: boolean }).isError).toBe(true);
    expect(textOf(taken)).toContain("claimed by another session");
    first.child.stdin.end();
    second.child.stdin.end();
    await Promise.all([exited(first), exited(second)]);
  }, 15000);

  test("when the hub exits, another session takes the port over", async () => {
    const first = start(["--origin", "http://localhost:3000"]);
    await initialize(first);
    await hubUp();
    const second = start(["--origin", "http://localhost:4000"]);
    await initialize(second);
    first.child.stdin.end();
    await exited(first);
    await Bun.sleep(RETRY + 500);
    await hubUp();
    expect((await post("http://localhost:4000", "http://localhost:4000/", "after the handover")).status).toBe(200);
    second.child.stdin.end();
    await exited(second);
  }, 15000);

  test("under Claude Code, each server hands the items sent to it to its own session's hooks only", async () => {
    const hands = join(home, ".knobs", "hand");
    const dead = join(hands, String(2 ** 22 + 12346));
    mkdirSync(dead, { recursive: true });
    const cwd = mkdtempSync(join(home, "project-"));
    const a = start(["--origin", "http://localhost:3000"], cwd, { KNOBS_HAND: "1" }, true);
    await initialize(a);
    await Bun.sleep(20);
    const b = start(["--origin", "http://localhost:3000"], cwd, { KNOBS_HAND: "1" }, true);
    await initialize(b);
    const claudeA = a.child.pid ?? 0;
    const claudeB = b.child.pid ?? 0;
    // The session files name the `claude` process each server runs under.
    const serverA = await serverUnder(claudeA);
    const serverB = await serverUnder(claudeB);
    expect(serverA).not.toBe(serverB);
    const handA = join(hands, String(claudeA));
    const handB = join(hands, String(claudeB));
    expect(statSync(handA).mode & 0o777).toBe(0o700);
    expect(statSync(handB).mode & 0o777).toBe(0o700);
    expect(existsSync(dead)).toBe(false);

    // Both sessions wait at once; A's waiter does not replace B's.
    const waitB = hook("stop", claudeB, { KNOBS_STOP_WAIT_MS: "20000" });
    await until(() => existsSync(join(handB, "stop.pid")));
    const tokenB = readFileSync(join(handB, "stop.pid"), "utf8");
    const waitA = hook("stop", claudeA, { KNOBS_STOP_WAIT_MS: "3000" });
    await until(() => existsSync(join(handA, "stop.pid")));
    expect(readFileSync(join(handB, "stop.pid"), "utf8")).toBe(tokenB);

    // The hub sends it to the newest session that serves the origin, B, and only B's waiter wakes.
    await hubUp();
    expect((await post("http://localhost:3000", "http://localhost:3000/", "for b")).status).toBe(200);
    const woke = await waitB.done;
    expect(woke.code).toBe(2);
    expect(woke.stderr).toContain(DATA_LINE);
    expect(woke.stderr).toContain("```text\npage: http://localhost:3000/\n\nfor b\n```");
    expect(woke.stderr).toContain(DO_LINE);
    const id = /id: (\S+)/.exec(woke.stderr)?.[1] ?? "";
    expect(statSync(join(handB, "shown", `${id}.txt`)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(join(inboxDir(cwd), "taken", `${id}.json`), "utf8")).claimedBy).toBe(serverB);
    expect(await waitA.done).toMatchObject({ code: 0, stderr: "" });
    expect(await hook("tool", claudeA).done).toMatchObject({ code: 0, stdout: "" });
    expect(textOf(await b.request(2, "tools/call", { name: "get_item", arguments: { id } }))).toContain("for b");

    // An item whose server is gone goes to the newest session; pending_items lists it until the hooks show it.
    const orphan = writeItem(inboxDir(cwd), { type: "knobs.grab", origin: "http://localhost:3000", page: "http://localhost:3000/", text: "orphan", payload: null, to: 2 ** 22 + 12345 });
    await until(() => existsSync(join(handB, `${orphan.id}.txt`)));
    expect(existsSync(join(handA, `${orphan.id}.txt`))).toBe(false);
    expect(textOf(await b.request(3, "tools/call", { name: "pending_items", arguments: {} }))).toContain(`${orphan.id} http://localhost:3000/ orphan`);
    expect(textOf(await b.request(4, "tools/call", { name: "get_item", arguments: { id: orphan.id } }))).toContain("orphan");
    expect(existsSync(join(handB, `${orphan.id}.txt`))).toBe(false);

    // A long item is claimed too, and its line, with the id only, is shown once; then the waiter has nothing to wake for.
    expect((await post("http://localhost:3000", "http://localhost:3000/", "z".repeat(9500))).status).toBe(200);
    const long = await hook("stop", claudeB, { KNOBS_STOP_WAIT_MS: "5000" }).done;
    expect(long.code).toBe(2);
    const longId = /^knobs item (\S+) is long: call the knobs get_item tool with id \1\n$/.exec(long.stderr)?.[1] ?? "";
    expect(longId).not.toBe("");
    expect(JSON.parse(readFileSync(join(inboxDir(cwd), "taken", `${longId}.json`), "utf8")).claimedBy).toBe(serverB);
    expect(await hook("stop", claudeB, { KNOBS_STOP_WAIT_MS: "600" }).done).toMatchObject({ code: 0, stderr: "" });
    expect(textOf(await b.request(5, "tools/call", { name: "pending_items", arguments: {} }))).not.toContain(longId);
    expect(textOf(await a.request(5, "tools/call", { name: "get_item", arguments: { id: longId } }))).toContain("claimed by another session");
    expect(textOf(await b.request(6, "tools/call", { name: "get_item", arguments: { id: longId } }))).toContain("zzzz");

    a.child.stdin.end();
    b.child.stdin.end();
    expect(await Promise.all([exited(a), exited(b)])).toEqual([0, 0]);
  }, 20000);

  test("under Claude Code without KNOBS_HAND (claude mcp add), the server hands nothing and leaves items unclaimed", async () => {
    const server = start(["--origin", "http://localhost:5100"], undefined, {}, true);
    await initialize(server);
    const claude = server.child.pid ?? 0;
    const pid = await serverUnder(claude);
    await hubUp();
    expect((await post("http://localhost:5100", "http://localhost:5100/", "left for pending_items")).status).toBe(200);
    await Bun.sleep(2000 + 500);
    expect(existsSync(join(home, ".knobs", "hand", String(claude)))).toBe(false);
    expect(JSON.parse(readFileSync(join(home, ".knobs", "sessions", `${pid}.json`), "utf8"))).toMatchObject({ claude, hand: false, channel: false });
    expect(readdirSync(join(inboxDir(server.cwd), "taken"))).toEqual([]);
    expect(textOf(await server.request(2, "tools/call", { name: "pending_items", arguments: {} }))).toContain("left for pending_items");
    server.child.stdin.end();
    await exited(server);
  }, 10000);

  test("an orphan waiting when a hand server starts is handed to it; orphans go to the newest session that hands them over", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const orphan = (text: string) => writeItem(inboxDir(cwd), { type: "knobs.grab", origin: "http://localhost:3000", page: "http://localhost:3000/", text, payload: null, to: 2 ** 22 + 12345 });
    const early = orphan("before start");
    const a = start([], cwd, { KNOBS_HAND: "1" }, true);
    await initialize(a);
    const handA = join(home, ".knobs", "hand", String(a.child.pid));
    await until(() => existsSync(join(handA, `${early.id}.txt`)));
    // B is newer but only pulls, so A, which hands items over, still owns the orphans.
    const b = start([], cwd);
    await initialize(b);
    const late = orphan("after b");
    await until(() => existsSync(join(handA, `${late.id}.txt`)));
    // Both are claimed by A, which runs, so B does not list them.
    expect(textOf(await b.request(2, "tools/call", { name: "pending_items", arguments: {} }))).toBe("No pending items.");
    expect(textOf(await a.request(2, "tools/call", { name: "pending_items", arguments: {} }))).toContain("after b");
    a.child.stdin.end();
    b.child.stdin.end();
    await Promise.all([exited(a), exited(b)]);
  }, 15000);

  test("an item the hooks showed counts as delivered: a new server, under the same claude or another, does not hand it again", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const claude = standIn();
    const stand = { KNOBS_HAND: "1", KNOBS_CLAUDE_PID: String(claude.pid) };
    const a = start(["--origin", "http://localhost:5300"], cwd, stand);
    await initialize(a);
    const hand = join(home, ".knobs", "hand", String(claude.pid));
    await hubUp();
    expect((await post("http://localhost:5300", "http://localhost:5300/", "shown once")).status).toBe(200);
    await until(() => textsIn(hand).length === 1);
    const id = (textsIn(hand)[0] ?? "").slice(0, -4);
    expect((await hook("prompt", claude.pid ?? 0).done).stdout).toContain("shown once");
    a.child.stdin.end();
    await exited(a);
    // A /mcp reconnect under the same claude, and a hand server of another session in the folder, the newest.
    const again = start([], cwd, stand);
    await initialize(again);
    const other = start([], cwd, { KNOBS_HAND: "1" }, true);
    await initialize(other);
    const otherHand = join(home, ".knobs", "hand", String(other.child.pid));
    await Bun.sleep(2000 + 500);
    expect(textsIn(hand)).toEqual([]);
    expect(textsIn(otherHand)).toEqual([]);
    expect(textOf(await again.request(2, "tools/call", { name: "pending_items", arguments: {} }))).not.toContain(id);
    expect(textOf(await other.request(2, "tools/call", { name: "pending_items", arguments: {} }))).not.toContain(id);
    expect(await hook("prompt", claude.pid ?? 0).done).toMatchObject({ code: 0, stdout: "" });
    again.child.stdin.end();
    other.child.stdin.end();
    await Promise.all([exited(again), exited(other)]);
  }, 15000);

  test("a server that dies while its claude runs leaves the item it handed for the hooks, shown once", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const claude = standIn();
    const stand = { KNOBS_HAND: "1", KNOBS_CLAUDE_PID: String(claude.pid) };
    const a = start(["--origin", "http://localhost:5400"], cwd, stand);
    await initialize(a);
    const hand = join(home, ".knobs", "hand", String(claude.pid));
    await hubUp();
    expect((await post("http://localhost:5400", "http://localhost:5400/", "unshown at the crash")).status).toBe(200);
    await until(() => textsIn(hand).length === 1);
    const id = (textsIn(hand)[0] ?? "").slice(0, -4);
    process.kill(a.child.pid ?? 0, "SIGKILL");
    await exited(a);
    const again = start([], cwd, stand);
    await initialize(again);
    await Bun.sleep(2000 + 500);
    // Nobody takes it over: it still waits for this session's hooks, claimed by the server that died.
    expect(textsIn(hand)).toEqual([`${id}.txt`]);
    expect(JSON.parse(readFileSync(join(inboxDir(cwd), "taken", `${id}.json`), "utf8")).claimedBy).toBe(a.child.pid);
    expect(textOf(await again.request(2, "tools/call", { name: "pending_items", arguments: {} }))).toContain(id);
    expect((await hook("prompt", claude.pid ?? 0).done).stdout).toContain("unshown at the crash");
    expect(await hook("prompt", claude.pid ?? 0).done).toMatchObject({ code: 0, stdout: "" });
    again.child.stdin.end();
    await exited(again);
  }, 15000);

  test("an item a dead claude never showed goes back to pending, and a running hand server hands it once", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const claude = standIn();
    const a = start(["--origin", "http://localhost:5500"], cwd, { KNOBS_HAND: "1", KNOBS_CLAUDE_PID: String(claude.pid) });
    await initialize(a);
    // B is the newest session that hands items over, so it owns the orphans.
    const b = start([], cwd, { KNOBS_HAND: "1" }, true);
    await initialize(b);
    const claudeB = b.child.pid ?? 0;
    const serverB = await serverUnder(claudeB);
    const hand = join(home, ".knobs", "hand", String(claude.pid));
    const handB = join(home, ".knobs", "hand", String(claudeB));
    await hubUp();
    expect((await post("http://localhost:5500", "http://localhost:5500/", "never shown")).status).toBe(200);
    await until(() => textsIn(hand).length === 1);
    const id = (textsIn(hand)[0] ?? "").slice(0, -4);
    process.kill(a.child.pid ?? 0, "SIGKILL");
    await exited(a);
    const dead = new Promise((resolve) => claude.once("exit", resolve));
    claude.kill();
    await dead;
    // B's poll prunes the dead claude's folder, which puts the item back, and then claims it and hands it.
    await until(() => textsIn(handB).includes(`${id}.txt`), 6000);
    expect(existsSync(hand)).toBe(false);
    expect(JSON.parse(readFileSync(join(inboxDir(cwd), "taken", `${id}.json`), "utf8")).claimedBy).toBe(serverB);
    expect((await hook("prompt", claudeB).done).stdout).toContain("never shown");
    await Bun.sleep(2000 + 500);
    expect(textsIn(handB)).toEqual([]);
    expect(await hook("prompt", claudeB).done).toMatchObject({ code: 0, stdout: "" });
    b.child.stdin.end();
    await exited(b);
  }, 20000);

  test("an item a hand server claimed and never showed is back in play when that server and its claude die", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const a = start(["--origin", "http://localhost:5200"], cwd, { KNOBS_HAND: "1" }, true);
    await initialize(a);
    const claudeA = a.child.pid ?? 0;
    const serverA = await serverUnder(claudeA);
    await hubUp();
    expect((await post("http://localhost:5200", "http://localhost:5200/", "survives a crash")).status).toBe(200);
    const handA = join(home, ".knobs", "hand", String(claudeA));
    await until(() => existsSync(handA) && readdirSync(handA).some((name) => name.endsWith(".txt")));
    const id = (readdirSync(handA).find((name) => name.endsWith(".txt")) ?? "").slice(0, -4);
    expect(JSON.parse(readFileSync(join(inboxDir(cwd), "taken", `${id}.json`), "utf8")).claimedBy).toBe(serverA);
    // The server dies without a word, then its claude.
    process.kill(serverA, "SIGKILL");
    await exited(a);
    const b = start([], cwd);
    await initialize(b);
    // B prunes the dead claude's hand folder when it starts, and puts the item it never showed back among the pending.
    expect(existsSync(join(inboxDir(cwd), `${id}.json`))).toBe(true);
    expect(textOf(await b.request(2, "tools/call", { name: "pending_items", arguments: {} }))).toContain(`${id} http://localhost:5200/ survives a crash`);
    expect(textOf(await b.request(3, "tools/call", { name: "get_item", arguments: { id } }))).toContain("survives a crash");
    expect(JSON.parse(readFileSync(join(inboxDir(cwd), "taken", `${id}.json`), "utf8")).claimedBy).toBe(b.child.pid);
    expect(existsSync(handA)).toBe(false);
    b.child.stdin.end();
    await exited(b);
  }, 15000);

  test("a channel server under Claude Code sends channel events and hands nothing", async () => {
    const server = start(["--origin", "http://localhost:5000", "--channel"], undefined, {}, true);
    await initialize(server);
    expect(await serverUnder(server.child.pid ?? 0)).toBeGreaterThan(0);
    await hubUp();
    expect((await post("http://localhost:5000", "http://localhost:5000/", "by channel")).status).toBe(200);
    const event = await server.next((message) => message.method === "notifications/claude/channel");
    expect((event.params as { content: string }).content).toContain("by channel");
    expect(existsSync(join(home, ".knobs", "hand", String(server.child.pid)))).toBe(false);
    server.child.stdin.end();
    await exited(server);
  });

  test("a bad flag exits 1", async () => {
    const server = start(["--nope"]);
    expect(await exited(server)).toBe(1);
  });
});
