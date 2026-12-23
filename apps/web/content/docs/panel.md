---
title: the panel
meta_title: The knobs panel: open, move, search and pin your knobs
description: Open the knobs panel with Shift K, move it along the window edge, search every knob by name or value, pin the ones you use, and change its shortcuts.
order: 2
updated: 2026-12-23
---

## open and move it

the panel starts closed, as a handle on the right edge of the window. click it or press `⇧K` to open it. it stays open across reloads.

- the `×` at the top right closes it, and so does `⇧K`. the handle shows only while the panel is closed.
- drag the handle, or the top of the open panel, to move it along the edge, or past the middle to the other side.
- drag the panel's inner edge to change its width, from 240px to 720px, or less in a narrow window. it starts at 320px, and a double click on the edge puts it back.

## rows and search

the panel lists the knobs that are off their default, one row each. click a row to open its editor, `↩` puts it back to its default, and holding `↩` for a second takes the row off. `↩` shows on the knobs you changed. drag a row by its six dots to move it, or onto `remove` under the rows to take it off.

the add knob button opens a search. type `dark`, `390`, `+2d`, `tokyo` or `offline`, and enter sets the first result.

## keys

while the panel is out and the focus is in no field:

| key           | what it does                                               |
| ------------- | ---------------------------------------------------------- |
| `⇧K`          | opens and closes the panel                                 |
| `/`           | opens the search                                           |
| `⇧G`          | grabs an element, see [grab](/docs/grab)                   |
| `⇧R`          | replays the page's animations                              |
| `⇧N`          | shows the [requests](/docs/requests-and-storage)           |
| `⇧S`          | shows the [storage](/docs/requests-and-storage)            |
| `⇧E`          | shows the elements view, see [inspect](/docs/grab#inspect) |
| `⇧O`          | shows the settings                                         |
| `⇧` backspace | resets every knob                                          |

`⇧N`, `⇧S`, `⇧E` and `⇧O` open the panel where it is closed, and the same key again leaves the view. every other key goes to the page. the gear in the footer opens the settings, where you can change every key but `/`, to any key or combination, a key alone too, and hide the handle. the browser's own keys and a key another shortcut has are refused. with the extension, the keys you set are the same on every site. the dev tab icon switch there puts a `DEV` ribbon on the tab's icon: on local hosts only by default, or on any host or none, for this tab. turned off or unmounted, the page has its own icons back. with the extension, the real phone mode switch sends the device's user agent with the frame's page loads, so sites serve their mobile site; some sites may sign you out. it is one setting for every tab and site.

## pinning

the pin button in the footer docks the panel to its side, the way devtools dock. the page gets narrower for real, so media queries and fixed boxes follow. press it again to float the panel.

## fresh mode

add `knobs=fresh` to the address to see the page and the panel as a first visit does. nothing is kept while it is on.

```
http://localhost:3000/?knobs=fresh
```
