---
title: grab and inspect
meta_title: Grab and inspect elements for a coding agent with knobs
description: Grab any element on the page and copy its html, the components that rendered it and their source files for a coding agent, or inspect its box and css.
order: 5
updated: 2026-12-08
---

## grab

press `⇧G` (`Shift G` off a Mac), hover an element and click it. its html,
the components that rendered it and where they live go on the clipboard:

```
[<button type="button" data-testid="save">Save</button> in SaveButton (at src/App.jsx:5:5) in App (at src/App.jsx:28:7)]
```

paste that into your agent and it can find the code.

- drag a box, or shift and a click, to gather several elements. each gets a
  number, and a tray at the bottom lists them, with one note for them all.
  `n` writes the note.
- enter, `c` or the tray's copy button copies them all, numbered, the note
  last.
- the arrows move to the parent, a child or a sibling.
- escape or `⇧G` again turns grab off.

```
1. [<button type="button">Save</button> in SaveButton (at src/App.jsx:5:5)]
2. [<a href="/docs">Docs</a> in Nav (at src/Nav.jsx:12:9)]

Note: same spacing for all of these
```

for a file, a line and a column on every component, React needs a devtools
hook from its first render: the React devtools extension, or the
[early script](/docs/start).

## change the key

```js
mount({ grabKey: 'alt+shift+g' });
```

`grab: false` leaves grab out. `grab(elements)` copies elements from code.

## send each grab

every grab also fires one `knobs:grab` event on `window` as the copy starts,
with what it copies as its `detail`:

```js
window.addEventListener('knobs:grab', (event) => {
  console.log(event.detail.content, event.detail.entries, event.detail.note);
});
```

`grabSend` sends each grab somewhere too, so nobody has to paste. a URL gets
a POST of `{ "type": "knobs.grab", "payload": ... }` as json; it has to be
the page's own origin, or http(s) on `localhost`, `127.0.0.1` or a
`.localhost` name. a function gets the payload:

```js
mount({ grabSend: '/api/grab' });
mount({ grabSend: (payload) => socket.send(JSON.stringify(payload)) });
```

with the script tag, set it on the tag:

```html
<script src="//unpkg.com/@vinena/knobs/dist/index.global.js" data-grab-send="/api/grab"></script>
```

the copy still happens. the toast says `Copied · Sent` once it went, and
`Send failed` when it did not.

## coming from react-grab

knobs has the same grab, the same line format and the same clipboard
type. remove `react-grab`, mount knobs, and pass `grabKey: "meta+c"`
(`"ctrl+c"` off a Mac) to keep react-grab's key.

## inspect

press `⇧C` (`Shift C` off a Mac) and click an element to see its css in the
panel, as the browser's Elements panel shows it:

- the DOM tree on top, the element selected, with its breadcrumbs under it
- its box: margin, border, padding and content, with their sizes
- its styles, in `simple` mode (what applies) or `advanced` (every rule, in
  cascade order)

while you pick, the box is drawn on the page in the browser's colors, and a
card shows the color, font, contrast and spacing.

click a value to edit it, the checkbox at a line's start turns it off and
on, and `+ add property` adds one. a click on the empty space of a block, or
of the list in `simple` mode, adds one too, under the line you clicked. a click on the header's empty
space adds one before the first line.
as you type a name or a value, a list suggests what the browser takes, as
Chrome's devtools does: every property it knows and the page's custom
properties, then for a value its keywords, the functions devtools suggests
for it, such as `translate` for `transform`, and named colors; inside
`var(` it lists the custom properties. the first match is picked, and grey
text after the caret shows the rest of it, with default arguments such as
`translate(10px, 10px)`, which the page shows at once. one match alone shows
only the grey text. an empty field shows the whole list with none picked.
↑ and ↓ pick one, → or End takes it and you keep typing, ↩ or Tab takes it
and goes on (Tab in a name goes on to the value), typing `(` after a whole
function name takes it too, and esc closes the list. a function goes in with
its arguments selected, so ↑ and ↓ change them right away. with no list
open, ↑ and ↓ change the number at the caret, 10 with shift and 0.1 with
alt, and the page shows each step at once. the changes at the foot count the edits,
`changes (N)`: click it to show each edit as `-` and `+` lines, and it stays
as you leave it. `Z` undoes and `⇧Z` (`Shift Z` off a Mac) redoes while the
focus is in the view and not in a field (⌘Z and Ctrl Z do not), and `copy
prompt for agent` copies a prompt that asks your agent to put them in the
code.

`+ new rule` adds a rule for the element, its selector from the element's
classes. the chips `:hover`, `:focus`, `:focus-visible`, `:active` and
`:focus-within` over the rules force a state: each makes the page draw the
element in that state, and the styles show the rules of that state as
applying. a forced state is no edit, and it ends when you pick another
element or close the view.

the DOM tree can be edited too: double-click a text or an attribute to edit
it, and on the selected line `a` adds an attribute, `F2` edits it as html,
`h` hides it, Delete deletes it and `⇧↑` / `⇧↓` move it among its
siblings, or use the bar under the tree. the html editor colors the html and
numbers its lines; ↩ keeps the indent, `>` closes the tag, `⇧↩` applies and
esc leaves. drag the grip under it to resize it, or click `expand` to give
it the panel's height. drag an element's line by its
handle, `⋮⋮`, to move it before or after another element, or into one. those
edits go into the same changes, and the prompt asks your agent to change the
component, as a re-render may undo an edit of the DOM. `<html>`, `<head>`
and `<body>` and knobs' own nodes and attributes cannot be replaced,
hidden, deleted or moved.

the switch `keep edits after reload` in the panel's settings saves your
edits for the page as you make them. it is off at first, and then a reload
loses them; off forgets them. after a reload, nothing comes back on its own: the changes show `5 edits from before
reload` with `restore` and `dismiss`, and under it the edits as a diff:
the element, `<p> "Reading at any size…"` and its selector, then
`- color: #8a8a8a;` and `+ color: red;`, the first 3 edits until
`and N more` shows them all; an element the page no longer has shows its
selector, its file and line where known, and `(not on page)`. restore makes them again where the
page still has them, and says how many could not be restored. dismiss
forgets them, and so does a new edit, which starts a new saved set. html
and attribute edits wait after restore until you click `apply`, as a page
script could have planted them, and one that could run a script is never
made. a page saves its first 200 edits, up to 256 KB, for 20 pages at most;
forced states are never saved. edits made in knobs' frame, for a pinned
panel or a device, are saved while it shows the same page, and restored in
the frame. saved edits hold the page's text, attribute values and markup as
edited. with the npm package they are in the page's `localStorage`, with the
extension in its own storage.
