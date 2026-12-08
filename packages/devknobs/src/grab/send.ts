import type { GrabPayload } from "./types";

/** Where each grab goes besides the clipboard: an endpoint to POST it to, or a function. */
export type GrabSend = string | ((payload: GrabPayload) => void | Promise<void>);

/** The event every grab dispatches on `window`, with the payload as its detail. */
export const GRAB_EVENT = "knobs:grab";

/** Is it a send target, read from another copy's options? */
export function isGrabSend(value: unknown): value is GrabSend {
  return typeof value === "string" || typeof value === "function";
}

let target: GrabSend | null = null;

const LOCAL = /^(localhost|127\.0\.0\.1|.+\.localhost)$/;

/**
 * The endpoint as an absolute URL where grab may send to it: the page's own
 * origin, or http(s) on localhost, 127.0.0.1 or a `.localhost` name. Null otherwise.
 */
export function allowedEndpoint(url: string, base: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url, base);
  } catch {
    return null;
  }
  if (parsed.origin === "null" || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return null;
  if (parsed.origin === new URL(base).origin) return parsed.href;
  if (LOCAL.test(parsed.hostname)) return parsed.href;
  return null;
}

/** Set where grabs are sent, or with undefined send them nowhere. An endpoint grab may not send to is ignored. */
export function setGrabSend(send: GrabSend | undefined): void {
  if (typeof send === "function") {
    target = send;
    return;
  }
  if (typeof send !== "string") {
    target = null;
    return;
  }
  target = allowedEndpoint(send, window.location.href);
  if (!target) console.warn(`knobs: grab sends only to this page's origin or to localhost, not to ${send}`);
}

/** Tell the page about a grab. Listeners that throw do not reach grab. */
export function announceGrab(payload: GrabPayload): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    window.dispatchEvent(new CustomEvent(GRAB_EVENT, { detail: payload }));
  } catch {
    // The page's trouble, not grab's.
  }
}

/** The port of the local knobs inbox a running `knobs mcp` listens on, unless the mount says another. */
export const AGENT_PORT = 47816;

/** How long a send to the agent's inbox may take before it counts as not there, in ms. */
export const AGENT_TIMEOUT = 1500;

/** The longest page address an item for the agent carries, in characters: the inbox's own limit. */
export const AGENT_PAGE_MAX = 2048;

/** The longest folder name a toast shows. */
const FOLDER_MAX = 64;

/** What goes to the agent's inbox: the port, the copied text and the payload. */
export interface AgentItem {
  port: number;
  text: string;
  payload: GrabPayload;
}

/** What the inbox answered: its status, 0 with no answer, and the folder of the session it went to. */
export interface AgentAnswer {
  status: number;
  folder?: string;
}

/**
 * @internal How an item reaches the agent's inbox, where the page cannot post
 * it itself, as for the extension, whose service worker posts it.
 */
export type AgentTransport = (item: AgentItem) => Promise<AgentAnswer>;

let agentPort = AGENT_PORT;
let agentTransport: AgentTransport | null = null;
let agentOn: () => boolean = () => true;

/** Set the inbox's port, the way items reach it, and whether the user lets grabs go to it. */
export function setAgent(options: { port?: number; transport?: AgentTransport; on?: () => boolean }): void {
  const { port } = options;
  agentPort = typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536 ? port : AGENT_PORT;
  agentTransport = options.transport ?? null;
  agentOn = options.on ?? (() => true);
}

/** Whether a page on this origin posts to the inbox itself: http(s) on localhost, 127.0.0.1, [::1] or a `.localhost` name. */
export function isLocalPage(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && (LOCAL.test(parsed.hostname) || parsed.hostname === "[::1]");
  } catch {
    return false;
  }
}

/** The page's address as an item carries it: whole where it fits, else without its query and hash, else its origin. */
export function agentPage(href: string): string {
  if (href.length <= AGENT_PAGE_MAX) return href;
  const url = new URL(href);
  const path = url.origin + url.pathname;
  return path.length <= AGENT_PAGE_MAX ? path : url.origin;
}

/** The folder in the inbox's answer, where it names one. */
export function agentFolder(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const session: unknown = Reflect.get(body, "session");
  const cwd: unknown = typeof session === "object" && session !== null ? Reflect.get(session, "cwd") : undefined;
  return typeof cwd === "string" && cwd.trim() !== "" ? cwd.trim().slice(0, FOLDER_MAX) : undefined;
}

/** Post an item from the page itself, as JSON, to the inbox on 127.0.0.1. */
async function postFromPage(item: AgentItem, timeout: number): Promise<AgentAnswer> {
  const { href } = window.location;
  const origin = new URL(href).origin;
  const response = await fetch(`http://127.0.0.1:${item.port}/items`, {
    method: "POST",
    credentials: "omit",
    signal: AbortSignal.timeout(timeout),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "knobs.grab", origin, page: agentPage(href), text: item.text, payload: item.payload }),
  });
  const body: unknown = response.ok ? await response.json().catch(() => null) : null;
  return { status: response.status, folder: agentFolder(body) };
}

/**
 * Hand a grab to the agent's inbox, where a `knobs mcp` session listens: the
 * folder it went to, or null where it did not go. Nothing is sent with the
 * user's setting off, or from a page that is not on this machine unless a
 * transport, the extension's, carries it. No answer, a refusal or no session
 * listening are quiet; any other refusal is logged for debugging.
 */
export async function sendToAgent(payload: GrabPayload, timeout = AGENT_TIMEOUT): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (typeof window === "undefined" || !agentOn()) return null;
    const transport = agentTransport;
    if (!transport && (typeof fetch !== "function" || !isLocalPage(window.location?.href ?? ""))) return null;
    const item: AgentItem = { port: agentPort, text: payload.content, payload };
    const late = new Promise<AgentAnswer>((resolve) => {
      timer = setTimeout(() => resolve({ status: 0 }), timeout);
    });
    const answer = await Promise.race([transport ? transport(item) : postFromPage(item, timeout), late]);
    if (answer.status === 200) return answer.folder ?? "";
    if (answer.status >= 400 && answer.status !== 409) console.debug(`knobs: the agent's inbox refused the grab (${answer.status})`);
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** How long a send may take before it counts as failed, in ms. */
export const SEND_TIMEOUT = 10000;

/** Send a grab to the target: true where it went, false where it failed or timed out, null with no target. */
export async function sendGrab(payload: GrabPayload, timeout = SEND_TIMEOUT): Promise<boolean | null> {
  const send = target;
  if (send === null) return null;
  try {
    if (typeof send === "function") {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeout);
      });
      try {
        return await Promise.race([Promise.resolve(send(payload)).then(() => true), late]);
      } finally {
        clearTimeout(timer);
      }
    }
    const response = await fetch(send, {
      method: "POST",
      credentials: "same-origin",
      signal: AbortSignal.timeout(timeout),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "knobs.grab", payload }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
