/**
 * The element a selector grab wrote finds, through shadow roots and frames,
 * apart from what makes edits again, so the changes list can look one up
 * without loading that. To use it:
 *
 *   const element = findElement(document, "my-card >>> p.lead");
 */

/** What a step of a selector through shadow roots and frames goes into: grab writes `>>>` and `>>iframe>>`. */
const JOIN = /\s*(>>>|>>iframe>>)\s*/;

export function isScope(node: unknown): node is Document | ShadowRoot {
  if (typeof node !== "object" || node === null) return false;
  const type: unknown = Reflect.get(node, "nodeType");
  return type === 9 || type === 11;
}

/** The element a selector grab wrote finds, through shadow roots and frames. Null where it finds none. */
export function findElement(doc: Document, selector: string): Element | null {
  const steps = selector.split(JOIN);
  let scope: Document | ShadowRoot | null = doc;
  let found: Element | null = null;
  for (let at = 0; at < steps.length; at += 2) {
    if (!scope) return null;
    try {
      found = scope.querySelector(steps[at] ?? "");
    } catch {
      return null;
    }
    if (!found) return null;
    const join = steps[at + 1];
    if (join === ">>>") scope = found.shadowRoot;
    else if (join) {
      const inner: unknown = Reflect.get(found, "contentDocument");
      scope = isScope(inner) ? inner : null;
    }
  }
  return found;
}
