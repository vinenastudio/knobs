/**
 * Arrow keys on a css value step the number at the caret, as the browsers'
 * tools do: up adds one, down takes one away, shift by ten, alt by a tenth.
 * A number is one standing on its own, with its unit after it where it has
 * one: the digits of a `#fff0a0` color, of a word such as `h1`, or of a
 * `--space2` name are no numbers. To use it:
 *
 *   const delta = stepDelta(event);
 *   const stepped = delta === null ? null : stepNumber("10px 4px", 1, delta);
 *   // { text: "11px 4px", start: 0, end: 2 }
 */

/** A number in a value, its sign and unit with it, as the stepper finds one. */
const NUMBER = /(?<![\w#.-])[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:[a-zA-Z]+|%)?(?![\w#.])/g;

/** How many places a stepped number keeps, so `0.1 + 0.2` is `0.3`. */
const PLACES = 4;

/** The number of a value stepped: the value's new text, and where its number stands in it, for the field to select. */
export interface Stepped {
  text: string;
  start: number;
  end: number;
}

/** How far a key steps a number: up one, down one, shift ten, alt a tenth. Null for any other key, or with ⌘ or ⌃ held. */
export function stepDelta(event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "metaKey" | "ctrlKey">): number | null {
  if (event.metaKey || event.ctrlKey) return null;
  const way = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
  if (way === 0) return null;
  return way * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1);
}

/** A number as a value writes it: no float noise past four places, and never `-0`. */
function written(value: number): string {
  const round = Math.round(value * 10 ** PLACES) / 10 ** PLACES;
  return String(Object.is(round, -0) ? 0 : round);
}

/**
 * Step the number at the caret by `delta`: the one the caret is in or
 * touches, else the nearest one before it, else the first after. Its unit
 * stays as it is. Null where the value holds no number.
 */
export function stepNumber(text: string, caret: number, delta: number): Stepped | null {
  const found = [...text.matchAll(NUMBER)].map((match) => ({ start: match.index, end: match.index + match[0].length, token: match[0] }));
  const at =
    found.find((one) => one.start <= caret && caret <= one.end) ??
    found.findLast((one) => one.end < caret) ??
    found.find((one) => one.start > caret);
  if (!at) return null;
  const digits = /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)/.exec(at.token)?.[0] ?? "";
  const value = Number(digits) + delta;
  const number = `${digits.startsWith("+") && value >= 0 ? "+" : ""}${written(value)}`;
  return {
    text: `${text.slice(0, at.start)}${number}${text.slice(at.start + digits.length)}`,
    start: at.start,
    end: at.start + number.length,
  };
}
