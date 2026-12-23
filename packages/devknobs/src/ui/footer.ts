import { fresh } from "../engine/fresh";
import { button, el } from "./dom";
import { icon } from "./icons";
import { pinWord, SIDE_WORD } from "./pin";

/**
 * The panel's footer: the overflow badge, the fresh mode note, the pin that
 * docks the panel to its side, with the control a pinned panel has before it,
 * and the way into the settings, which list the keys the panel answers to.
 */

/** What the footer says while fresh mode is on, so a panel back at its defaults is no surprise. */
export const FRESH_NOTE = "fresh mode: nothing is kept";

/**
 * Which copy of devknobs runs the panel and its version, such as
 * `extension 0.5.1` or `page 0.5.1-local.1767225600`: the settings say so where
 * a host and a page can each run it.
 */
export function runtimeLabel(host: boolean, version: string): string {
  return `${host ? "extension" : "page"} ${version}`;
}

/**
 * What the footer says about the overflow knob, such as `2 overflowing`.
 * Nothing while the knob is off, or before the count is known.
 */
export function overflowBadge(on: boolean, count: number | null): string {
  return on && count !== null ? `${count} overflowing` : "";
}

/**
 * A control of the footer: its icon alone, named for assistive tech.
 */
function iconButton(className: string, label: string, glyph?: Element): HTMLButtonElement {
  const node = button(`foot-button ${className}`, "");
  if (glyph) node.append(glyph);
  node.setAttribute("aria-label", label);
  return node;
}

/** The footer's nodes, and the controls in it. */
export interface Footer {
  foot: HTMLElement;
  badge: HTMLElement;
  /** Pins the panel to its side, and lets it float again. */
  pin: HTMLButtonElement;
  /** Takes a pinned panel to the other side of the window. */
  flip: HTMLButtonElement;
  keysToggle: HTMLButtonElement;
  /**
   * Show whether the panel is pinned: the pin pressed, what it does next,
   * and the control only a pinned panel has.
   */
  drawPin(docked: boolean): void;
}

export function createFooter(): Footer {
  const foot = el("div", "foot");
  const badge = el("span", "badge");
  const meta = el("div", "meta");
  // Pins the panel to its side.
  const pin = iconButton("pin-toggle", pinWord(false));
  let pinShown: boolean | null = null;
  // A pinned panel's edge changes its width, so this takes it across. Its
  // icon faces the side the panel is on.
  const across = icon("panel-left");
  across.setAttribute("class", "glyph sided");
  const flip = iconButton("flip-toggle", SIDE_WORD, across);
  // Opens the settings, where the keys are set.
  const keysToggle = iconButton("keys-toggle", "settings", icon("settings"));
  meta.append(flip, pin, keysToggle);

  function drawPin(docked: boolean): void {
    if (docked === pinShown) return;
    pinShown = docked;
    flip.hidden = !docked;
    pin.replaceChildren(icon(docked ? "pin-off" : "pin"));
    pin.setAttribute("aria-label", pinWord(docked));
    pin.setAttribute("aria-pressed", docked ? "true" : "false");
  }
  drawPin(false);
  foot.append(badge);
  if (fresh()) foot.append(el("span", "fresh-note", FRESH_NOTE));
  foot.append(meta);

  return {
    foot,
    badge,
    pin,
    flip,
    keysToggle,
    drawPin,
  };
}
