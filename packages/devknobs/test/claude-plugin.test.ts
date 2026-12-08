import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inboxDir, writeItem } from "../src/mcp/inbox";

/** The Claude Code plugin's hook script, run with node as Claude Code runs it. */
const HOOK = join(import.meta.dir, "../../../plugins/knobs/hooks/knobs-hook.mjs");

let home = "";
let bin = "";
const before = process.env.HOME;
const running: ChildProcessWithoutNullStreams[] = [];

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "knobs-hook-home-"));
  bin = mkdtempSync(join(tmpdir(), "knobs-hook-bin-"));
  // A process named `claude`, as Claude Code's is, to run the hook under.
  symlinkSync("/bin/sh", join(bin, "claude"));
  process.env.HOME = home;
});

afterAll(() => {
  for (const one of running) one.kill();
  process.env.HOME = before;
  rmSync(home, { recursive: true, force: true });
  rmSync(bin, { recursive: true, force: true });
});

interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

interface Run {
  child: ChildProcessWithoutNullStreams;
  done: Promise<Result>;
}

function run(command: string, args: string[], input: object, env: Record<string, string>): Run {
  const started = performance.now();
  const child = spawn(command, args, { env: { ...process.env, HOME: home, KNOBS_CHANNEL: "", KNOBS_HOOK_CLAUDE_PID: "", ...env } });
  running.push(child);
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
  child.stdin.end(JSON.stringify(input));
  const done = new Promise<Result>((resolve) => {
    child.on("close", (code) => resolve({ code, stdout, stderr, ms: performance.now() - started }));
  });
  return { child, done };
}

/** The hook, as the session of Claude Code process `claude` runs it. */
function hook(mode: string, claude: number, input: object = {}, env: Record<string, string> = {}): Run {
  return run("node", [HOOK, mode], input, { KNOBS_HOOK_CLAUDE_PID: String(claude), ...env });
}

let nextClaude = 70000;

/** A Claude Code session's hand folder, as its knobs mcp makes it. */
function session(): { claude: number; dir: string } {
  nextClaude += 1;
  const dir = join(home, ".knobs", "hand", String(nextClaude));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { claude: nextClaude, dir };
}

let clock = 1_800_000_000_000;

/** What a knobs mcp hands over: a text file named by an item id. */
function hand(dir: string, text: string): string {
  clock += 1;
  const id = `${clock}-${Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0")}`;
  writeFileSync(join(dir, `${id}.txt`), text, { mode: 0o600 });
  return id;
}

function contextOf(result: Result): string {
  return JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(20);
  }
}

