/** App-wide signals that don't belong to any one component. */
export const SESSION_ENDED = "wakeupram:session-ended";
export const DATA_CHANGED = "wakeupram:data-changed";

export function emit(name: string, detail?: unknown): void {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

/** Subscribes and returns the matching cleanup, ready to return from an effect. */
export function on(name: string, handler: (detail: unknown) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent).detail);
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}
