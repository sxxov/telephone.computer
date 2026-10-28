import type { ReactElement } from "react";
import { grouped } from "../../../lib/format";
import { FormRow, FormSection } from "../../../ui";
import { clearCaption, type ClearStep } from "../clear";
import { countValue, hasMemories, type MemoryCount } from "../memory-count";

/** How many characters the count will have ("12"), for the pending value's bar: the slot is the kit's, so the row is its final size and the count takes its place. */
const COUNT_CHARS = 2;

/** Clearing this chat's memories, and how far a clear has got. */
export type MemoryClearView = {
  step: ClearStep;
  /** How many memories the running clear has removed so far; null before the server says. */
  cleared: number | null;
  /** Asks the confirmation in the app's dialog. */
  onAskClear: () => void;
};

export type MemoriesViewProps = {
  /** How many memories there are; `loading` while the server has not said, and the row is drawn at once with its value on its way. */
  count: MemoryCount;
  /** Opens this chat's memories in Search. */
  onOpen: () => void;
  /** Null without a signed-in account: there are no memories to clear. */
  clear: MemoryClearView | null;
};

/** The line under the waiting row: how far the clear has got, once the server says. */
function clearedNote(cleared: number | null): { subtitle?: string } {
  return cleared === null || cleared === 0
    ? {}
    : { subtitle: `${grouped(cleared)} cleared` };
}

/** The clear's rows, at the end of the section (ui.md 3.5): a waiting row while it runs, and Clear all memories once there is something to clear. */
function clearRows(
  count: r<MemoryCount>,
  clear: r<MemoryClearView> | null,
): ReactElement[] {
  if (clear === null) return [];
  const clearing = clear.step === "clearing";
  const rows: ReactElement[] = [];
  if (clearing)
    rows.push(
      <FormRow
        key="clearing"
        title="Clearing memories…"
        busy
        {...clearedNote(clear.cleared)}
      />,
    );
  if (hasMemories(count) || clearing)
    rows.push(
      <FormRow
        key="clear"
        title="Clear all memories"
        tone="destructive"
        disabled={clearing}
        leading={{ kind: "tile", icon: "trash", tone: "destructive" }}
        onPress={clear.onAskClear}
      />,
    );
  return rows;
}

/** How the last clear went, under the section; nothing while one runs (its waiting row says so) or before any. */
function captionOf(clear: r<MemoryClearView> | null): string | undefined {
  return clear === null || clear.step === "clearing"
    ? undefined
    : clearCaption(clear.step);
}

/**
 * This chat's memories under their own header: "View memories", with how many
 * there are, opens them in Search; Clear all memories ends the section (ui.md
 * 3.5) and asks first, as deleting a source does.
 */
export function MemoriesView(props: r<MemoriesViewProps>) {
  const value = countValue(props.count);
  const waiting = props.count.kind === "loading";
  const caption = captionOf(props.clear);
  return (
    <FormSection
      title="Memories"
      {...(caption === undefined ? {} : { footer: caption })}
    >
      <FormRow
        title="View memories"
        {...(waiting ? { accessibilityLabel: "View memories" } : {})}
        leading={{ kind: "tile", icon: "memory" }}
        trailing={
          waiting
            ? { kind: "pending", chars: COUNT_CHARS, chevron: true }
            : value === undefined
              ? { kind: "chevron" }
              : { kind: "value", value, chevron: true }
        }
        onPress={props.onOpen}
      />
      {clearRows(props.count, props.clear)}
    </FormSection>
  );
}
