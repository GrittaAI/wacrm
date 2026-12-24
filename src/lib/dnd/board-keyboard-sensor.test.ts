import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeyboardSensorProps } from "@dnd-kit/core";
import { BoardKeyboardSensor } from "./board-keyboard-sensor";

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
  const win = Object.assign(new EventTarget(), { KeyboardEvent: FakeKeyboardEvent, Document: class {}, HTMLElement: class {}, SVGElement: class {} });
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
});
