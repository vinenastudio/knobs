import * as engine from "../engine";
import type { KnobsStatePatch, PanelValue, SideValue } from "../types";
import {
  between,
  dockedHandle,
  DRAG_SLOP,
  dragDocked,
  dragTo,
  FLING_SPAN,
  FLING_TRAVEL,
  GLIDE,
  glideTime,
  landSide,
  otherSide,
  type Anchor,
  type Place,
  type Room,
  type Sample,
  settle,
  translateOf,
  velocity,
} from "./place";

/**
 * Where the handle and the panel show on the page, and the drag that moves
 * them: a press that travels drags, on the handle of a closed panel or on the
 * bar over an open one, a fling throws the panel to the other side, and what
 * was dragged glides to where it lands. A pinned panel is a column down its
 * side that no drag moves while it is open: its edge changes its width, and a
 * control in it takes it to the other side.
 */

/** What the drag needs from the panel. */
export interface DragContext {
  /** The host, which is fixed to the side the panel is on. */
  host: HTMLElement;
  wrap: HTMLElement;
  handle: HTMLButtonElement;
  /** The bar over an open panel, which drags it as the handle does a closed one. */
  bar: HTMLElement;
  panel: HTMLElement;
  /** Draw the whole panel again. */
  render(): void;
  /** Open or close the panel, as a click on the handle does. */
  toggle(): void;
}

export interface Drag {
  /**
   * Lay the panel out for the heights there are now: by its top when what is
   * in it changed, the default, or by its edge when the window did.
   */
  layout(anchor?: Anchor): void;
  /** Whether the panel or its handle is being dragged. */
  dragging(): boolean;
  /** Take the panel to the other side of the window, and glide it there. */
  flip(): void;
  /** End a drag the window took away, back where it came from. */
  cancel(): void;
}

