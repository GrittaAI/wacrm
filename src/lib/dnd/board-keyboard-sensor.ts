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
    const self = this as unknown as { listeners: ListenerSet; handleKeyDown: Handler };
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
        inner.removeAll();
      },
    };
    self.listeners.add("keydown", self.handleKeyDown);
  }
}
