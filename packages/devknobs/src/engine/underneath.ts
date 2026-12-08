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
  return `body>:not(${ownSelector()}){content-visibility:hidden!important;pointer-events:none!important;interactivity:inert!important}`;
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

/**
 * Give the page under the frame plain dialogs and take its focus, until
 * `uncover`. `underneathCss` hides it.
 */
export function cover(): void {
  holdModals();
  dropFocus();
}

/** Give the page under the frame its own dialogs back. */
export function uncover(): void {
  releaseModals();
}
