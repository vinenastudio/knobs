import { ownSelector } from "../mark";

/** `showModal` as the page had it, while the page underneath gets plain dialogs. */
let showModal: HTMLDialogElement["showModal"] | null = null;

/**
 * The page under the frame out of rendering and out of input, by a rule
 * alone: no page node gets an attribute or a style of ours, so a page that
 * hydrates its body finds it as the server sent it, and what it adds to the
 * body later, such as portals and toasts, is hidden as well. It keeps running,
 * but skips layout and paint, and a skipped node takes no focus.
 */
export function underneathCss(): string {
  return `body>:not(${ownSelector()}){content-visibility:hidden!important;visibility:hidden!important;pointer-events:none!important;interactivity:inert!important}`;
}

/** A page node that has the focus as the frame comes up would still take the keys. */
function dropFocus(): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement || active instanceof SVGElement)) return;
  if (active === document.body || active.closest(ownSelector())) return;
  active.blur();
}

/**
 * A modal dialog makes everything else inert, the frame and the panel too, and
 * paints over them. The page underneath gets plain dialogs instead, the ones it
 * has open already too.
 */
function holdModals(): void {
  if (showModal || typeof HTMLDialogElement === "undefined") return;
  const native = HTMLDialogElement.prototype.showModal;
  showModal = native;
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement): void {
    if (this.closest(ownSelector())) native.call(this);
    else this.show();
  };
  let modals: HTMLDialogElement[] = [];
  try {
    modals = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog:modal"));
  } catch {
    // A browser without `:modal`.
  }
  for (const dialog of modals) {
    if (dialog.closest(ownSelector())) continue;
    dialog.close();
    dialog.show();
  }
}

function releaseModals(): void {
  if (showModal) HTMLDialogElement.prototype.showModal = showModal;
  showModal = null;
}

/** Whether `keepFocusOff` listens on the document. */
let watchingFocus = false;
/** The frame over the page, which takes the focus a page node gets. */
let frameOf: () => HTMLElement | null = () => null;

/**
 * Where `interactivity` is not a property (before Chrome 135, Firefox, Safari),
 * Tab and a page script's `focus()` still reach some page nodes under the
 * frame, such as a skip link in the body's text or the children of a
 * `display: contents` wrapper. Such a node hands the focus to the frame as it
 * takes it, so Tab goes on into the page in the frame. A blur would send Tab
 * back to the start of the document, to the same node again.
 */
function keepFocusOff(event: Event): void {
  const path = event.composedPath();
  if (path.some((node) => node instanceof Element && node.matches(ownSelector()))) return;
  const target = path[0];
  if (!(target instanceof HTMLElement || target instanceof SVGElement)) return;
  const frame = frameOf();
  if (frame) frame.focus();
  else target.blur();
}

function watchFocus(): void {
  if (watchingFocus || (typeof CSS !== "undefined" && CSS.supports("interactivity", "inert"))) return;
  watchingFocus = true;
  document.addEventListener("focusin", keepFocusOff, true);
}

function unwatchFocus(): void {
  if (!watchingFocus) return;
  watchingFocus = false;
  document.removeEventListener("focusin", keepFocusOff, true);
}

/**
 * Give the page under the frame plain dialogs and take its focus, until
 * `uncover`. `underneathCss` hides it. `frame` gives the frame over it.
 */
export function cover(frame: () => HTMLElement | null): void {
  frameOf = frame;
  holdModals();
  dropFocus();
  watchFocus();
}

/** Give the page under the frame its own dialogs and its focus back. */
export function uncover(): void {
  releaseModals();
  unwatchFocus();
  frameOf = () => null;
}
