import type { SourceNetwork } from "@common/contracts/source";
import { formatDay } from "../../lib/format";
import {
  ownerLabel,
  sourceCountLabel,
  spaceLabel,
  type MemoryResult,
} from "./results";

/** What a memory's row says (the kit's `MemoryRow`), from a result. */
export type MemoryRowFacts = {
  text: string;
  owner: string;
  source?: { title: string; network?: SourceNetwork };
  space?: string;
  replacedBy?: string;
  sources?: string;
};

/** What a replaced memory says about what replaced it. */
function replacedText(memory: r<MemoryResult>): string | undefined {
  if (memory.replacedBy === null) return undefined;
  return memory.replacedBy.text === null
    ? "Replaced by a newer memory"
    : `Replaced by “${memory.replacedBy.text}”`;
}

/** The chat a memory comes from and the day, as its row's source line says them: "Tan family · 12 Oct". */
function sourceOf(
  memory: r<MemoryResult>,
  now: number,
): { title: string; network?: SourceNetwork } {
  const date = formatDay(memory.at, { now });
  const title =
    date === "" ? memory.chat.title : `${memory.chat.title} · ${date}`;
  return memory.chat.network === null
    ? { title }
    : { title, network: memory.chat.network };
}

/**
 * A memory as Search lists it (ui.md 3.6): its words, whose it is, the chat
 * and day it comes from, the Space it is shared in, how many messages it
 * cites, and what replaced it.
 */
export function memoryRowOf(
  memory: r<MemoryResult>,
  now: number,
): MemoryRowFacts {
  const replaced = replacedText(memory);
  return {
    text: memory.text,
    owner: ownerLabel(memory.owner),
    source: sourceOf(memory, now),
    ...(memory.spaceName === null
      ? {}
      : { space: spaceLabel(memory.spaceName) }),
    ...(replaced === undefined ? {} : { replacedBy: replaced }),
    sources: sourceCountLabel(memory.citations.length),
  };
}

/**
 * The top of a memory's Sources sheet (ui.md 3.8): its words, whose it is,
 * and the Space and day it comes from ("Family Space · 12 Oct").
 */
export function memoryHeadingOf(
  memory: r<MemoryResult>,
  now: number,
): MemoryRowFacts {
  const where = [
    memory.spaceName === null ? "" : spaceLabel(memory.spaceName),
    formatDay(memory.at, { now }),
  ].filter((part: string) => part !== "");
  return {
    text: memory.text,
    owner: ownerLabel(memory.owner),
    ...(where.length === 0 ? {} : { source: { title: where.join(" · ") } }),
  };
}
