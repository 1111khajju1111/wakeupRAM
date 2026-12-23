/** How long each step took, in milliseconds, for the last commands. Kept in
 * memory only, and never with the words. Shown in Voice settings, because
 * speed can only be judged on the real phone and connection. */
export interface Timing {
  /** Is it the right voice? */
  voiceCheck?: number;
  /** Speech to text. */
  words?: number;
  /** From the words until Ram knows what to say or do first. */
  thinking?: number;
  /** From then until his voice is heard. */
  voice?: number;
}

let current: Timing = {};
const finished: Timing[] = [];

export const startTiming = (): void => { current = {}; };
/** The first value of each step counts: later ones belong to follow-up questions. */
export const noteTiming = (part: Timing): void => { current = { ...part, ...current }; };
export function finishTiming(): void {
  if (Object.keys(current).length > 0) finished.unshift(current);
  finished.length = Math.min(finished.length, 20);
  current = {};
}

export interface TimingSummary { step: keyof Timing; median: number; slowest: number; count: number }

export function timingSummary(): TimingSummary[] {
  return (["voiceCheck", "words", "thinking", "voice"] as const).flatMap((step) => {
    const values = finished.map((timing) => timing[step]).filter((value) => value !== undefined).sort((a, b) => a - b);
    return values.length === 0 ? [] : [{ step, median: Math.round(values[values.length >> 1]), slowest: Math.round(values.at(-1)!), count: values.length }];
  });
}
