import * as engine from "../engine";
import { now, realNow } from "../engine/clock";
import { type KeyAction, needsFrame, readMessage } from "../engine/frame";
import { onCount, overflowCount } from "../engine/overflow";
import { isMac } from "../engine/ua";
import { setDockWidth, watchColumn } from "../engine/dock";
import { still } from "../engine/matchmedia";
import { frameWindow, panelSized, zoomKey } from "../engine/frames";
import { rewriteMediaText } from "../engine/media";
import { keepMounted } from "../engine/remount";
import { HOST_RESET, holdInTopLayer, LAYER } from "../engine/toplayer";
import { devIconFor, devIconShown } from "../engine/tabicon";
import { keeper } from "../edit/keep";
import { type EditLog, edits } from "../edit/log";
import { clearForced } from "../styles/force";
import { type SystemMedia, watchSystemMedia } from "../engine/system";
import type { GrabControl } from "../grab/control";
import type { InspectControl } from "../grab/inspect";
import type { PreferValue } from "../host";
import type { KnobsState } from "../types";
import { stopAction } from "./actions";
import { type Action, availableActions, type Live } from "./catalog";
import { readColumn, wrapSliding } from "./column";
import { BINDINGS, createKeys, keysListed, type LiveKeys } from "./bindings";
import { createDockSlide } from "./dockslide";
import { button, el, lay } from "./dom";
import { createDrag } from "./drag";
import { createFooter, overflowBadge } from "./footer";
import { icon, knobsMark } from "./icons";
import { createInspector, STYLES_VIEW } from "./inspector";
import {
  comboLabel,
  comboSpoken,
  escapeStep,
  isSearchKey,
  KEYS_FIELD,
  keyAction,
  typeAhead,
  zoomAction,
} from "./keys";
import { createPalette } from "./palette";
import { createPane } from "./pane";
import { pinTip, SIDE_WORD, togglePin } from "./pin";
import { createPrefs } from "./prefs";
import { createRequests, type Requests } from "./requests";
import { createRows } from "./rows";
import { createSettings } from "./settings";
import { createSizer } from "./size";
import { createSlide } from "./slide";
import { stage } from "./stage";
import { createStorageControl } from "./storageaction";
import { CSS } from "./styles";
import { createTips } from "./tooltip";
import { addStyle } from "../engine/style";
import { markOwn, setMark } from "../mark";

export { wallInput } from "./catalog";

export interface PanelOptions {
  /**
   * The keys in force, which the panel shows and lets the user set.
   * Defaults to the built-in ones.
   */
  keys?: LiveKeys;
  /** Grab, where it is on, to show and to turn on from the search. */
  grab?: GrabControl | null;
  /** Inspect, where it is on, to show the styles of what it picks in a view of the panel. */
  inspect?: InspectControl | null;
  /**
   * Show the handle while the panel is closed. Defaults to true. What the
   * user sets in the panel wins over it.
   */
  handle?: boolean;
  /** Who runs the panel, the host or the page, where a host gives the choice. */
  prefer?: PanelPrefer;
  /** A host, such as the extension, runs this copy, and not the page. */
  host?: boolean;
}

/** A host's choice of who runs the panel, as the settings and the footer show it. */
export interface PanelPrefer {
  value(): PreferValue;
  change(value: PreferValue): void;
  /** The footer's name for the copy that runs, such as `extension 0.5.1`. */
  runtime: string;
}

export interface Panel {
  /** Show the host's choice of who runs the panel again, which changed. */
  drawPrefer(): void;
  /** Take the panel off the page and drop every listener. */
  destroy(): void;
}

/**
 * The host's own style. It is as wide and as tall as an open panel whatever
 * the panel is doing, so it never takes a pointer: the stylesheet hands that
 * back to the handle and to a panel that is out, and every other pixel of the
 * box belongs to the page underneath. The side it lives on anchors it to the
 * left or the right edge, and the other edges and its size stay `auto` until
 * set, whatever a popover would give them. Its z-index puts it over the page and grab's boxes where
 * the browser has no top layer for it.
 */
export const HOST_STYLE =
  "position:fixed;top:0;right:auto;bottom:auto;left:auto;width:auto;height:auto;z-index:2147483647;pointer-events:none";

