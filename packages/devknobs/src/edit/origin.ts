/**
 * Where an element's value of a css property comes from, read from the
 * styles engine just before an edit changes it: the declaration that wins
 * among the element's own rules and `style`, else the one it inherits from an
 * ancestor, else none. The stylesheet's file comes from the `data-vite-dev-id`
 * Vite's dev server puts on the `<style>` it injects, else from its address.
 * No line is given: the page has no cheap way to one. To use it:
 *
 *   const origin = originOf(element, "color");   // before the edit is applied
 */

import { projectPath } from "../grab/markup";
import { inspect } from "../styles";
import { listed } from "../styles/declarations";
import { isInherited } from "../styles/inherited";
import type { OwnBlock, StyleBlock, StyleDeclaration } from "../styles/types";
import { cut, type EditOrigin, ORIGIN_MAX } from "./log";

/** The longhands a property sets, asked of the browser, or the property alone where it gives none. */
function longhandsOf(doc: Document, property: string): string[] {
  try {
    const style = doc.createElement("div").style;
    style.setProperty(property, "initial");
    const names = listed(style);
    if (names.length > 0) return names;
  } catch {
    // A document that makes no styled elements: the name stands for itself.
  }
  return [property];
}

function sets(declaration: StyleDeclaration, property: string, longhands: readonly string[]): boolean {
  return declaration.name === property || declaration.longhands.some((one) => longhands.includes(one));
}

function winner(blocks: readonly OwnBlock[], property: string, longhands: readonly string[]): { block: OwnBlock; declaration: StyleDeclaration } | null {
  for (const block of blocks) {
    const declaration = block.declarations.find((one) => !one.overridden && sets(one, property, longhands));
    if (declaration) return { block, declaration };
  }
  return null;
}

function valueOf(declaration: StyleDeclaration): string {
  return cut(declaration.important ? `${declaration.value} !important` : declaration.value, ORIGIN_MAX);
}

/** A rule's selector as an agent searches for it: a nested `&` rule with the selectors it sits in. */
function selectorOf(block: Extract<OwnBlock, { kind: "rule" }>): string {
  if (!block.selectorText.includes("&")) return cut(block.selectorText, ORIGIN_MAX);
  const around = block.context.filter((one) => !one.startsWith("@"));
  return cut([...around, block.selectorText].join(" > "), ORIGIN_MAX);
}

/** The file a rule's stylesheet is from, from the project: Vite's dev id, else the stylesheet's address path. */
export function sheetFile(rule: CSSRule | CSSNestedDeclarations): string | undefined {
  try {
    const sheet: unknown = Reflect.get(rule, "parentStyleSheet");
    if (typeof sheet !== "object" || sheet === null) return undefined;
    const owner: unknown = Reflect.get(sheet, "ownerNode");
    const dev = typeof owner === "object" && owner !== null && "getAttribute" in owner && typeof owner.getAttribute === "function" ? owner.getAttribute("data-vite-dev-id") : null;
    if (typeof dev === "string" && dev !== "") return cut(projectPath(dev.split("?")[0] ?? dev), ORIGIN_MAX);
    const href: unknown = Reflect.get(sheet, "href");
    if (typeof href !== "string" || href === "") return undefined;
    const path = new URL(href).pathname.replace(/^\/+/, "");
    return path === "" ? undefined : cut(path, ORIGIN_MAX);
  } catch {
    return undefined;
  }
}

function fromOwn(block: OwnBlock, declaration: StyleDeclaration): EditOrigin {
  if (block.kind === "inline") return { kind: "inline", value: valueOf(declaration) };
  const origin: EditOrigin = { kind: "rule", selector: selectorOf(block), value: valueOf(declaration) };
  const sheet = sheetFile(block.rule);
  if (sheet) origin.sheet = sheet;
  return origin;
}

function inheritedGroups(blocks: readonly StyleBlock[]): Extract<StyleBlock, { kind: "inherited" }>[] {
  return blocks.filter((block) => block.kind === "inherited");
}

/**
 * Where the element's value of `property` comes from now. Null where the
 * page cannot be read, as for an element with no window.
 */
export function originOf(element: Element, property: string, read: typeof inspect = inspect): EditOrigin | null {
  try {
    const doc = element.ownerDocument;
    if (!doc?.defaultView) return null;
    const found = read(element);
    const longhands = longhandsOf(doc, property);
    const own = found.blocks.filter((block): block is OwnBlock => block.kind === "inline" || block.kind === "rule");
    const mine = winner(own, property, longhands);
    if (mine) return fromOwn(mine.block, mine.declaration);
    if (!isInherited(longhands[0] ?? property, new Map())) return { kind: "none" };
    for (const group of inheritedGroups(found.blocks)) {
      const handed = winner(group.blocks, property, longhands);
      if (!handed) continue;
      const selector = handed.block.kind === "rule" ? selectorOf(handed.block) : cut(group.from, ORIGIN_MAX);
      return { kind: "inherited", selector, value: valueOf(handed.declaration) };
    }
    return { kind: "none" };
  } catch {
    return null;
  }
}
