import type { MemoryResult } from "./results";

/**
 * The memory a Sources opener already holds (Search: its text, date, owner and chat), kept until the sheet reads it, so
 * the sheet draws the memory in its first frame and only the cited messages wait (C146, M2). The sheet still reads the
 * memory by id and takes that read's answer when it comes; the seed is only what stands in until then.
 */
let held: r<MemoryResult> | null = null;

/** Keeps the memory the next Sources sheet will open. */
export function holdMemoryForSources(memory: r<MemoryResult>): void {
  held = memory;
}

/** The held memory, when it is the one the sheet opens. */
export function heldMemoryFor(memoryId: string): r<MemoryResult> | null {
  return held !== null && held.id === memoryId ? held : null;
}

/**
 * What the sheet shows: the read's answer once it has come (a memory a source change invalidated, or one that is no
 * longer available, answers nothing to show), else what the opener held.
 */
export function memoryToShow(
  answered: boolean,
  read: r<MemoryResult> | null,
  seed: r<MemoryResult> | null,
): r<MemoryResult> | null {
  if (answered) return read;
  return read ?? seed;
}
