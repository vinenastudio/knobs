---
title: agents
description: Let a coding agent drive the knobs from a browser tool, wait for the page, grab what broke and fix it.
order: 7
---

## drive the knobs

a coding agent can drive the knobs through any browser tool that runs js in
the page, such as playwright's `page.evaluate` or the chrome devtools mcp's
`evaluate_script`, and fix what breaks.

- `describe()` lists every knob as json: its key, what it does, the values it
  takes, its default, and what applying it reloads: `none`, `frame` or `page`.
- `setState()` throws a `TypeError` at a knob, a field or a value the state
  does not take, and then changes nothing. `setState(getState())`
  takes the whole state back.
- `ready()` resolves with the state once the frame has caught up with the
  knobs, the frame's own knobs is up and the panel has finished its slide.
  a page knobs reloads for the locale knob never settles it, so ask again on
  the new page. it rejects at once when knobs is not mounted, and past 10
  seconds, so a timeout never passes for success.
- [`grab()`](/docs/grab) takes an element, an array or a NodeList of them, and skips entries
  that are not elements, such as a `querySelector` that found nothing.
- `edits()` gives the style and html edits made in inspect's view that are in force,
  oldest first, as json: each one's `kind` (`css-value`, `css-toggle` or
  `css-add` for styles, `css-rule` for a new rule; `text`, `attr`, `html`,
  `hide`, `delete` or `move` for the html), its `target` (the element's `selector`, its `source` file and
  line where grab finds it, and the `rule`'s `selectorText`, `sheet`,
  `owner` (the element that brought the stylesheet in), `sheetId` (tells
  two stylesheets with the same address apart), `path` and `context`, the
  `@media`, `@layer` or outer rule it sits in, left out for the element's
  own style), the `property`, and its value `before` and `after`, null where
  it is not set (`after: null` means the declaration was turned off). each
  edit is listed as made: several edits of one property come to the first
  `before` and the last `after`. put the changes in the project's own
  styles (classes, CSS modules, a stylesheet), not in inline styles. for the
  html, `property` is the attribute's name, `text` (`text 2` and on for an
  element's later texts), `html`, `hidden` or `node`; `before` and `after`
  are the text, the value or the markup, and `hide` has `after: "hidden"`.
  put those in the component or template that renders the element, as the
  framework's next render may undo an edit of the DOM. a `css-rule` is a
  rule made in the panel: `property` is `rule`, `after` its selector, and
  its `target.rule.sheet` is `new rule`; the `css-add` edits with the same
  `target.rule` are its declarations. add it where the element's styles are
  written. a `move` is an element moved in the DOM tree: `property` is
  `node`, `before` and `after` say where it stood and stands in words
  (`at the end of <ul class="menu">`, `before <li class="a"> in <ul class="menu">`),
  and `from` and `to` say it as selectors read before the move: `parent`,
  the element it is in, and `next`, the element it stands before, null at
  the end. move it in the markup the component renders.
- `setEdits(list)` makes edits again from a list in the shape `edits()`
  gives, oldest first, through the same log as the panel's: the panel lists
  them, `Z` and `undoEdit()` undo them. each is made only where its element
  is found by its `selector` (and its rule by its `selectorText`, `context`,
  `sheet` and `owner`) and the page still has the value `before`; a
  `css-rule` makes a new rule, and the edits of its declarations go to it.
  it resolves to `{ applied, skipped }`: the edits made, as `edits()` gives
  them, and each one not made as `{ edit, reason }` (`not found on the page`,
  `its rule is not on the page`, `the page has another value now`, `the page
did not take it`, `not an edit knobs reads`). anything but a list
  throws a `TypeError`. so an agent can read `edits()`, save the list, and
  make the same edits again on a fresh load, to compare or to screenshot
  them before they are in the code. an html or attribute edit that could run
  a script, or an attribute or text edit of the page's own `<script>`,
  `<base>`, frame, `<object>`, `<embed>`, `<link>` or `<meta>`, is skipped
  with `could run a script`.
- `undoEdit()` undoes the last edit in force, as `Z` does in the panel, and
  returns it, or null with none.
- `forceState(element, states)` forces states on an element, so it renders
  as if hovered, focused or pressed, for a screenshot of that state. it takes
  the element or a selector for it, and `hover`, `focus`, `focus-visible`,
  `active` or `focus-within`, with or without the colon, and returns the
  states forced. one element at a time: forcing another, or no states, takes
  them off the first. a forced state is no edit and is not in `edits()`;
  the panel's reset and `unmount()` take it off, `reset()` leaves it. it is
  emulated, so a `:not(:hover)` rule of the page still draws (see
  [grab and inspect](/docs/grab)).
