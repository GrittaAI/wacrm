import type { KeyboardSensorProps } from "@dnd-kit/core";
import { DialogKeyboardSensor } from "./dialog-keyboard-sensor";

type Handler = (event: Event) => void;

interface ListenerSet {
  add(eventName: string, handler: Handler): void;
  removeAll(): void;
}

/**
 * The keyboard sensor for a board's cards: dnd-kit's KeyboardSensor,
 * listening from the moment a card is picked up.
 *
 * KeyboardSensor only starts listening for the arrow keys in a
 * setTimeout after the pick-up (so the Space that picked the card up
 * doesn't also drop it). When the page is busy drawing the lifted card,
 * that timer can run after the next key, and the key is lost: the card
 * stays put and nothing is said. Here the listener is added at once, in
 * the capture phase on the document (as DialogKeyboardSensor does), which
 * the pick-up's own key has already passed, so it can't drop the card;
 * KeyboardSensor's own late add then does nothing, also when the drag
 * has already ended by then (dnd-kit would add a listener that nothing
 * removes).
 *
 * A key the drag used goes no further (DialogKeyboardSensor), so Space,
 * Enter and the arrows during a drag don't also reach the card's button.
 */
export class BoardKeyboardSensor extends DialogKeyboardSensor {
  constructor(props: KeyboardSensorProps) {
    super(props);
    const self = this as unknown as SensorInternals;
    const inner = self.listeners;
    let keysAdded = false;
    let ended = false;
    self.listeners = {
      add(eventName, handler) {
        if (eventName === "keydown") {
          if (keysAdded || ended) return;
          keysAdded = true;
        }
        inner.add(eventName, handler);
      },
      removeAll() {
        ended = true;
        live.delete(self);
        inner.removeAll();
      },
    };
    live.add(self);
    self.listeners.add("keydown", self.handleKeyDown);
  }
}

interface SensorInternals {
  listeners: ListenerSet;
  windowListeners: ListenerSet;
  handleKeyDown: Handler;
}

/** The keyboard drags under way (one at most in practice). */
const live = new Set<SensorInternals>();

/**
 * Ends every board keyboard drag without telling anyone: removes its key
 * listener on the document and its resize / tab-hidden listeners on the
 * window, and calls none of the drag's callbacks.
 *
 * For a board that goes away mid-drag (a click on a menu link or another
 * board's tab while a card is held). dnd-kit doesn't stop a sensor when
 * its DndContext unmounts, so without this the capture listener would
 * stay, swallow Space, Enter, Escape and the arrows everywhere in the
 * app, and the next Space or Enter would run the gone board's drop and
 * save a move nobody sees. Returns how many it ended.
 */
export function detachBoardKeyboardSensors(): number {
  const all = [...live];
  live.clear();
  for (const sensor of all) {
    sensor.listeners.removeAll();
    sensor.windowListeners.removeAll();
  }
  return all.length;
}
