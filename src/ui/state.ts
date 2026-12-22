/**
 * The Assistant's per-item state store, shared by the item pane (assistant.ts) and, from the bulk
 * work, the bulk window: what a view shows for one item while an action runs and after it ends.
 * Views register a listener and redraw the item's body whenever its state changes.
 */
import type { ActionResult, ActionKind } from "./actions.js";

export type PaneState =
  | { status: "running"; kind: ActionKind; label: string; cancel?: () => void }
  | { status: "error"; kind: ActionKind; message: string }
  | ActionResult
  | { status: "applying"; message: string }
  | { status: "done"; message: string };

export const states = new Map<number, PaneState>();

type Listener = (itemID: number) => void;
const listeners = new Set<Listener>();

/** Watch for state changes on any item; returns the function that stops watching. */
export function onStateChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Store the item's state, then tell every listener. */
export function setState(itemID: number, state: PaneState): void {
  states.set(itemID, state);
  for (const listener of listeners) listener(itemID);
}

/** Forget the item's state, then tell every listener if there was one. */
export function deleteState(itemID: number): void {
  if (states.delete(itemID)) for (const listener of listeners) listener(itemID);
}