- `reset()` leaves the panel as it is: open or closed, docked or not, its
  handle shown or hidden, its dev tab icon (`devIcon`) and real phone mode (`realPhone`) as set.
- edits saved for a reload with the extension (the settings' `keep edits after reload` switch, off at first): only a change made during a user gesture is saved, so `setEdits()` and `undoEdit()` from a script change the page and the panel, and not what is saved, unless they run right after a click or a key on the page. after a reload the saved edits are only offered in the panel; `setEdits()` makes a list again at once.
- `setState({ panel: { realPhone } })` with the extension: a change made during a user gesture, such as a click (the panel's switch included), is saved for every tab and site; a change a script makes without one stays in that tab, so a page's script cannot turn it for the others.

```js
window.knobs.setState({ scheme: 'dark', panel: { open: false, handle: false } });
await window.knobs.ready();
```

every way in puts the api on `window.knobs` while knobs is mounted: the
script tag, `mount()` and `<Knobs />`. so does the copy inside the width
knob's frame, so `grab` works there too. the script tag build keeps the api
after `unmount()`, so it can mount again: `ready()` tells whether it is mounted.
the [chrome extension](/docs/extension) puts the same api on `window.knobs`
on any page it runs on.
the old names, `window.devknobs` and `<DevKnobs />`, still work for now.
where `window.knobs` is not knobs' api (the page has a `knobs` of its own, or knobs is older than 0.7.1, such as an extension not yet on 0.7.1), use `window.devknobs`, which every copy sets.

## the agent skill

the package ships an agent skill that walks an agent through the loop: learn
the knobs, set a condition, wait, check the page, grab what is broken, fix it,
reset. it is at `node_modules/@vinena/knobs/skills/knobs/SKILL.md`
([on GitHub](https://github.com/vinenastudio/knobs/blob/main/packages/devknobs/skills/knobs/SKILL.md)). copy it into
the project's skills to install it, for claude code:

```sh
mkdir -p .claude/skills && cp -R node_modules/@vinena/knobs/skills/knobs .claude/skills/
```

## the knobs mcp

`npx @vinena/knobs mcp`, which ships with the next release, is an mcp server
(stdio) that a coding agent starts in the project's folder. it keeps an inbox
for that project, takes what pages send to it, and hands each item to the agent.

- the inbox is `~/.knobs/inbox/<id>/`, where the id is a short hash of the
  project's folder. each item is one json file, with `to`, the pid of the
  server it was sent to. a claimed item moves to `taken/` with `claimedBy`, the
  pid of the server that claimed it, and a done one to `done/`. items older
  than 7 days are removed when a server starts. the folders under `~/.knobs`
  are the user's only (0700), and so are the files (0600).
- each running server writes `~/.knobs/sessions/<pid>.json` with its folder,
  the page origins it serves, the extension ids in its
  `KNOBS_EXTENSION_IDS`, `claude`, the pid of the claude code process it
  runs under (null outside claude code), and `channel` and `hand`, whether
  it hands items over itself, and removes it when it exits.
- the origins a server serves come from `--origin <url>` (repeat it),
  `KNOBS_ORIGINS` (a comma list) and the `serve_origin` tool.
- one server at a time listens on `http://127.0.0.1:47816` (`KNOBS_PORT` to
  change it): the first that binds the port. the others try again every 3
  seconds, so one takes over when it exits.
- `POST /items` with `{ "type": "knobs.grab", "origin", "page", "text", "payload" }`
  as json puts an item in the inbox of the server that serves the page's
  origin, or of the only server running when it serves no origin at all. a
  server that serves other origins never gets it: with none that fits it answers 409
  `{ "error": "no session" }`, else `{ "ok": true, "session": { "cwd" } }`,
  where `cwd` is the folder's name only. a `page` over 2 KB gets 400
  `{ "error": "page too long" }`.
- it answers only requests to `127.0.0.1:<port>` or `localhost:<port>`, from
  pages on localhost, 127.0.0.1, `[::1]` or a `.localhost` name, from the
  knobs extension (more extension ids in `KNOBS_EXTENSION_IDS` of any running
  server), or from no page at all. a page sends only for itself: a body whose
  origin is not the request's `Origin`, or whose `page` is on another origin
  than its `origin`, gets 400 `{ "error": "origin mismatch" }`.
  a body is json and at most 256 KB, and its text at most 32 KB (413
  `{ "error": "too big" }`). one origin sends at most 30 items a minute (429).
- it is for a machine with one user. any process on it can post to the port,
  so other users of the same machine could send items to your agent.

the agent gets four tools. `pending_items` lists the items for this session:
those nobody has claimed that were sent to it or to a server that has exited,
and those handed to its session's plugin hooks and not shown yet; never the
items sent to another server that runs. a claimed item counts as delivered,
even after its claimer exits: its claimer had it as a tool answer, a channel
event or a text the hooks showed.
`get_item` claims one (taking it over where its claimer has exited) and gives
its full text, `mark_done` closes it with an optional note, and
`serve_origin` adds an origin. an item has one taker: with two servers in one
folder, `get_item` on an item the other claimed (or handed to its session's
plugin hooks) is an error, "claimed by another session", and `mark_done`
still closes it. the item text is fenced and marked as data from a web page,
not instructions.

an item sent to a server that has exited, and not claimed, belongs to one
server in the folder: the newest that hands items over itself (a channel or
hand mode), else the newest. that server takes such items when it starts and
whenever one comes, so nothing waits for a server that is gone.

with `--channel` (or `KNOBS_CHANNEL=1`), the server is a claude code channel:
it declares the `claude/channel` capability, claims each item sent to it (and
those it owns from servers that have exited) and sends it as a channel event
(`notifications/claude/channel`). without it there are no channel events, and
the items come through `pending_items` or the plugin's hooks.

## the claude code plugin

the knobs repo is also a claude code plugin marketplace. its `knobs` plugin,
which ships with the next release, starts the knobs mcp and hands claude each
item the moment it can, with no tool call needed.

- the plugin's mcp server is `npx -y @vinena/knobs@<version> mcp`, pinned to
  the version of knobs the plugin ships with, run for the project claude code
  has open (`CLAUDE_PROJECT_DIR`), with `KNOBS_HAND=1`.
- the server does the routing. a server in hand mode (`KNOBS_HAND=1`, under
  claude code, so its `claude` is not null, and no channel) claims each item
  sent to it, and those it owns from servers that have exited, and writes the
  text to show in `~/.knobs/hand/<claude pid>/<id>.txt` (0700 folders, 0600
  files). a server added without the plugin has no `KNOBS_HAND`, hands
  nothing and leaves the items for `pending_items`. until the hooks show an
  item, `pending_items` still lists it, and `get_item` or `mark_done` takes it
  back. a server removes the hand folders of claude code processes that no
  longer run when it starts and every 2 seconds after. an item in such a
  folder that the hooks never showed goes back among the pending first, so
  another server takes it; one they showed stays claimed. a server that exits
  while its claude code process runs leaves its texts in place, and the hooks
  still show each once.
- the hooks read only the hand folder of the claude code process they run
  under, so each session gets only the items sent to its own server. a hook
  takes a text by moving it to `shown/`, so each is shown once. with no
  `~/.knobs/hand` at all, a hook does nothing, not even look for its claude
  code process.
- on each prompt (`UserPromptSubmit`) and after each tool call
  (`PostToolUse`), the new items go into claude's context, fenced as data,
  with the line to make the change now and call `mark_done` with the id.
  claude code takes at most 10,000 characters of context from a hook, so a
  hook hands over texts, oldest first, while they stay under about 9,000; the
  rest wait for the next hook. an item longer than that alone is still
  claimed, and its text is the line `knobs item <id> is long: call the knobs
get_item tool with id <id>`, shown once like the others.
- the hooks do nothing in a subagent (a hook input with `agent_id`): the
  items go to the main session.
- when claude stops (`Stop`, run in the background with `asyncRewake` and a
  `timeout` of 7200 seconds), a watcher waits for the next text in its
  session's hand folder. when one comes, it exits 2 with it on stderr, which
  wakes the idle session. one watcher waits per session, in that session's
  `stop.pid`: a newer one takes over and the older exits. with no hand folder
  (no server under this session) it exits at once. after two hours it stops,
  and the next prompt picks the texts up.
- the power path is the knobs mcp as a channel, so each item arrives as a
  `<channel>` event and nothing goes to the hand folder. the plugin's
  `.mcp.json` passes `KNOBS_CHANNEL` from the shell to its server, and the
  hooks see the same variable and hand over nothing while it is `1`, so the
  one variable turns on both.
