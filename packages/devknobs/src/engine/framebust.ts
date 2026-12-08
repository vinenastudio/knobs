import { leavesDocument, navigationOf } from "./reload";

/**
 * The window above stays put while the frame is up: a frame-busting script in
 * the page in the frame would send it to the page, which in its frame again
 * would send it there forever. A click, a script's move on a click in the
 * frame, a reload, a step back and a move inside the document still go. Only
 * the frame's own click counts: a click on knobs wakes the window above too,
 * and a busting page that loads in the frame right after must not ride on it. A browser without the navigation api goes
 * unguarded.
 */

let guarded: EventTarget | null = null;
let frameView: () => Window | null = () => null;

/** Is `event` a script's move of the window to another document, which no click asked for? */
export function busts(event: Event): boolean {
  const type: unknown = Reflect.get(event, "navigationType");
  return (
    event.cancelable &&
    leavesDocument(event) &&
    Reflect.get(event, "userInitiated") !== true &&
    (type === "push" || type === "replace")
  );
}

/**
 * Does `view` have a click or a key on it right now? A click handler's
 * `top.location = …` or `window.open(…, "_top")` in the frame still goes, as
 * no busting script can. A frame on another origin will not say, so it counts
 * as without one.
 */
function activated(view: Window | null): boolean {
  let navigator: unknown = null;
  try {
    navigator = view ? Reflect.get(view, "navigator") : null;
  } catch {
    return false;
  }
  if (typeof navigator !== "object" || navigator === null) return false;
  const activation: unknown = Reflect.get(navigator, "userActivation");
  return typeof activation === "object" && activation !== null && Reflect.get(activation, "isActive") === true;
}

function onNavigate(event: Event): void {
  if (busts(event) && !activated(frameView())) event.preventDefault();
}

/** Keep the window where it is, until `unguard`; `frame` gives the window in the frame. */
export function guard(view: Window, frame: () => Window | null): void {
  if (guarded) return;
  guarded = navigationOf(view);
  frameView = frame;
  guarded?.addEventListener("navigate", onNavigate);
}

/** Let the window go again, as knobs sends it somewhere itself. */
export function unguard(): void {
  guarded?.removeEventListener("navigate", onNavigate);
  guarded = null;
  frameView = () => null;
}
