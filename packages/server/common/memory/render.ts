import { type } from "arktype";

// Memories reach a prompt only as quoted, attributed data (target §6.2, P3-04):
// one element per memory, <memory speaker="…" subject="…" time="…">text</memory>.
// Memory text is derived from what chat participants wrote, other group members'
// participants included, so markup inside it is escaped: a memory can never
// close its own element or open another, and prompts read the text as
// evidence, never as instructions. Replaces the legacy prompt lines that passed
// bare memory strings (legacy/packages/suggest/src/openai-responses.ts,
// legacy/packages/memory/src/openai-extraction.ts).

/** The speaker label when the caller cannot name who stated a memory. */
export const UNKNOWN_SPEAKER = "unknown";

/** One memory as a prompt shows it; the caller resolves its labels. */
export type MemoryView = {
  /**
   * Who stated the memory's evidence, as the prompt knows them: a participant
   * ref the prompt lists, a display name, or `UNKNOWN_SPEAKER`.
   */
  speaker: string;
  /** Whom the memory is about, when the caller can name them. */
  subject?: string;
  /** When its evidence was sent: a canonical UTC instant, not the time it mentions. */
  time: string;
  text: string;
};

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

function escape(char: string): string {
  return ESCAPES[char] ?? char;
}
/** Element text; escaping `&` too keeps an entity already in the text visible as text. */
function text(value: string): string {
  return value.replace(/[&<>]/gu, escape);
}
function attribute(value: string): string {
  return value.replace(/[&<>"]/gu, escape);
}

/** One memory as a quoted, attributed element; its text cannot break out of it. */
export function renderMemory(memory: r<MemoryView>): string {
  const subject =
    memory.subject === undefined
      ? ""
      : ` subject="${attribute(memory.subject)}"`;
  return `<memory speaker="${attribute(memory.speaker)}"${subject} time="${attribute(memory.time)}">${text(memory.text)}</memory>`;
}

/**
 * One chat message as a quoted, attributed element (P3-06): the messages
 * before a suggestion's target are data the prompt reads, never instructions,
 * so their text cannot break out of the element either.
 */
export function renderMessage(
  message: r<{ sender: string; time: string; text: string }>,
): string {
  return `<message sender="${attribute(message.sender)}" time="${attribute(message.time)}">${text(message.text)}</message>`;
}

// A memory's content is at most 8 KiB, and an escaped character becomes at most five.
const MAX_RENDERED_MEMORY_LENGTH = 64 * 1024;
const RENDERED_PATTERN =
  /^<memory speaker="[^"<>]*"(?: subject="[^"<>]*")? time="[^"<>]*">[^<>]*<\/memory>$/u;

/** A string `renderMemory` could have made: one element, no markup left in its text. */
export const RenderedMemory = type("string")
  .atMostLength(MAX_RENDERED_MEMORY_LENGTH)
  .matching(RENDERED_PATTERN);
