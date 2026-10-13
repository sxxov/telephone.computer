import type { CommitJob } from "@common/contracts/http/internal/commit";
import type { RejectedMemories } from "@common/contracts/memory";
import { commitEntry, type CalendarRefs } from "./calendar";
import type { ExtractionRefs } from "./extract";
import type { AcceptedMemory } from "./validate";

type MemoryResults = Pick<
  CommitJob,
  "memories" | "citations" | "supersessions" | "calendar"
>;

function resolve<T>(map: ReadonlyMap<string, T>, ref: string): T {
  const value = map.get(ref);
  // Validation admitted only refs the plan made, so a miss is a programming error.
  if (value === undefined) throw new TypeError("Unresolved extraction ref");
  return value;
}

/**
 * A window's accepted memories, from all its calls in order, as the commit
 * carries them: each memory with its source range and its speaker and
 * subject as stored sender refs, and its citations, supersessions and
 * calendar entries by its index, refs resolved to stored identities.
 */
export function memoryResults(
  accepted: readonly r<AcceptedMemory>[],
  refs: r<ExtractionRefs>,
): MemoryResults {
  const source = (ref: string) => {
    const message = resolve(refs.messages, ref);
    return {
      sourceMessageId: message.sourceMessageId,
      revision: message.revision,
    };
  };
  const calendarRefs: CalendarRefs = {
    entry: (ref) => resolve(refs.calendar, ref),
    source,
  };
  return {
    memories: accepted.map((memory) => ({
      content: memory.content,
      sourceStartAt: memory.sourceStartAt,
      sourceEndAt: memory.sourceEndAt,
      speakerRef: resolve(refs.participants, memory.speakerRef),
      ...(memory.subjectRef === null
        ? {}
        : { subjectRef: resolve(refs.participants, memory.subjectRef) }),
    })),
    citations: accepted.flatMap((memory, index) =>
      memory.sourceRefIds.map((ref) => ({ memory: index, ...source(ref) })),
    ),
    supersessions: accepted.flatMap((memory, index) =>
      memory.supersedesIds.map((ref) => ({
        memory: index,
        supersedesMemoryId: resolve(refs.memories, ref),
      })),
    ),
    calendar: accepted.flatMap((memory, index) =>
      memory.calendar.map((entry) => commitEntry(entry, index, calendarRefs)),
    ),
  };
}

/** Two calls' drop counts added together. */
export function addRejections(
  left: r<RejectedMemories>,
  right: r<RejectedMemories>,
): RejectedMemories {
  const total: Record<string, number> = { ...left };
  for (const [reason, count] of Object.entries(right))
    total[reason] = (total[reason] ?? 0) + count;
  return total as RejectedMemories;
}
