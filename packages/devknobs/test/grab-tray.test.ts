import { describe, expect, test } from "bun:test";
import { TRAY_CSS } from "../src/grab/tray";

describe("TRAY_CSS", () => {
  test("goes light by the page's theme, not by the label's", () => {
    expect(TRAY_CSS).toContain('.tray[data-page="light"]');
    expect(TRAY_CSS).not.toContain("data-bar");
  });
});
