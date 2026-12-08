#!/usr/bin/env node
/**
 * knobs' Claude Code hook: hands Claude the items the user sent from the page.
 * The knobs mcp server under this Claude Code process does the routing: it
 * claims each item sent to it and writes the text to show in
 * `~/.knobs/hand/<claude pid>/<id>.txt`. This hook reads only its own
 * session's folder, and takes a file by renaming it into `shown/`, so each
 * text is shown once.
 *
 * - `prompt` (UserPromptSubmit) and `tool` (PostToolUse) print the texts as
 *   `additionalContext` and never wait.
 * - `stop` (Stop, asyncRewake) waits for the next text and exits 2 with it on
 *   stderr, which wakes the idle session. One waits per session: the newest
 *   writes its token to the session's `stop.pid`, and an older one that finds
 *   another token exits 0.
 *
 * It hands over at most `BUDGET` characters at a time. It does nothing for a
 * subagent (`agent_id`), and nothing with `KNOBS_CHANNEL=1`, when the
 * server's channel hands the items over.
 *
 * No dependencies: it runs from the plugin's folder with plain node.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import process from 'node:process';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';

const TEXT = /^\d{13,}-[0-9a-f]{8}\.txt$/;

/** How long `stop` waits, in ms: just under the hook's 7200 second timeout. */
const WAIT = Number(process.env.KNOBS_STOP_WAIT_MS) || 7_190_000;

/** How often `stop` reads the folder when no file event came, in ms. */
const POLL = 1000;

/** The most text one hook hands over: `BUDGET` in packages/devknobs/src/mcp/render.ts. */
const BUDGET = 9000;

/** Where the knobs mcp servers hand items over, one folder per Claude Code process. */
const HAND = join(process.env.HOME || homedir(), '.knobs', 'hand');

function readInput() {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    return typeof input === 'object' && input !== null ? input : {};
  } catch {
    return {};
  }
}

/**
 * The nearest process at or above `pid` whose command is `claude`, Claude
 * Code, walking parents with `ps` at most `depth` steps; null with none or no
 * `ps`. The same walk as `claudeAbove` in packages/devknobs/src/mcp/sessions.ts.
 * `KNOBS_HOOK_CLAUDE_PID` stands in for it in tests.
 */
function claudeAbove(pid, depth = 12) {
  const stand = Number(process.env.KNOBS_HOOK_CLAUDE_PID);
  if (Number.isInteger(stand) && stand > 0) {
    return stand;
  }
  let at = pid;
  for (let i = 0; i < depth && at > 1; i += 1) {
    let out;
    try {
      out = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(at)], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      return null;
    }
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(out);
    if (!match) {
      return null;
    }
    if (basename(match[2]) === 'claude') {
      return at;
    }
    at = Number(match[1]);
  }
  return null;
}

let own;

/** This session's hand folder, or null where it has none. `ps` runs only once a server has handed anything over at all. */
function handDir() {
  if (own === undefined) {
    const claude = existsSync(HAND) ? claudeAbove(process.ppid) : null;
    own = claude === null ? null : join(HAND, String(claude));
  }
  return own;
}

/**
 * Take the texts waiting in `dir`, oldest first, while they stay under
 * `BUDGET` together, and give them; the rest wait for the next hook. Empty
 * when there is nothing.
 */
function take(dir) {
  let names;
  try {
    names = readdirSync(dir)
      .filter((name) => TEXT.test(name))
      .toSorted();
  } catch {
    return '';
  }
  const texts = [];
  let size = 0;
  for (const name of names) {
    let text;
    try {
      text = readFileSync(join(dir, name), 'utf8');
    } catch {
      continue;
    }
    if (texts.length > 0 && size + 2 + text.length > BUDGET) {
      break;
    }
    const shown = join(dir, 'shown');
    mkdirSync(shown, { mode: 0o700, recursive: true });
    chmodSync(shown, 0o700);
    try {
      renameSync(join(dir, name), join(shown, name));
    } catch {
      // Taken by another hook of this session first, or taken back by the server.
      continue;
    }
    texts.push(text);
    size += (texts.length > 1 ? 2 : 0) + text.length;
  }
  return texts.join('\n\n');
}

function context(event) {
  const dir = handDir();
  const text = dir ? take(dir) : '';
  if (text) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          additionalContext: text,
          hookEventName: event,
        },
      }),
    );
  }
  return 0;
}

function stop() {
  const dir = handDir();
  // No folder: no knobs mcp hands items to this session, so nothing will come.
  if (!dir || !existsSync(dir)) {
    return Promise.resolve(0);
  }
  const pidfile = join(dir, 'stop.pid');
  const token = `${process.pid}-${randomBytes(4).toString('hex')}`;
  const tmp = join(dir, `.tmp-${randomBytes(6).toString('hex')}`);
  writeFileSync(tmp, token, { mode: 0o600 });
  renameSync(tmp, pidfile);
  const owns = () => {
    try {
      return readFileSync(pidfile, 'utf8') === token;
    } catch {
      return false;
    }
  };
  return new Promise((done) => {
    let watcher = null;
    let finished = false;
    const timer = setInterval(() => look(), POLL);
    const deadline = setTimeout(() => finish(0), WAIT);
    const finish = (code, message) => {
      if (finished) {
        return;
      }
      finished = true;
      clearInterval(timer);
      clearTimeout(deadline);
      watcher?.close();
      if (owns()) {
        rmSync(pidfile, { force: true });
      }
      if (message) {
        process.stderr.write(`${message}\n`);
      }
      done(code);
    };
    const look = () => {
      if (finished) {
        return;
      }
      if (!owns()) {
        finish(0);
        return;
      }
      const text = take(dir);
      if (text) {
        finish(2, text);
      }
    };
    try {
      watcher = watch(dir, look);
      watcher.on('error', () => {});
    } catch {
      // No file events: the poll still finds the texts.
    }
    look();
  });
}

const mode = process.argv[2];

if (mode !== 'prompt' && mode !== 'tool' && mode !== 'stop') {
  process.stderr.write('usage: knobs-hook.mjs prompt|tool|stop\n');
  process.exitCode = 1;
} else if (process.env.KNOBS_CHANNEL === '1') {
  // Channel mode: the knobs mcp hands the items over as channel events.
  process.exitCode = 0;
} else {
  const input = readInput();
  if (typeof input.agent_id === 'string' && input.agent_id) {
    // A subagent: the items go to the main session.
    process.exitCode = 0;
  } else if (mode === 'prompt') {
    process.exitCode = context('UserPromptSubmit');
  } else if (mode === 'tool') {
    process.exitCode = context('PostToolUse');
  } else {
    process.exitCode = await stop();
  }
}
