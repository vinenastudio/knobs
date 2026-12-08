import { navigationOf } from "./reload";

/**
 * The window above stays put while the frame is up: a frame-busting script in
 * the page in the frame would send it to the page, which in its frame again
 * would send it there forever. A click, a reload, a step back and a move
 * inside the document still go. A browser without the navigation api goes
 * unguarded.
 */

let guarded: EventTarget | null = null;

/** Is `event` a script's move of the window to another document, which no click asked for? */
export function busts(event: Event): boolean {
  const destination: unknown = Reflect.get(event, "destination");
  const same =
    typeof destination === "object" &&
    destination !== null &&
    Reflect.get(destination, "sameDocument") === true;
  const type: unknown = Reflect.get(event, "navigationType");
  // A `download` link's request is its file name, empty where it has none.
  const download = typeof Reflect.get(event, "downloadRequest") === "string";
  return (
    event.cancelable &&
    !same &&
    !download &&
    Reflect.get(event, "userInitiated") !== true &&
    (type === "push" || type === "replace")
  );
}

function onNavigate(event: Event): void {
  if (busts(event)) event.preventDefault();
}

/** Keep the window where it is, until `unguard`. */
export function guard(view: Window): void {
  if (guarded) return;
  guarded = navigationOf(view);
  guarded?.addEventListener("navigate", onNavigate);
}

/** Let the window go again, as knobs sends it somewhere itself. */
export function unguard(): void {
  guarded?.removeEventListener("navigate", onNavigate);
  guarded = null;
}
