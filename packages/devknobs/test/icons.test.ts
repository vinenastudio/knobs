import { describe, expect, test } from "bun:test";
import { ACTIONS } from "../src/ui/catalog";
import { BINDING_ICONS } from "../src/ui/icons";

describe("icons", () => {
  test("every action with a binding uses the same icon as its shortcut", () => {
    for (const action of ACTIONS) {
      if (action.binding) expect(BINDING_ICONS[action.binding]).toBe(action.icon);
    }
  });
});
