/**
 * The knobs in force that change how the page looks, in words, for the
 * prompt's page line: `scheme dark`, `device iPhone 17`, `text size 20px`.
 * Knobs at their default, and those that change only the panel or what the
 * page reads but not how it looks, are left out. Nothing here touches the page.
 */

import { formOf } from "../engine/devices";
import type { KnobsState } from "../types";

/** The knobs that change how the page looks and are not at their default, each in words. */
export function pageSettings(state: KnobsState): string[] {
  const said: string[] = [];
  if (state.scheme !== "system") said.push(`scheme ${state.scheme}`);
  if (state.contrast !== "system") said.push(`contrast ${state.contrast}`);
  if (state.transparency !== "system") said.push("reduced transparency");
  if (state.motion !== "system") said.push("reduced motion");
  if (state.speed !== 1) said.push(state.speed === 0 ? "animations paused" : `animations at ${state.speed}x`);
  if (state.locale.lang !== "system") said.push(`locale ${state.locale.lang}`);
  if (state.locale.dir !== "system") said.push(`direction ${state.locale.dir}`);
  if (state.pseudo) said.push("pseudo-localized text");
  if (state.text !== "system") said.push(`text size ${state.text}px`);
  if (state.spacing) said.push("text spacing");
  const device = state.device === "none" ? undefined : formOf(state.device, state.posture);
  if (device) said.push(`device ${device.label}`);
  else if (state.width !== "full" || state.height !== "full") said.push(`viewport ${state.width === "full" ? "full" : `${state.width}px`} x ${state.height === "full" ? "full" : `${state.height}px`}`);
  if ((device || state.width !== "full" || state.height !== "full") && state.orientation === "landscape") said.push("landscape");
  if (!device && state.dpr !== "system") said.push(`device pixel ratio ${state.dpr}`);
  if (state.vision !== "none") said.push(`vision ${state.vision}`);
  return said;
}