/**
 * Build the panel, put it on the page and keep it in step with the engine. The
 * host carries an open shadow root, so the page cannot style the panel and the
 * panel cannot style the page.
 *
 * The pin in the footer docks the panel to its side as a column the window's
 * height, as wide as the panel is, and the engine puts the page in a frame
 * beside it. An open panel shows no handle: the bar on top has the button that
 * closes it, and drags a floating one. A pinned column's edge changes its width
 * as a floating panel's does, and a control by the pin takes it to the other
 * side. Closing, the column slides all the way off first and
 * the handle comes in after it, so nothing but the column ever stands
 * between the page and the window's edge.
 *
 * The panel lists the knobs that are off their default or were set from it,
 * one row each, in the order they were added or dragged to, and a row opens
 * into an editor. An action run from the panel has a row among them, which
 * runs it. A fresh panel lists the default rows. Everything else is a search
 * away: the add knob button under the rows opens a field that finds knobs,
 * values and actions, and with nothing typed lists them all.
 */
/** The panel's styles with their prefers queries settled by what a host handed over. */
export function ownCss(media: SystemMedia): string {
  const settle = (_whole: string, query: string): string => {
    const scheme = rewriteMediaText(query.trim(), "prefers-color-scheme", media.scheme);
    return `@media ${rewriteMediaText(scheme, "prefers-reduced-motion", media.motion)} {`;
  };
  return CSS.replace(/@media ([^{]+)\{/g, settle).replaceAll(
    "color-scheme: light dark",
    `color-scheme: ${media.scheme}`,
  );
}

/** What reset all does to the page: every edit of inspect's view undone, the states forced taken off, then every knob to its default. */
export function resetPage(log: EditLog = edits, reset: () => void = engine.reset): void {
  log.undoAll();
  clearForced();
  reset();
}

/** What the button that closes the panel says. */
const CLOSE_WORD = "close the panel";

export function createPanel(options: PanelOptions = {}): Panel {
  const keys = options.keys ?? createKeys();
  const prefs = createPrefs({ handle: options.handle });
  const grab = options.grab ?? null;
  const inspect = options.inspect ?? null;
  const mac = isMac();
  // What the actions act on, before anything asks which of them the page has.
  stage.grab = grab;
  stage.inspect = inspect;
  // The requests as the actions drive them. Run from the search, the view
  // hands the focus back to the button the search opened from.
  const requestsHere: Requests = {
    toggle(): void {
      if (palette.searching()) {
        palette.leaveSearch();
        add.focus({ preventScroll: true });
      }
      requests.toggle();
    },
    shows: () => requests.shows(),
    close: () => requests.close(),
  };
  stage.requests = requestsHere;
  const storage = createStorageControl();
  stage.storage = storage;
  const flip = (): void => drag.flip();
  stage.flip = flip;
  /** The actions the page has: grab and inspect only where there is one. */
  const actionsHere = availableActions();
  /** The keys the shortcuts list: grab's, and inspect's and its elements view's, only where there is one. */
  const bindingsHere = BINDINGS.filter(
    (binding) =>
      (binding !== "grab" || grab !== null) &&
      ((binding !== "inspect" && binding !== "elements") || inspect !== null),
  );

  const host = document.createElement("div");
  markOwn(host, "panel");
  host.style.cssText = HOST_STYLE;
  const root = host.attachShadow({ mode: "open" });
  addStyle(root, HOST_RESET);
  const style = addStyle(root, "");

  const stopSystem = watchSystemMedia((media) => {
    style.textContent = media ? ownCss(media) : CSS;
  });

  const wrap = el("div", "wrap");
  const handle = button("handle", "");
  handle.append(knobsMark(16), "knobs");
  handle.title = "drag to move";
  const panel = el("div", "panel");
  // Over every view: what this is, and the way to close it. It drags a floating panel.
  const bar = el("div", "bar");
  const title = el("span", "bar-title");
  title.append(knobsMark(16), "knobs");
  const close = button("close", "");
  close.append(icon("x"));
  close.setAttribute("aria-label", CLOSE_WORD);
  bar.append(title, close);

  // A label, so a click anywhere around the field lands in it. The search
  // and its results start at the panel's inset, as the rows do.
  const head = el("label", "head");
  lay(head, "flush");
  const searchInput = document.createElement("input");
  searchInput.className = "search";
  searchInput.placeholder = "search knobs";
  searchInput.autocomplete = "off";
  searchInput.spellcheck = false;
  setMark(searchInput, KEYS_FIELD);
  searchInput.setAttribute("role", "combobox");
  searchInput.setAttribute("aria-label", "find a knob");
  searchInput.setAttribute("aria-autocomplete", "list");
  searchInput.setAttribute("aria-controls", "devknobs-results");
  searchInput.setAttribute("aria-expanded", "false");
  // For the pointer: escape does the same from the keys.
  const closeSearch = button("search-close", "");
  closeSearch.append(icon("x"));
  closeSearch.tabIndex = -1;
  closeSearch.setAttribute("aria-label", "close the search");
  head.append(searchInput, closeSearch);
  // Where the search opens, under the rows, with its results under it.
  const add = button("add", "");
  add.append(icon("plus"), "add knob");

  // Lies over the add knob button, or the search, while a row is dragged.
  const trash = el("div", "trash");
  trash.append(icon("trash-2"), "remove");
  trash.setAttribute("aria-hidden", "true");

  const body = el("div", "body");
  const empty = el("div", "empty", "nothing emulated");
  const rows = el("div", "rows");
  const results = el("div", "results");
  results.id = "devknobs-results";
  results.setAttribute("role", "listbox");
  results.setAttribute("aria-label", "knobs");
  lay(results, "flush");
  // Says where a row moved to, and why a key was not taken, for assistive tech.
  const said = el("div", "said");
  said.setAttribute("aria-live", "polite");

  // The rows view, which the settings and a feature's view slide in over.
  const home = el("div", "home pane");
  lay(home, "rows");
  home.append(rows, empty, trash, add, head, results);

  const footer = createFooter();
  const { foot, badge, keysToggle, pin } = footer;
  // The tooltip the icon-only controls share. Their aria-label already says
  // the same, so assistive tech is not told twice.
  const tip = el("div", "tip");
  tip.setAttribute("aria-hidden", "true");
  const tips = createTips(tip, wrap);
  pin.addEventListener("click", togglePin);
  tips.tooltip(pin, () =>
    pinTip(
      engine.getState().panel.docked,
      document.documentElement.clientWidth || window.innerWidth,
    ),
  );
  footer.flip.addEventListener("click", flip);
  tips.tooltip(footer.flip, SIDE_WORD);
  close.addEventListener("click", () => toggle(false));
  tips.tooltip(close, () =>
    [CLOSE_WORD, comboLabel(keys.get().panel, mac)].filter(Boolean).join(" · "),
  );

  const settings = createSettings({
    keys,
    prefs,
    grab,
    inspect,
    mac,
    bindingsHere,
    keysToggle,
    said,
    tips,
    render,
    renderKeys,
    handleShown: handleShows,
    showHandle: () => engine.setState({ panel: { handle: true } }),
    devIconShown: () => devIconShown(engine.getState().panel.devIcon, window.location.hostname),
    setDevIcon: (on) =>
      engine.setState({ panel: { devIcon: devIconFor(on, window.location.hostname) } }),
    realPhone: engine.hostSendsUa(),
    setRealPhone: (on) => engine.setState({ panel: { realPhone: on } }),
    keep: keeper,
    native: engine.nativeSwitch()?.setting ?? null,
    setNative: (on) => {
      // The host hears it first, so it is ready for what the driver hands it next.
      engine.nativeSwitch()?.setting.change(on);
      engine.setNative(on, null);
    },
    prefer: options.prefer ?? null,
    runtime: options.prefer?.runtime ?? null,
    setPrefer: (value) => options.prefer?.change(value),
    host: options.host === true,
    searching: () => palette.searching(),
    leaveSearch: () => palette.leaveSearch(),
  });
  // A feature's view, which takes the place of the rows as the settings do.
  const side = createPane({
    root,
    home: add,
    tips,
    openPanel: () => {
      if (!engine.getState().panel.open) toggle(true);
    },
    uncover: () => {
      palette.clear();
      settings.stopRecording();
      settings.setEditing(false);
    },
    render,
  });
  // The settings come after the view, so they ride over it as they slide.
  body.append(home, side.node, settings.view, said);
  const slide = createSlide(body, { home, view: side.node, keys: settings.view }, side.landed);

  /** A view shows unless the settings are over it. */
  const viewing = (): boolean => side.view() !== null && !settings.editing();
  const sizer = createSizer({
    host,
    wrap,
    panel,
    prefs,
    place: () => engine.getState().panel,
    // The frame gives a pinned panel's column the width the panel has or glides to.
    wide: setDockWidth,
    sized: panelSized,
  });
  const requests = createRequests({ said });
  // A pinned panel's column slides here, a frame at a time, and its handle after it.
  const dockSlide = createDockSlide({
    wrap,
    panel,
    clock: () => performance.now(),
    still,
    frame: (run) => window.requestAnimationFrame(run),
    drop: (id) => window.cancelAnimationFrame(id),
  });
  // The frame follows a pinned panel's column where it shows, as it slides and
  // glides. The column is drawn for the frame first, so the edge read is the
  // one that shows.
  const stopColumn = watchColumn((at, time) => {
    const sliding = dockSlide.draw(time);
    const edge = readColumn(
      wrap,
      panel,
      at,
      document.documentElement.clientWidth || window.innerWidth,
    );
    return sliding ? { ...edge, moving: true } : edge;
  });
  // ready() waits for the panel to land, floating or pinned, and its handle with it.
  const stopMoving = engine.watchPanel(() => !dockSlide.resting() || wrapSliding(wrap));

  // The strip comes last, so the tab key reaches it after all the panel holds.
  // The tooltip sits in the wrapper it is placed in, as the panel places the strip.
  panel.append(bar, body, foot, sizer.strip);
  wrap.append(handle, panel, tip);
  root.append(wrap);

  const knobRows = createRows({
    root,
    rows,
    trash,
    said,
    tips,
    render,
    dragging: () => drag.dragging(),
    mac,
  });
  const palette = createPalette({
    root,
    wrap,
    slide,
    searchInput,
    closeSearch,
    add,
    results,
    rows: knobRows,
    actionsHere,
    render,
    editingKeys: () => settings.editing(),
    viewing,
    dropKeys: () => {
      settings.stopRecording();
      settings.setEditing(false);
      side.drop();
    },
  });
  const drag = createDrag({ host, wrap, handle, bar, panel, render, toggle });
  const { layout } = drag;

  /** What the copy inside the width knob's frame last counted, null until it says. */
  let frameCount: number | null = null;

  function liveOf(state: KnobsState): Live {
    const framed = needsFrame(state);
    if (!framed) frameCount = null;
    return { now: now(), real: realNow(), overflow: framed ? frameCount : overflowCount() };
  }

  function render(): void {
    const state = engine.getState();
    const open = state.panel.open;
    wrap.dataset.open = open ? "true" : "false";
    const handleShown = handleShows();
    wrap.dataset.handle = handleShown ? "shown" : "hidden";
    settings.drawHandle(handleShown);
    settings.drawDevIcon(devIconShown(state.panel.devIcon, window.location.hostname));
    settings.drawRealPhone(state.panel.realPhone);
    const nativeNow = engine.nativeSwitch();
    if (nativeNow) settings.drawNative(nativeNow.on, nativeNow.note);
    settings.drawPrefer();
    dockSlide.aim({
      docked: state.panel.docked,
      side: state.panel.side,
      open,
      handle: handleShown,
    });
    panel.toggleAttribute("inert", !open);
    handle.setAttribute("aria-expanded", open ? "true" : "false");
    footer.drawPin(state.panel.docked);
    const live = liveOf(state);
    const anyShown = knobRows.renderRows(state, live);
    const hot = state.overflow && live.overflow !== null && live.overflow > 0;
    knobRows.viewOf("debug")?.value.classList.toggle("hot", hot);
    empty.hidden = anyShown;
    rows.hidden = !anyShown;
    badge.textContent = overflowBadge(state.overflow, live.overflow);
    badge.hidden = badge.textContent === "";
    badge.classList.toggle("hot", hot);
    // The view is drawn at the width the panel glides to, so its height holds.
    sizer.size(() => palette.renderBody(state));
    renderKeys();
    layout();
  }

  /** The handle shows on a closed panel where the user, the mount and the knobs all let it. */
  function handleShows(): boolean {
    return prefs.get().handle && engine.getState().panel.handle;
  }

  /** Show the keys in force: on the handle and the shortcuts. */
  function renderKeys(): void {
    const now = keys.get();
    handle.setAttribute("aria-label", `knobs, press ${comboSpoken(now.panel)}`);
    settings.drawKeys(now);
    knobRows.drawKeys(now);
  }

  /** The clock runs between knob changes, and its readouts with it. */
  function tick(): void {
    const state = engine.getState();
    if (!state.panel.open) return;
    const live = liveOf(state);
    knobRows.tick(state, live);
  }

  /** What had the focus on the page when the panel opened. */
  let focusBefore: Element | null = null;

  /**
   * Open or close the panel. Opened, it shows by the time the store has
   * rendered, and the add knob button takes the focus, where typing a knob's
   * name opens the search with it, or the head of a feature's view where one
   * was left open. Closed, it keeps no focus, so the next
   * keys go to the page, to what had them before it opened when that is
   * still there. Says whether the focus moved, so the key that did it is not
   * typed where the focus went.
   */
  function toggle(open?: boolean): boolean {
    const was = engine.getState().panel.open;
    const next = open ?? !was;
    let moved = false;
    /** The handle, where the focus goes back to it once it shows again. */
    let toHandle = false;
    if (!next) {
      palette.clear();
      settings.setEditing(false);
      settings.stopRecording();
      tips.hide();
      const focused = root.activeElement;
      if (focused instanceof HTMLElement) {
        moved = true;
        focused.blur();
        const back = focusBefore;
        if (back === handle) toHandle = handleShows();
        else if (back instanceof HTMLElement && back !== document.body && back.isConnected) {
          back.focus({ preventScroll: true });
        }
      }
      focusBefore = null;
    } else if (!was) {
      // The focus inside a shadow root, the handle's included, as the host takes none.
      let at = document.activeElement;
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
      focusBefore = at;
    }
    engine.setState({ panel: { open: next } });
    if (toHandle) handle.focus({ preventScroll: true });
    if (!next || was) return moved;
    if (!side.focus()) add.focus({ preventScroll: true });
    return true;
  }

  /** Every knob back to its default, every mode off, the default rows listed and the search left. */
  function resetAll(): void {
    knobRows.clearOpen();
    searchInput.value = "";
    for (const action of actionsHere) stopAction(action);
    resetPage();
  }

  /** Inspect going on leaves the search as grab does, and keeps a focus that is in its view. */
  function onInspect(on: boolean): void {
    const at = root.activeElement;
    if (on && !(at && side.node.contains(at))) palette.onGrab(on);
  }

  function actionOf(id: Action["id"]): Action | undefined {
    return actionsHere.find((action) => action.id === id);
  }

  function onBlur(): void {
    settings.stopRecording();
    knobRows.endReorder(false);
    drag.cancel();
    sizer.cancel();
  }

  const { onPointerDown, onPointerUp } = palette;

  /** Run a key's action. */
  function onAction(action: KeyAction): void {
    if (action === "zoom-in" || action === "zoom-out" || action === "zoom-fit") {
      zoomKey(action);
      return;
    }
    // A drag owns the handle until the pointer is up, hotkey and escape too.
    if (drag.dragging()) return;
    if (action === "toggle") {
      toggle();
      return;
    }
    // The storage view's key shows it from a closed panel too, which it opens.
    if (action === "storage") {
      actionOf("storage")?.run();
      return;
    }
    if (action === "requests" || action === "elements") {
      showView(action);
      return;
    }
    if (action === "settings") {
      showSettings();
      return;
    }
    if (!engine.getState().panel.open) return;
    // A key runs its action alone: the panel's rows stay as they are.
    if (action === "replay") actionOf(action)?.run();
    else if (action === "reset") resetAll();
    else if (action === "search") palette.startBrowsing();
    else toggle(false);
  }

  /** Whether a key's action opens a closed panel, so it is the panel's there too. */
  function opensPanel(action: KeyAction): boolean {
    return (
      action === "toggle" ||
      action === "storage" ||
      action === "requests" ||
      action === "settings" ||
      action === "elements"
    );
  }

  /**
   * The requests' or the elements view's key: it shows its view, opening the
   * panel where it is closed, and leaves the view where it shows already.
   */
  function showView(action: "requests" | "elements"): void {
    const id = side.view();
    const mine = action === "requests" ? requests.shows() : id === STYLES_VIEW;
    if (mine && engine.getState().panel.open && viewing()) {
      side.close();
      return;
    }
    if (mine && id !== null) side.show(id);
    else if (action === "requests") requestsHere.toggle();
    else inspector?.elements();
  }

  /** The settings' key: it shows them, opening the panel where it is closed, and leaves them where they show. */
  function showSettings(): void {
    if (engine.getState().panel.open && settings.editing()) {
      settings.leaveKeys();
      return;
    }
    toggle(true);
    settings.openKeys();
  }

  /**
   * Escape takes one step back at a time, as `escapeStep` says. With the focus
   * out on the page, it closes the panel straight away. A row being dragged
   * goes back where it was first. A field of a feature's view is the view's,
   * not a list filter of the panel's.
   */
  function escape(): void {
    if (drag.dragging() || !engine.getState().panel.open) return;
    if (knobRows.reordering()) {
      knobRows.endReorder(false);
      return;
    }
    const focused = root.activeElement;
    const filter =
      focused instanceof HTMLInputElement &&
      focused.classList.contains("filter") &&
      !side.node.contains(focused)
        ? focused
        : null;
    const openRow = knobRows.openRow();
    const view = openRow ? knobRows.viewOf(openRow) : undefined;
    const step = escapeStep({
      search: palette.searching(),
      filter: filter !== null && filter.value !== "",
      keys: settings.editing(),
      view: side.view() !== null,
      editor: focused !== null && view !== undefined,
    });
    if (step === "search") {
      // Back to the button the search opened from, while the focus was in it.
      const inSearch = focused === searchInput;
      palette.leaveSearch();
      if (inSearch) add.focus({ preventScroll: true });
    } else if (step === "filter" && filter) {
      filter.value = "";
      filter.dispatchEvent(new Event("input"));
    } else if (step === "keys") {
      settings.leaveKeys();
    } else if (step === "view") {
      side.escape();
    } else if (step === "editor" && view) {
      knobRows.openEditor(null);
      view.main.focus();
    } else if (step === "panel") toggle(false);
  }

  /**
   * Shift and the hotkey toggles the panel unless the focus is in a field
   * other than the search. While the panel is out and the focus is in no
   * field, `/` opens the search without typing into it, and with the focus on
   * one of the panel's controls a character opens it with that typed in. A
   * feature's view keeps the characters typed on its controls, and `/` goes
   * back from it to the search.
   * While the frame is up, the zoom keys zoom it instead of the browser.
   * Every other key goes to the page.
   */
  function onKeydown(event: KeyboardEvent): void {
    if (settings.recordingKey(event)) return;
    // Escape takes a tooltip away first, and nothing else with it.
    if (event.key === "Escape" && tips.hide()) {
      event.preventDefault();
      return;
    }
    const zoom = zoomAction(event);
    if (zoom && zoomKey(zoom)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // A binding the panel does not list, such as the elements view's without inspect, leaves its key to the page.
    const action = keyAction(event, keysListed(keys.get(), bindingsHere));
    // A key the panel acts on does only that, not the browser's own as well:
    // the toggle and the views' keys unless a drag holds it, replay and reset
    // while the panel is open. In the search no key the panel took is typed.
    const acts =
      action !== null &&
      action !== "close" &&
      !drag.dragging() &&
      (opensPanel(action) || engine.getState().panel.open);
    const inSearch = event.composedPath()[0] === searchInput;
    if (acts || (action && action !== "close" && inSearch)) event.preventDefault();
    if (action === "close") escape();
    else if (action) onAction(action);
    if (action || drag.dragging() || knobRows.reordering() || !engine.getState().panel.open) return;
    const path = event.composedPath();
    const text = path.includes(panel) && !path.includes(side.node) ? typeAhead(event) : null;
    if (text === null && !isSearchKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    palette.startBrowsing(text ?? "");
  }

  /**
   * The width knob's frame keeps the keys while it has focus and sends these
   * up, along with how many boxes stick out inside it.
   */
  function onMessage(event: MessageEvent): void {
    const message = readMessage(event, frameWindow(), window.location.origin);
    if (message?.type === "key") onAction(message.action);
    else if (message?.type === "overflow") {
      frameCount = message.count;
      render();
    }
  }

  /** The window changed size: the panel keeps inside it, and to the edge it is flush with. */
  function onResize(): void {
    sizer.fit();
    layout("edge");
  }

  const ticker = window.setInterval(tick, 1000);
  const unsubscribe = engine.subscribe(render);
  const stopKeys = keys.subscribe(renderKeys);
  const stopPrefs = prefs.subscribe(render);
  const stopGrab = grab?.subscribe(palette.onGrab);
  const stopInspect = inspect?.subscribe(onInspect);
  // After the palette's, so the view takes the focus the palette let go of.
  const inspector = inspect
    ? createInspector({
        inspect,
        tips,
        prefs,
        key: () => {
          const combo = keys.get().inspect;
          return combo ? comboLabel(combo, mac) : "";
        },
      })
    : null;
  stage.inspector = inspector;
  // A mode that goes on or off, by its key too, shows on its row, as the element inspect holds does.
  const stopModes = actionsHere.flatMap((action) => action.watch?.(render) ?? []);
  const stopCount = onCount(render);
  const stopEdits = edits.subscribe(render);
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerUp, true);
  window.addEventListener("message", onMessage);
  window.addEventListener("resize", onResize);
  window.addEventListener("blur", onBlur);
  // The panel also grows and shrinks between renders, as a list filters or a
  // text box is resized, and lays itself out again each time.
  const resizes = new ResizeObserver(() => layout());
  resizes.observe(panel);

  function attach(): void {
    if (!document.body || host.parentNode === document.body) return;
    document.body.append(host);
    // Taken out of the page, even to go back in, it left the top layer.
    hold.raise();
  }

  render();
  (document.body ?? document.documentElement).append(host);
  // Over the page's own top layer and grab's boxes.
  const hold = holdInTopLayer(host, LAYER.panel);
  if (!document.body) document.addEventListener("DOMContentLoaded", attach, { once: true });
  // A page that clears its <body> as it starts, such as a React root on it, takes the panel too.
  const stopKeeping = keepMounted(host, { restored: () => hold.raise() });
  layout("edge");

  return {
    drawPrefer: () => settings.drawPrefer(),
    destroy(): void {
      settings.stopRecording();
      unsubscribe();
      stopSystem();
      stopKeys();
      if (!options.keys) keys.destroy();
      stopPrefs();
      prefs.destroy();
      stopGrab?.();
      stopInspect?.();
      for (const stop of stopModes) stop();
      if (stage.grab === grab) stage.grab = null;
      if (stage.inspect === inspect) stage.inspect = null;
      if (stage.requests === requestsHere) stage.requests = null;
      storage.destroy();
      if (stage.storage === storage) stage.storage = null;
      if (stage.flip === flip) stage.flip = null;
      if (stage.inspector === inspector) stage.inspector = null;
      stopCount();
      stopEdits();
      clearInterval(ticker);
      tips.destroy();
      settings.destroy();
      side.destroy();
      // After the view, whose closing takes inspect and its box with it.
      inspector?.destroy();
      slide.destroy();
      knobRows.destroy();
      window.removeEventListener("keydown", onKeydown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerUp, true);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onBlur);
      resizes.disconnect();
      stopColumn();
      stopMoving();
      dockSlide.destroy();
      document.removeEventListener("DOMContentLoaded", attach);
      stopKeeping();
      hold.release();
      host.remove();
    },
  };
}
