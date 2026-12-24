import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeyboardSensorProps } from "@dnd-kit/core";
import { BoardKeyboardSensor, detachBoardKeyboardSensors } from "./board-keyboard-sensor";

// No DOM in these tests: a document and window made of EventTargets, enough
// for dnd-kit's KeyboardSensor to start, take keys and stop.
class FakeKeyboardEvent extends Event {
  code: string;
  constructor(code: string) {
    super("keydown", { cancelable: true, bubbles: true });
    this.code = code;
  }
}

/** A document that keeps capture and bubble listeners apart, as browsers do (Node's EventTarget doesn't). */
class FakeDocument {
  nodeType = 9;
  private listeners: Array<{ type: string; fn: EventListener; capture: boolean }> = [];
  constructor(public defaultView: unknown) {}
  addEventListener(type: string, fn: EventListener, options?: boolean | AddEventListenerOptions) {
    this.listeners.push({ type, fn, capture: typeof options === "boolean" ? options : !!options?.capture });
  }
  removeEventListener(type: string, fn: EventListener, options?: boolean | EventListenerOptions) {
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
  }
  dispatchEvent(event: Event) {
    for (const l of this.listeners.filter((x) => x.type === event.type)) l.fn(event);
    return !event.defaultPrevented;
  }
}

function setup() {
  const win = Object.assign(new FakeDocument(null), { KeyboardEvent: FakeKeyboardEvent, Document: class {}, HTMLElement: class {}, SVGElement: class {} });
  const doc = new FakeDocument(win);
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  const added = vi.spyOn(doc, "addEventListener");
  const removed = vi.spyOn(doc, "removeEventListener");
  const handle = { nodeType: 1, ownerDocument: doc };
  const props = {
    event: { target: handle },
    active: "a",
    activeNode: { node: { current: null } },
    context: { current: { collisionRect: null, scrollableAncestors: [] } },
    options: {},
    onStart: vi.fn(),
    onMove: vi.fn(),
    onEnd: vi.fn(),
    onCancel: vi.fn(),
  } as unknown as KeyboardSensorProps;
  return { doc, props, added, removed };
}

afterEach(() => {
  // Tests that leave a drag under way end it here, so each starts with none.
  detachBoardKeyboardSensors();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("BoardKeyboardSensor", () => {
  it("takes the arrow keys straight after the pick-up, before any timer runs", () => {
    vi.useFakeTimers();
    const { doc, props, added } = setup();
    new BoardKeyboardSensor(props);
    const keydown = added.mock.calls.filter(([name]) => name === "keydown");
    expect(keydown).toHaveLength(1);
    expect(keydown[0][2]).toBe(true);
    doc.dispatchEvent(new FakeKeyboardEvent("ArrowDown"));
    expect(props.onMove).toHaveBeenCalledTimes(1);
  });

  it("KeyboardSensor's own late listener adds nothing: one key, one move", () => {
    vi.useFakeTimers();
    const { doc, props, added } = setup();
    new BoardKeyboardSensor(props);
    vi.runAllTimers();
    expect(added.mock.calls.filter(([name]) => name === "keydown")).toHaveLength(1);
    const move = new FakeKeyboardEvent("ArrowDown");
    const stop = vi.spyOn(move, "stopPropagation");
    doc.dispatchEvent(move);
    expect(props.onMove).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalled();
  });

  it("a drag that ended before the timer leaves no listener behind", () => {
    vi.useFakeTimers();
    const { doc, props } = setup();
    new BoardKeyboardSensor(props);
    doc.dispatchEvent(new FakeKeyboardEvent("Space"));
    expect(props.onEnd).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    doc.dispatchEvent(new FakeKeyboardEvent("ArrowDown"));
    doc.dispatchEvent(new FakeKeyboardEvent("Space"));
    expect(props.onMove).not.toHaveBeenCalled();
    expect(props.onEnd).toHaveBeenCalledTimes(1);
  });

  it("lets keys the drag doesn't use carry on", () => {
    const { doc, props } = setup();
    new BoardKeyboardSensor(props);
    const other = new FakeKeyboardEvent("KeyA");
    const stop = vi.spyOn(other, "stopPropagation");
    doc.dispatchEvent(other);
    expect(stop).not.toHaveBeenCalled();
  });

  it("a board that goes away mid-drag leaves no listener and saves nothing", () => {
    vi.useFakeTimers();
    const { doc, props, removed } = setup();
    new BoardKeyboardSensor(props);
    vi.runAllTimers();
    expect(detachBoardKeyboardSensors()).toBe(1);
    // The key listener on the document is gone…
    expect(removed.mock.calls.some(([name]) => name === "keydown")).toBe(true);
    const space = new FakeKeyboardEvent("Space");
    const stop = vi.spyOn(space, "stopPropagation");
    doc.dispatchEvent(new FakeKeyboardEvent("ArrowDown"));
    doc.dispatchEvent(space);
    doc.dispatchEvent(new FakeKeyboardEvent("Enter"));
    doc.dispatchEvent(new FakeKeyboardEvent("Escape"));
    // …so keys reach the rest of the app and no drop, move or cancel runs.
    expect(stop).not.toHaveBeenCalled();
    expect(space.defaultPrevented).toBe(false);
    expect(props.onMove).not.toHaveBeenCalled();
    expect(props.onEnd).not.toHaveBeenCalled();
    expect(props.onCancel).not.toHaveBeenCalled();
    expect(detachBoardKeyboardSensors()).toBe(0);
  });

  it("detaching before KeyboardSensor's late add still leaves nothing behind", () => {
    vi.useFakeTimers();
    const { doc, props } = setup();
    new BoardKeyboardSensor(props);
    detachBoardKeyboardSensors();
    vi.runAllTimers();
    doc.dispatchEvent(new FakeKeyboardEvent("Space"));
    expect(props.onEnd).not.toHaveBeenCalled();
  });

  it("the window's resize and tab-hidden listeners go too", () => {
    const { props } = setup();
    const win = window as unknown as FakeDocument;
    const winRemoved = vi.spyOn(win, "removeEventListener");
    new BoardKeyboardSensor(props);
    detachBoardKeyboardSensors();
    const names = winRemoved.mock.calls.map(([name]) => name);
    expect(names).toContain("resize");
    expect(names).toContain("visibilitychange");
    win.dispatchEvent(new Event("resize"));
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("a drop takes the sensor off the live list", () => {
    const { doc, props } = setup();
    new BoardKeyboardSensor(props);
    doc.dispatchEvent(new FakeKeyboardEvent("Space"));
    expect(props.onEnd).toHaveBeenCalledTimes(1);
    expect(detachBoardKeyboardSensors()).toBe(0);
  });
});