export function createDrag(context: DragContext): Drag {
  const { host, wrap, handle, bar, panel } = context;

  /** The heights the panel lays itself out with, as they are now. */
  function measure(): Room {
    return {
      view: window.innerHeight,
      panel: panel.getBoundingClientRect().height,
      handle: handle.getBoundingClientRect().height,
    };
  }

  /** Where the panel last showed, and whether it showed the last time it was placed. */
  let shownTop = engine.getState().panel.top;
  let shownOpen = engine.getState().panel.open;
  /** Whether the panel was pinned the last time it was laid out. */
  let shownDocked = engine.getState().panel.docked;
  /** The panel growing into a column, or back into a card, until it lands. */
  let docking: Animation | null = null;

  /**
   * Make a change to the wrapper show at once, with no transition. A slide
   * that was running stops where the change puts it.
   */
  function jump(change: () => void): void {
    const was = wrap.style.transitionProperty;
    wrap.style.transitionProperty = "none";
    change();
    // Read the style back, so the change is in before the transitions return.
    wrap.getBoundingClientRect();
    wrap.style.transitionProperty = was;
  }

  /**
   * Put the handle and the panel where a place says, on the side it says.
   * Closed, the panel stays where it last showed, so it slides out from its
   * own spot whatever the handle does, and takes the place it has by then
   * when it opens. The layout that closes it still moves it, as closing
   * leaves the search and the panel shows a last time at its new height.
   * The closed slide points the other way on the other side, so a change of
   * side jumps there rather than sweep across the window.
   */
  function placePanel(at: Place, open: boolean, side: SideValue): void {
    if (open || shownOpen) shownTop = at.top;
    shownOpen = open;
    if (wrap.dataset.side !== side) {
      jump(() => {
        wrap.dataset.side = side;
        host.style.left = side === "left" ? "0" : "auto";
        host.style.right = side === "right" ? "0" : "auto";
      });
    }
    if (engine.getState().panel.docked) {
      placeColumn(at, open);
      return;
    }
    host.style.top = `${at.y}px`;
    panel.style.marginTop = `${shownTop - at.y}px`;
  }

  /**
   * Put a pinned panel where it goes: a column from the window's top to its
   * bottom, whatever its place says. Open, it shows no handle, and the host
   * starts at the window's top. Closed, the handle shows where it was put,
   * once the column has slid away.
   */
  function placeColumn(at: Place, open: boolean): void {
    const room = { view: window.innerHeight, handle: handle.getBoundingClientRect().height };
    const y = open ? 0 : dockedHandle(at.y, room);
    host.style.top = `${y}px`;
    panel.style.marginTop = `${-y}px`;
  }

  /** Does nothing here move, as under reduced motion? The stylesheet says. */
  function motionless(): boolean {
    const times = getComputedStyle(wrap).transitionDuration.split(",");
    return times.every((time) => parseFloat(time) === 0);
  }

  /**
   * The panel was pinned, or let go, while it shows: it grows from the box it
   * was into the one it is, the card into the column or back, in the glide's
   * time. Only the panel is laid out as it does, never the page, and the
   * layout waits until it lands, so no height on the way is taken for the
   * panel's own.
   */
  function glideDock(before: DOMRect): void {
    if (typeof panel.animate !== "function" || motionless()) return;
    const after = panel.getBoundingClientRect();
    if (before.top === after.top && before.height === after.height) return;
    const margin = parseFloat(panel.style.marginTop) || 0;
    const going = panel.animate(
      [
        {
          marginTop: `${margin + before.top - after.top}px`,
          height: `${before.height}px`,
          maxHeight: "none",
        },
        { marginTop: `${margin}px`, height: `${after.height}px`, maxHeight: "none" },
      ],
      { duration: GLIDE, easing: "ease-out" },
    );
    docking = going;
    const land = () => {
      if (docking !== going) return;
      docking = null;
      context.render();
    };
    going.finished.then(land, land);
  }

  /**
   * Lay the panel out for the heights there are now and store where it
   * landed. The store renders again from here, which lays it out a second
   * time and finds nothing left to move. A drag owns the place until it ends,
   * and a handle with no height is off the page, with nothing to measure.
   * What is in the panel grows and shrinks by its top, so a row that folds
   * away does so in place, and the window by the edge the panel is flush with.
   * A pinned panel has no place to settle: it is put down its side, and the
   * place it floats at is kept as it is.
   */
  function layout(anchor: Anchor = "top"): void {
    if (dragging || docking) return;
    const stored = engine.getState().panel;
    const turned = stored.docked !== shownDocked;
    const before = turned && stored.open && shownOpen ? panel.getBoundingClientRect() : null;
    shownDocked = stored.docked;
    wrap.dataset.dock = stored.docked ? "true" : "false";
    if (stored.docked) placePanel(stored, stored.open, stored.side);
    else settleFloating(stored, anchor);
    if (before) glideDock(before);
  }

  /** Settle a floating panel for the heights there are, and store where it landed. */
  function settleFloating(stored: PanelValue, anchor: Anchor): void {
    const room = measure();
    const next = room.handle > 0 ? settle(stored, room, anchor) : stored;
    placePanel(next, stored.open, stored.side);
    const moved =
      next.y !== stored.y ||
      next.top !== stored.top ||
      next.edge !== stored.edge ||
      next.tab !== stored.tab;
    if (moved) engine.setState({ panel: next });
  }

  let dragging = false;
  let dragged = false;
  /** The pointer that drags. Another one pressed meanwhile is left alone. */
  let pointer = -1;
  /** What was pressed: the handle or the bar. */
  let grip: HTMLElement = handle;
  let startPointer = 0;
  let lastPointer = 0;
  let startX = 0;
  let lastX = 0;
  /** What the drag moves, where things sat when it took that over, and where they sit now. */
  let moving: "panel" | "handle" | null = null;
  let dragFrom: Place = engine.getState().panel;
  let dragAt: Place = dragFrom;
  /** Where the pointer would put what the drag moves, with no edge pulling it. */
  let loose = 0;
  /**
   * How far the drag carries what shows across, off its side, and down, which
   * is more than nothing only where it took over a glide that had not ended.
   */
  let across = 0;
  let down = 0;
  /** Where the pointer went lately, for its speed as it lets go. */
  let samples: Sample[] = [];

  /** The box of what shows: the panel while it is open, else its handle. */
  function shownBox(open: boolean): { left: number; top: number; width: number } {
    return (open ? panel : handle).getBoundingClientRect();
  }

  /** The window's width less a scrollbar, the room the host is fixed in. */
  function viewWidth(): number {
    return document.documentElement.clientWidth || window.innerWidth;
  }

  function sample(event: PointerEvent): void {
    samples = samples.filter((at) => at.t >= event.timeStamp - FLING_SPAN);
    samples.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
  }

  function press(event: PointerEvent, on: HTMLElement): void {
    if (event.button !== 0 || dragging) return;
    const { y, top, edge, tab } = engine.getState().panel;
    dragging = true;
    grip = on;
    dragged = false;
    pointer = event.pointerId;
    startPointer = event.clientY;
    lastPointer = event.clientY;
    startX = event.clientX;
    lastX = event.clientX;
    samples = [];
    sample(event);
    moving = null;
    dragAt = { y, top, edge, tab };
    grip.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent): void {
    if (!dragging || event.pointerId !== pointer) return;
    // Every move goes by its own step, so the slop is never paid back as a
    // jump.
    const step = event.clientY - lastPointer;
    const stepX = event.clientX - lastX;
    lastPointer = event.clientY;
    lastX = event.clientX;
    sample(event);
    const travel = Math.hypot(event.clientX - startX, event.clientY - startPointer);
    if (!dragged && travel < DRAG_SLOP) return;
    if (!dragged) {
      // A glide still running stops where it shows, and the drag carries it on
      // from there, one to one with the pointer. An open or close slide runs on.
      ({ x: across, y: down } = translateOf(getComputedStyle(wrap).translate));
      wrap.style.transitionProperty = "transform";
      // The edge takes its free shape in the usual time, whatever the last glide took.
      wrap.style.removeProperty("--glide");
    }
    dragged = true;
    // An open panel moves, and takes the hidden handle's place along. A closed
    // one has only its handle to move.
    const { open, side, docked } = engine.getState().panel;
    const target = open ? "panel" : "handle";
    wrap.dataset.drag = target;
    if (target !== moving) {
      moving = target;
      dragFrom = dragAt;
      loose = target === "panel" ? dragAt.top : dragAt.y;
    }
    loose += step;
    // Not through the store: a pointermove is no reason to re-apply every knob.
    // A closed column's handle moves alone, along the window's edge.
    dragAt = docked
      ? dragDocked(loose, dragFrom, measure())
      : dragTo(target, loose, dragFrom, measure());
    placePanel(dragAt, open, side);
    // Across, what shows follows the pointer as far as the window goes.
    const box = shownBox(open);
    const home = box.left - across;
    across = between(across + stepX, -home, viewWidth() - box.width - home);
    wrap.style.translate = `${across}px ${down}px`;
    // Off its edge, the side that was against the window is drawn as a free one.
    wrap.dataset.float = across !== 0 ? "true" : "false";
  }

  /**
   * Put the panel down at a place, or back at its own with null, and glide it
   * there from where it shows: the place goes in, side and all, what shows is
   * measured there, moved back by the difference, and let go, so it slides
   * the rest of the way. The side swaps first, so the glide starts from what
   * shows under the pointer. A long way takes longer, and the edge eases back
   * flush in the same time, so it only stops floating here.
   */
  function land(next: KnobsStatePatch["panel"] | null): void {
    const { open } = engine.getState().panel;
    const from = shownBox(open);
    wrap.style.transitionProperty = "transform";
    wrap.style.translate = "";
    if (next) engine.setState({ panel: next });
    else context.render();
    const to = shownBox(open);
    const x = from.left - to.left;
    const y = from.top - to.top;
    wrap.style.setProperty("--glide", `${glideTime(Math.hypot(x, y))}ms`);
    wrap.dataset.float = "false";
    if (x !== 0 || y !== 0) {
      wrap.style.translate = `${x}px ${y}px`;
      wrap.getBoundingClientRect();
    }
    wrap.style.transitionProperty = "";
    wrap.style.translate = "";
  }

  /**
   * End a drag. One the pointer let go of lands on the side `landSide` picks
   * for where it was let go and how fast it went, at the place it was
   * dragged to. One cut short goes back where it came from.
   */
  function endDrag(event: PointerEvent | null): void {
    if (!dragging) return;
    dragging = false;
    wrap.dataset.drag = "false";
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
    if (dragged && event) {
      sample(event);
      const { open, side } = engine.getState().panel;
      const box = shownBox(open);
      const speed = velocity(samples, event.timeStamp);
      const flung = Math.abs(event.clientX - startX) >= FLING_TRAVEL ? speed.x : 0;
      const middle = box.left + box.width / 2;
      land({
        ...dragAt,
        side: landSide(side, middle, viewWidth(), flung, speed.y),
      });
      // Only a move the user makes is kept for new tabs.
      engine.keepPlace();
    } else if (dragged) land(null);
    else context.render();
    // A pointer press leaves focus on the handle, and the next keypress (the
    // hotkey, say) would then promote it to :focus-visible. Keyboard users
    // never come through here, so they keep their focus.
    handle.blur();
  }

  for (const node of [handle, bar]) {
    // A mouse press must not focus the handle, where a key held mid-drag would
    // turn that focus into a visible ring, nor take the focus from what has it
    // in the panel. Keyboard focus is unaffected.
    node.addEventListener("mousedown", (event: MouseEvent) => event.preventDefault());
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", (event: PointerEvent) => {
      if (event.pointerId === pointer) endDrag(event);
    });
    node.addEventListener("pointercancel", (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      endDrag(null);
      // No click follows a cancel, so there is none to swallow.
      dragged = false;
    });
    // The browser can take the pointer away, and a window that lost the focus
    // may never hear it come up. Either way the panel goes back to its place,
    // and the next click on the handle toggles it. The capture a pointerup lets
    // go of finds the drag already ended, and its click is still swallowed.
    node.addEventListener("lostpointercapture", (event: PointerEvent) => {
      if (!dragging || event.pointerId !== pointer) return;
      endDrag(null);
      dragged = false;
    });
  }
  handle.addEventListener("pointerdown", (event: PointerEvent) => press(event, handle));
  // The close button in the bar is no grip, and a pinned column stays put.
  bar.addEventListener("pointerdown", (event: PointerEvent) => {
    if (event.target === bar && !engine.getState().panel.docked) press(event, bar);
  });
  // The drag that just ended still sends a click. Swallow that one.
  handle.addEventListener("click", () => {
    if (dragged) {
      dragged = false;
      return;
    }
    context.toggle();
  });

  return {
    layout,
    dragging: () => dragging,
    flip(): void {
      if (dragging) return;
      land({ side: otherSide(engine.getState().panel.side) });
      // A move the user makes, kept for new tabs.
      engine.keepPlace();
    },
    cancel(): void {
      if (!dragging) return;
      endDrag(null);
      dragged = false;
    },
  };
}
