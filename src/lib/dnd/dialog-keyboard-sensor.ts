import { KeyboardSensor, type KeyboardSensorProps } from "@dnd-kit/core";

type Handler = (event: Event) => void;

interface ListenerSet {
  add(eventName: string, handler: Handler): void;
  removeAll(): void;
}

/**
 * dnd-kit's KeyboardSensor, made to work inside a dialog or sheet.
 *
 * Once a drag starts (Space or Enter on the handle), KeyboardSensor
 * listens for arrow keys on the document, in the bubble phase. Base UI's
 * dialog popup stops arrow keys from bubbling out of it (DialogPopup's
 * onKeyDown), so inside a dialog the arrows never arrive and nothing
 * moves.
 *
 * This sensor listens on the same document in the capture phase
 * instead, which runs before anything inside the dialog can stop the
 * key. A key the sensor used (it calls preventDefault on arrows, Space,
 * Enter and Escape during a drag) stops there, so it doesn't also reach
 * the handle (which would start a new drag) or close the dialog (Escape
 * cancels the drag only). Everything else, announcements included, is
 * KeyboardSensor's own.
 */
export class DialogKeyboardSensor extends KeyboardSensor {
  constructor(props: KeyboardSensorProps) {
    super(props);
    const doc = (props.event.target as Node | null)?.ownerDocument ?? document;
    const added: Array<[string, EventListener]> = [];
    const listeners: ListenerSet = {
      add(eventName, handler) {
        const wrapped: EventListener = (event) => {
          handler(event);
          if (event.defaultPrevented) event.stopPropagation();
        };
        doc.addEventListener(eventName, wrapped, true);
        added.push([eventName, wrapped]);
      },
      removeAll() {
        for (const [eventName, wrapped] of added.splice(0)) doc.removeEventListener(eventName, wrapped, true);
      },
    };
    // KeyboardSensor adds its keydown listener in a setTimeout after its
    // constructor, through `this.listeners`, and removes it on drop the
    // same way; swapping the set here moves both to the capture phase.
    (this as unknown as { listeners: ListenerSet }).listeners = listeners;
  }
}
