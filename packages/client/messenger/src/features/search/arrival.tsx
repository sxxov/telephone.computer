import { useRef, type ReactElement } from "react";
import { Cover, useCoverReveal } from "../../ui";
import type { SearchItem } from "./items";

type Section = "messages" | "memories";

/** A section's fade: the reveal's progress, from 0 while it waits to 1 once its results are in. */
type Fade = Parameters<typeof Cover>[0]["progress"];

/** What the results list draws: Search's items, and the placeholders of a section that has just been answered. */
export type ArrivalItem =
  | SearchItem
  | {
      kind: "leaving";
      key: string;
      section: Section;
      /** How many placeholder rows the section had. */
      count: number;
      progress: Fade;
    };

/** How many placeholder rows each section has in these items; a section that is not waiting is not in it. */
function waiting(items: readonly r<SearchItem>[]): Map<Section, number> {
  const found = new Map<Section, number>();
  for (const item of items)
    if (item.kind === "skeleton")
      found.set(item.section, (found.get(item.section) ?? 0) + 1);
  return found;
}

/** The section a result row belongs to, or null for an item that is none's (a heading, a note, a recent search). */
function sectionOf(item: r<SearchItem>): Section | null {
  if (item.kind === "message") return "messages";
  if (item.kind === "memory") return "memories";
  return item.kind === "viewAll" ? item.section : null;
}

/**
 * One section's arrival (`useCoverReveal`): waiting while its placeholder rows are drawn, then, once the answer is
 * in, its rows fade in as the placeholders fade out over them.
 */
function useSection(count: number | undefined) {
  const last = useRef(count ?? 0);
  if (count !== undefined) last.current = count;
  const reveal = useCoverReveal(count !== undefined);
  return {
    progress: reveal.progress,
    count: last.current,
    leaving: reveal.covering && count === undefined,
  };
}

/**
 * The results arriving over their placeholders (OWN-6, T13): when a section that was waiting is answered, its
 * placeholder rows stay drawn over the rows that replaced them until the rows have faded in and the placeholders out,
 * as a list's rows do. The placeholders hang from a zero-height item after the section's heading (the rows are later
 * items, so they draw over it), so nothing is measured and nothing moves. A section that was never waiting draws its
 * rows at once.
 */
export function useArrival(items: readonly r<SearchItem>[]): {
  items: readonly ArrivalItem[];
  /** The fade of a result row that is arriving, or null for any other item. */
  progressOf: (item: r<SearchItem>) => Fade | null;
} {
  const waits = waiting(items);
  const sections = {
    messages: useSection(waits.get("messages")),
    memories: useSection(waits.get("memories")),
  };
  const listed = items.flatMap((item: r<SearchItem>): ArrivalItem[] => {
    const named = (["messages", "memories"] as const).find(
      (section: Section) =>
        item.kind === "header" && item.key === `header:${section}`,
    );
    if (named === undefined || !sections[named].leaving) return [item];
    return [
      item,
      {
        kind: "leaving",
        key: `leaving:${named}`,
        section: named,
        count: sections[named].count,
        progress: sections[named].progress,
      },
    ];
  });
  return {
    items: listed,
    progressOf: (item: r<SearchItem>) => {
      const section = sectionOf(item);
      return section === null ? null : sections[section].progress;
    },
  };
}

/** A section's placeholder rows, hanging from where the section's rows start and fading out over them. */
export function LeavingRows(
  props: r<{ progress: Fade; children: ReactElement }>,
): ReactElement {
  return (
    <Cover progress={props.progress} hangs>
      {props.children}
    </Cover>
  );
}
