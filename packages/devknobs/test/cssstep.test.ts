import { describe, expect, test } from "bun:test";
import { stepDelta, stepNumber } from "../src/ui/cssstep";

/** The value after a step, the caret at the `|` of `marked`. */
function step(marked: string, delta = 1): string | null {
  const caret = marked.indexOf("|");
  return stepNumber(marked.replace("|", ""), caret, delta)?.text ?? null;
}

describe("stepNumber", () => {
  test("steps a number with its unit, the unit kept", () => {
    expect(step("12|px")).toBe("13px");
    expect(step("50|%")).toBe("51%");
    expect(step("1.5|em")).toBe("2.5em");
    expect(step("1.|4", 0.1)).toBe("1.5");
    expect(step("|3fr", -1)).toBe("2fr");
  });

  test("steps the number under the caret among several", () => {
    expect(step("translate(10px, 2|0px)")).toBe("translate(10px, 21px)");
    expect(step("translate(1|0px, 20px)")).toBe("translate(11px, 20px)");
    expect(step("rgba(0, 0, 0, 0.|5)", 0.1)).toBe("rgba(0, 0, 0, 0.6)");
    expect(step("hsl(200 5|0% 40%)", 10)).toBe("hsl(200 60% 40%)");
    expect(step("repeat(|3, 1fr)")).toBe("repeat(4, 1fr)");
    expect(step("calc(100% - 1|2px)")).toBe("calc(100% - 13px)");
    expect(step("calc(10|0% - 12px)", -10)).toBe("calc(90% - 12px)");
  });

  test("a caret at either edge of a number counts it", () => {
    expect(step("|12px 4px")).toBe("13px 4px");
    expect(step("12|px 4px")).toBe("13px 4px");
    expect(step("12px| 4px")).toBe("13px 4px");
    expect(step("12px |4px")).toBe("12px 5px");
    expect(step("12px 4px|")).toBe("12px 5px");
  });

  test("away from a number, the nearest one before the caret, else the first after", () => {
    expect(step("4px sol|id red")).toBe("5px solid red");
    expect(step("solid |red 4px")).toBe("solid red 5px");
    expect(step("1px 2px so|lid")).toBe("1px 3px solid");
  });

  test("a value with no number gives nothing", () => {
    expect(step("so|lid")).toBeNull();
    expect(step("|")).toBeNull();
    expect(step("var(--spa|ce2)")).toBeNull();
  });

  test("the digits of colors, words and names are no numbers", () => {
    expect(step("0 0 |4px #000")).toBe("0 0 5px #000");
    expect(step("0 0 4px #0|00")).toBe("0 0 5px #000");
    expect(step("#fff0a0|")).toBeNull();
    expect(step("h1|")).toBeNull();
    expect(step("x1yx3b3o|")).toBeNull();
    expect(step("--var2|")).toBeNull();
    expect(step("var(--x2, 8|px)")).toBe("var(--x2, 9px)");
    expect(step("var(--gap|-3) 2px")).toBe("var(--gap-3) 3px");
  });

  test("selects the new number, its unit left out", () => {
    expect(stepNumber("margin 9px", 8, 1)).toEqual({ text: "margin 10px", start: 7, end: 9 });
    expect(stepNumber("-1px", 0, -1)).toEqual({ text: "-2px", start: 0, end: 2 });
  });

  test("rounds away float noise, and crosses zero with its sign", () => {
    expect(step("0.|1", 0.2)).toBe("0.3");
    expect(step("0.|3", -0.1)).toBe("0.2");
    expect(step("|1px", -1)).toBe("0px");
    expect(step("|0px", -1)).toBe("-1px");
    expect(step("|-1px", 1)).toBe("0px");
    expect(step("|-0.1", 0.1)).toBe("0");
    expect(step("|.5em", 1)).toBe("1.5em");
    expect(step("|+2", 1)).toBe("+3");
  });

  test("keeps `!important` and what follows the number", () => {
    expect(step("4|px !important")).toBe("5px !important");
  });
});

describe("stepDelta", () => {
  const key = (key: string, more: Partial<KeyboardEvent> = {}) =>
    stepDelta({ key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...more });

  test("up and down by one, shift by ten, alt by a tenth", () => {
    expect(key("ArrowUp")).toBe(1);
    expect(key("ArrowDown")).toBe(-1);
    expect(key("ArrowUp", { shiftKey: true })).toBe(10);
    expect(key("ArrowDown", { shiftKey: true })).toBe(-10);
    expect(key("ArrowUp", { altKey: true })).toBe(0.1);
    expect(key("ArrowDown", { altKey: true })).toBe(-0.1);
  });

  test("no step for other keys, or with ⌘ or ⌃ held", () => {
    expect(key("ArrowLeft")).toBeNull();
    expect(key("Enter")).toBeNull();
    expect(key("ArrowUp", { metaKey: true })).toBeNull();
    expect(key("ArrowDown", { ctrlKey: true })).toBeNull();
  });
});
