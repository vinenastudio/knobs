/**
 * The values Chrome's DevTools fills in as a suggestion is taken, as data,
 * from `valuePresets` and `extraPropertyValues` in its
 * front_end/core/sdk/CSSMetadata.ts (ChromeDevTools/devtools-frontend at
 * bd4785042b566add78ca93b9c70751d692235d18, 2026-12-08). In a preset, the
 * text between the two pipes is selected once it goes in, and `||` leaves the
 * caret there; one with no pipes leaves the caret at its end.
 *
 * Copyright 2021 The Chromium Authors.
 * Copyright (C) 2010 Nikita Vasilyev. All rights reserved.
 * Copyright (C) 2010 Joseph Pecoraro. All rights reserved.
 * Copyright (C) 2010 Google Inc. All rights reserved.
 * Under the BSD 3-Clause license, which THIRD_PARTY_NOTICES.md reproduces.
 */

/** The properties that take an image. */
const IMAGES = ["background", "background-image", "mask-image", "-webkit-mask-image", "list-style", "list-style-image", "border-image", "border-image-source"];

/** The properties that take a filter. */
const FILTERS = ["filter", "backdrop-filter"];

/** The properties that take an easing. */
const TIMINGS = ["transition-timing-function", "animation-timing-function"];

/** The properties that take a corner's shape. */
const CORNERS = [
  "corner-shape", "corner-top-shape", "corner-bottom-shape", "corner-left-shape", "corner-right-shape",
  "corner-block-start-shape", "corner-block-end-shape", "corner-inline-start-shape", "corner-inline-end-shape",
  "corner-top-left-shape", "corner-top-right-shape", "corner-bottom-left-shape", "corner-bottom-right-shape",
  "corner-start-start-shape", "corner-start-end-shape", "corner-end-start-shape", "corner-end-end-shape",
  "corner", "corner-top", "corner-bottom", "corner-left", "corner-right",
  "corner-block-start", "corner-block-end", "corner-inline-start", "corner-inline-end",
  "corner-top-left", "corner-top-right", "corner-bottom-left", "corner-bottom-right",
  "corner-start-start", "corner-start-end", "corner-end-start", "corner-end-end",
];

