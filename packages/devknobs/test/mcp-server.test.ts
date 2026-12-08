import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RETRY } from "../src/mcp/http";
import { DATA_LINE, DO_LINE } from "../src/mcp/render";
import { claudeAbove } from "../src/mcp/sessions";

let home = "";
let built = "";
const port = 20000 + Math.floor(Math.random() * 30000);
const running: ChildProcessWithoutNullStreams[] = [];

/** The cli, bundled for node as the package build does, so the test runs what `npx` runs. */
beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "knobs-mcp-home-"));
  built = mkdtempSync(join(tmpdir(), "knobs-mcp-cli-"));
  const result = await Bun.build({ entrypoints: [join(import.meta.dir, "../src/cli.ts")], outdir: built, target: "node", format: "esm" });
  if (!result.success) throw new Error(result.logs.join("\n"));
});

afterAll(() => {
  for (const one of running) one.kill();
  rmSync(home, { recursive: true, force: true });
  rmSync(built, { recursive: true, force: true });
});

interface Server {
  child: ChildProcessWithoutNullStreams;
  cwd: string;
  /** The next message the server writes that passes the test. */
  next: (test: (message: Record<string, unknown>) => boolean, ms?: number) => Promise<Record<string, unknown>>;
  send: (message: object) => void;
  request: (id: number, method: string, params?: object) => Promise<Record<string, unknown>>;
}

function start(args: string[] = [], cwd = mkdtempSync(join(home, "project-")), env: Record<string, string> = {}): Server {
  const child = spawn("node", [join(built, "cli.js"), "mcp", ...args], { cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: "", HOME: home, KNOBS_PORT: String(port), KNOBS_CHANNEL: "", ...env } });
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
      if ((await fetch(`http://127.0.0.1:${port}/sessions`)).ok) return;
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
    // The Claude Code process above the server, the one the plugin's hooks match: here the one above this test, if any.
    expect(JSON.parse(readFileSync(sessionFile, "utf8")).claude).toBe(claudeAbove(process.pid));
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

  test("two servers in one folder, no channel: one item, one taker", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    const first = start(["--origin", "http://localhost:3000"], cwd);
    const init = await initialize(first);
    expect((init.result as { capabilities: unknown }).capabilities).toEqual({ tools: {} });
    expect((init.result as { instructions: string }).instructions).not.toContain("<channel>");
    const second = start(["--origin", "http://localhost:3000"], cwd);
    await initialize(second);
    await hubUp();
    expect((await post("http://localhost:3000", "http://localhost:3000/", "one taker")).status).toBe(200);
    const listed = textOf(await first.request(2, "tools/call", { name: "pending_items", arguments: {} }));
    const id = /(\d{13,}-[0-9a-f]{8}) http:\/\/localhost:3000\/ one taker/.exec(listed)?.[1] ?? "";
    expect(id).not.toBe("");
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

  test("a bad flag exits 1", async () => {
    const server = start(["--nope"]);
    expect(await exited(server)).toBe(1);
  });
});