describe("the knobs hook", () => {
  test("prompt prints the texts handed to its session as additionalContext, each once", async () => {
    const { claude, dir } = session();
    const id = hand(dir, "knobs: the user sent a change\nmake the button blue");
    const first = await hook("prompt", claude, { hook_event_name: "UserPromptSubmit", session_id: "s-1", prompt: "hi" }).done;
    expect(first.code).toBe(0);
    const out = JSON.parse(first.stdout);
    expect(out.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
    expect(out.hookSpecificOutput.additionalContext).toBe("knobs: the user sent a change\nmake the button blue");
    expect(existsSync(join(dir, `${id}.txt`))).toBe(false);
    expect(existsSync(join(dir, "shown", `${id}.txt`))).toBe(true);
    expect(statSync(join(dir, "shown")).mode & 0o777).toBe(0o700);

    const again = await hook("prompt", claude).done;
    expect(again).toMatchObject({ code: 0, stdout: "" });
    const tool = await hook("tool", claude).done;
    expect(tool).toMatchObject({ code: 0, stdout: "" });
  });

  test("a session reads only its own folder", async () => {
    const a = session();
    const b = session();
    const id = hand(b.dir, "for b");
    expect(await hook("tool", a.claude).done).toMatchObject({ code: 0, stdout: "" });
    const out = await hook("tool", b.claude).done;
    expect(JSON.parse(out.stdout).hookSpecificOutput).toEqual({ additionalContext: "for b", hookEventName: "PostToolUse" });
    expect(readdirSync(join(b.dir, "shown"))).toEqual([`${id}.txt`]);
  });

  test("hands over at most about 9,000 characters; the rest wait for the next hook", async () => {
    const { claude, dir } = session();
    const ids = [1, 2, 3, 4].map((n) => hand(dir, `${n} ${"x".repeat(3000)}`));
    const first = contextOf(await hook("prompt", claude).done);
    expect(first.length).toBeLessThan(9000);
    expect(first.startsWith("1 x")).toBe(true);
    expect(first).toContain("\n\n2 x");
    expect(ids.map((id) => existsSync(join(dir, `${id}.txt`)))).toEqual([false, false, true, true]);
    const second = contextOf(await hook("prompt", claude).done);
    expect(second.startsWith("3 x")).toBe(true);
    expect(second).toContain("\n\n4 x");
  });

  test("tool with no ~/.knobs/hand exits 0 at once, silent, and runs no ps", async () => {
    const bare = mkdtempSync(join(tmpdir(), "knobs-hook-bare-"));
    const fake = mkdtempSync(join(tmpdir(), "knobs-hook-ps-"));
    const marker = join(fake, "ran");
    writeFileSync(join(fake, "ps"), `#!/bin/sh\ntouch "${marker}"\nexec /bin/ps "$@"\n`);
    chmodSync(join(fake, "ps"), 0o755);
    const env = { HOME: bare, KNOBS_HOOK_CLAUDE_PID: "", PATH: `${fake}:${process.env.PATH ?? ""}` };
    try {
      const none = await run("node", [HOOK, "tool"], {}, env).done;
      expect(none).toMatchObject({ code: 0, stdout: "", stderr: "" });
      expect(none.ms).toBeLessThan(1500);
      expect(existsSync(marker)).toBe(false);
      // With the folder there, the hook looks for its Claude Code process with ps.
      mkdirSync(join(bare, ".knobs", "hand"), { recursive: true });
      expect(await run("node", [HOOK, "tool"], {}, env).done).toMatchObject({ code: 0, stdout: "" });
      expect(existsSync(marker)).toBe(true);
    } finally {
      rmSync(bare, { recursive: true, force: true });
      rmSync(fake, { recursive: true, force: true });
    }
  });

  test("stop waits, then exits 2 with the text on stderr, and removes its waiter file", async () => {
    const { claude, dir } = session();
    const pidfile = join(dir, "stop.pid");
    const waiter = hook("stop", claude, { hook_event_name: "Stop" }, { KNOBS_STOP_WAIT_MS: "20000" });
    await until(() => existsSync(pidfile));
    expect(statSync(pidfile).mode & 0o777).toBe(0o600);
    await Bun.sleep(100);
    const id = hand(dir, "fix the header");
    const { code, stderr, stdout } = await waiter.done;
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe("fix the header\n");
    expect(existsSync(join(dir, "shown", `${id}.txt`))).toBe(true);
    expect(existsSync(pidfile)).toBe(false);
  });

  test("two sessions wait at once: each has its own waiter, and a text wakes only its own", async () => {
    const a = session();
    const b = session();
    const waitB = hook("stop", b.claude, {}, { KNOBS_STOP_WAIT_MS: "20000" });
    await until(() => existsSync(join(b.dir, "stop.pid")));
    const tokenB = readFileSync(join(b.dir, "stop.pid"), "utf8");
    const waitA = hook("stop", a.claude, {}, { KNOBS_STOP_WAIT_MS: "1500" });
    await until(() => existsSync(join(a.dir, "stop.pid")));
    await Bun.sleep(300);
    expect(readFileSync(join(b.dir, "stop.pid"), "utf8")).toBe(tokenB);
    expect(waitB.child.exitCode).toBeNull();
    hand(b.dir, "for b");
    expect(await waitB.done).toMatchObject({ code: 2, stderr: "for b\n" });
    expect(await waitA.done).toMatchObject({ code: 0, stderr: "" });
  });

  test("an older stop of the same session exits 0 when a newer one starts; the newer gets the text", async () => {
    const { claude, dir } = session();
    const pidfile = join(dir, "stop.pid");
    const older = hook("stop", claude, {}, { KNOBS_STOP_WAIT_MS: "20000" });
    await until(() => existsSync(pidfile) && readFileSync(pidfile, "utf8").startsWith(`${older.child.pid}-`));
    const newer = hook("stop", claude, {}, { KNOBS_STOP_WAIT_MS: "20000" });
    expect(await older.done).toMatchObject({ code: 0, stderr: "" });
    expect(readFileSync(pidfile, "utf8").startsWith(`${newer.child.pid}-`)).toBe(true);
    hand(dir, "to the newer");
    expect(await newer.done).toMatchObject({ code: 2, stderr: "to the newer\n" });
  });

  test("stop exits 0 at once with no hand folder, and when its wait runs out", async () => {
    nextClaude += 1;
    const none = await hook("stop", nextClaude).done;
    expect(none).toMatchObject({ code: 0, stderr: "" });
    expect(none.ms).toBeLessThan(1500);
    const { claude } = session();
    expect(await hook("stop", claude, {}, { KNOBS_STOP_WAIT_MS: "300" }).done).toMatchObject({ code: 0, stderr: "" });
  });

  test("with no knobs mcp running, the hooks print nothing and stop does not wake, whatever the inbox holds", async () => {
    const cwd = mkdtempSync(join(home, "project-"));
    writeItem(inboxDir(cwd), { type: "knobs.grab", origin: "http://localhost:3000", page: "http://localhost:3000/", text: "nobody hands this", payload: null, to: 2 ** 22 + 12345 });
    nextClaude += 1;
    for (const mode of ["prompt", "tool"]) expect(await hook(mode, nextClaude, { cwd }).done).toMatchObject({ code: 0, stdout: "", stderr: "" });
    expect(await hook("stop", nextClaude, { cwd }, { KNOBS_STOP_WAIT_MS: "500" }).done).toMatchObject({ code: 0, stderr: "" });
  });

  test("does nothing for a subagent or with KNOBS_CHANNEL=1", async () => {
    const { claude, dir } = session();
    const id = hand(dir, "not for a subagent");
    for (const mode of ["prompt", "tool", "stop"]) {
      expect(await hook(mode, claude, { agent_id: "agent-1" }).done).toMatchObject({ code: 0, stdout: "", stderr: "" });
      expect(await hook(mode, claude, {}, { KNOBS_CHANNEL: "1" }).done).toMatchObject({ code: 0, stdout: "", stderr: "" });
    }
    expect(existsSync(join(dir, `${id}.txt`))).toBe(true);
    expect(existsSync(join(dir, "stop.pid"))).toBe(false);
  });

  test("finds its own Claude Code process with ps: a text handed under a process named claude reaches the hook under it", async () => {
    // The `claude` shell stands in for both: it hands a text into its own folder, as its knobs mcp would, then runs the hook.
    const script = 'mkdir -p "$HOME/.knobs/hand/$$" && printf %s "under claude $$" > "$HOME/.knobs/hand/$$/1800000000000-0000abcd.txt" && node "$0" stop; echo "exit $?"';
    const under = run(join(bin, "claude"), ["-c", script, HOOK], {}, { KNOBS_STOP_WAIT_MS: "5000" });
    const { stdout, stderr } = await under.done;
    expect(stderr).toBe(`under claude ${under.child.pid}\n`);
    expect(stdout).toBe("exit 2\n");
  });

  test("the plugin's mcp server is pinned to the package's version", () => {
    const mcp = JSON.parse(readFileSync(join(import.meta.dir, "../../../plugins/knobs/.mcp.json"), "utf8"));
    const { version } = JSON.parse(readFileSync(join(import.meta.dir, "../package.json"), "utf8"));
    expect(mcp.mcpServers.knobs.args).toContain(`@vinena/knobs@${version}`);
  });
});