/** Each function's preset, as the word shown in the list names it, and the properties it is suggested for. */
export const FUNCTION_PRESETS: Record<string, { raw: string; properties: readonly string[] }> = {
  translate: { raw: "translate(|10px, 10px|)", properties: ["transform"] },
  translateX: { raw: "translateX(|10px|)", properties: ["transform"] },
  translateY: { raw: "translateY(|10px|)", properties: ["transform"] },
  translateZ: { raw: "translateZ(|10px|)", properties: ["transform"] },
  translate3d: { raw: "translate3d(|10px, 10px, 10px|)", properties: ["transform"] },
  rotate: { raw: "rotate(|45deg|)", properties: ["transform"] },
  rotateX: { raw: "rotateX(|45deg|)", properties: ["transform"] },
  rotateY: { raw: "rotateY(|45deg|)", properties: ["transform"] },
  rotateZ: { raw: "rotateZ(|45deg|)", properties: ["transform"] },
  rotate3d: { raw: "rotate3d(|1, 1, 1, 45deg|)", properties: ["transform"] },
  scale: { raw: "scale(|1.5|)", properties: ["transform"] },
  scaleX: { raw: "scaleX(|1.5|)", properties: ["transform"] },
  scaleY: { raw: "scaleY(|1.5|)", properties: ["transform"] },
  scale3d: { raw: "scale3d(|1.5, 1.5, 1.5|)", properties: ["transform"] },
  skew: { raw: "skew(|10deg, 10deg|)", properties: ["transform"] },
  skewX: { raw: "skewX(|10deg|)", properties: ["transform"] },
  skewY: { raw: "skewY(|10deg|)", properties: ["transform"] },
  matrix: { raw: "matrix(|1, 0, 0, 1, 0, 0|)", properties: ["transform"] },
  matrix3d: { raw: "matrix3d(|1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1|)", properties: ["transform"] },
  perspective: { raw: "perspective(|10px|)", properties: ["transform"] },
  blur: { raw: "blur(|1px|)", properties: FILTERS },
  brightness: { raw: "brightness(|0.5|)", properties: FILTERS },
  contrast: { raw: "contrast(|0.5|)", properties: FILTERS },
  "drop-shadow": { raw: "drop-shadow(|2px 4px 6px black|)", properties: FILTERS },
  grayscale: { raw: "grayscale(|1|)", properties: FILTERS },
  "hue-rotate": { raw: "hue-rotate(|45deg|)", properties: FILTERS },
  invert: { raw: "invert(|1|)", properties: FILTERS },
  opacity: { raw: "opacity(|0.5|)", properties: FILTERS },
  saturate: { raw: "saturate(|0.5|)", properties: FILTERS },
  sepia: { raw: "sepia(|1|)", properties: FILTERS },
  "linear-gradient": { raw: "linear-gradient(|45deg, black, transparent|)", properties: IMAGES },
  "radial-gradient": { raw: "radial-gradient(|black, transparent|)", properties: IMAGES },
  "conic-gradient": { raw: "conic-gradient(|from 45deg, red, orange, yellow, green, teal, blue, purple|)", properties: IMAGES },
  "repeating-linear-gradient": { raw: "repeating-linear-gradient(|45deg, black, transparent 100px|)", properties: IMAGES },
  "repeating-radial-gradient": { raw: "repeating-radial-gradient(|black, transparent 100px|)", properties: IMAGES },
  "repeating-conic-gradient": { raw: "repeating-conic-gradient(|black 0deg 25%, white 0deg 50%|)", properties: IMAGES },
  url: { raw: "url(||)", properties: [...FILTERS, ...IMAGES, "clip-path"] },
  "image-set": { raw: 'image-set(|url("") 1x, url("") 2x|)', properties: IMAGES },
  "cross-fade": { raw: 'cross-fade(|url("") 50%, url("") 50%|)', properties: IMAGES },
  inset: { raw: "inset(|10px|)", properties: ["clip-path"] },
  circle: { raw: "circle(|100px|)", properties: ["clip-path"] },
  ellipse: { raw: "ellipse(|100px 100px|)", properties: ["clip-path"] },
  polygon: { raw: "polygon(|50px 0px, 100px 100px, 0px 100px|)", properties: ["clip-path"] },
  steps: { raw: "steps(|5, end|)", properties: TIMINGS },
  "cubic-bezier": { raw: "cubic-bezier(|0.25, 0.1, 0.25, 1|)", properties: TIMINGS },
  stylistic: { raw: "stylistic(||)", properties: ["font-variant-alternates"] },
  styleset: { raw: "styleset(||)", properties: ["font-variant-alternates"] },
  "character-variant": { raw: "character-variant(||)", properties: ["font-variant-alternates"] },
  swash: { raw: "swash(||)", properties: ["font-variant-alternates"] },
  ornaments: { raw: "ornaments(||)", properties: ["font-variant-alternates"] },
  annotation: { raw: "annotation(||)", properties: ["font-variant-alternates"] },
  "superellipse(0.5)": { raw: "superellipse(|0.5|)", properties: CORNERS },
  "superellipse(infinity)": { raw: "superellipse(|infinity|)", properties: CORNERS },
};

/** The presets of keywords, by property, then by the word shown in the list. */
export const KEYWORD_PRESETS: Record<string, Record<string, string>> = {
  "border-image": { fill: "fill 10%" },
  "border-image-slice": { fill: "fill 10%" },
  "box-shadow": { inset: "inset |0 0 10px black|" },
  "font-size-adjust": {
    "ex-height": "ex-height |0.5|",
    "cap-height": "cap-height |0.5|",
    "ch-width": "ch-width |0.5|",
    "ic-width": "ic-width |0.5|",
    "ic-height": "ic-height |0.5|",
  },
  "initial-letter": { drop: "drop |2|", raise: "raise |2|" },
  "text-box-edge": { cap: "cap alphabetic", ex: "ex alphabetic" },
};

/** Values suggested as they are for a property, from `extraPropertyValues`, past the keywords. */
export const LITERALS: Record<string, readonly string[]> = {
  color: ["black"],
  "background-color": ["white"],
  "text-shadow": ["0 0 black"],
  "text-emphasis": ['"❤️"'],
  "-webkit-text-emphasis": ['"❤️"'],
  "text-emphasis-style": ['"❤️"'],
  "-webkit-text-emphasis-style": ['"❤️"'],
  "contain-intrinsic-width": ["auto none", "auto 100px"],
  "contain-intrinsic-height": ["auto none", "auto 100px"],
  "contain-intrinsic-size": ["auto none", "auto 100px"],
  "contain-intrinsic-inline-size": ["auto none", "auto 100px"],
  "contain-intrinsic-block-size": ["auto none", "auto 100px"],
};
