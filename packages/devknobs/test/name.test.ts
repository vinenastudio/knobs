import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Every source file of the package and of the extension, comments taken out. */
function sources(dir: string): { file: string; code: string }[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(ts|tsx|html|json)$/.test(name))
    .map((name) => {
      const file = join(dir, name);
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      return { file, code };
    });
}

const roots = [join(import.meta.dir, "../src"), join(import.meta.dir, "../../extension/src"), join(import.meta.dir, "../../extension/static")];

/** A call or property that puts text where a user reads or hears it, with that text. */
const SAID =
  /(?:setAttribute\(\s*["'](?:aria-label|aria-description|aria-roledescription|title|alt|placeholder)["']\s*,|\.(?:title|textContent|innerText|placeholder|ariaLabel)\s*=|new Error\(|console\.(?:log|info|warn|error)\(|"(?:default_title|name|description)"\s*:)\s*([`"'][^`"'\n]*[`"'])/g;

describe("the name users see", () => {
  test("no label, title, text, error or log says devknobs", () => {
    const found: string[] = [];
    for (const root of roots) {
      for (const { file, code } of sources(root)) {
        for (const match of code.matchAll(SAID)) {
          if (/devknobs/i.test(match[1] ?? "")) found.push(`${file}: ${match[0]}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  test("the launcher's label says knobs", () => {
    const panel = readFileSync(join(import.meta.dir, "../src/ui/panel.ts"), "utf8");
    expect(panel).toContain('handle.setAttribute("aria-label", `knobs, press ${comboSpoken(now.panel)}`)');
  });
});
