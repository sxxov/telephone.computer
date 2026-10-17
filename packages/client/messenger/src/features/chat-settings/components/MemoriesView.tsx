import { IconTile } from "../../../ui/components/IconTile";
import { FormProgress } from "../../groups/components/form/FormProgress";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { clearCaption, type ClearStep } from "../clear";
import { countValue, hasMemories, type MemoryCount } from "../memory-count";

export type MemoriesViewProps = {
  count: MemoryCount;
  clear: ClearStep;
  /** How many memories the running clear has removed so far; null before the server says. */
  cleared: number | null;
  /** Opens this chat's memories in Search. */
  onOpen: () => void;
  /** Asks the confirmation: the screen asks it in the native dialog. */
  onAskClear: () => void;
};

/** The line under the progress bar: how far the clear has got, once the server says. */
function clearedNote(cleared: number | null): string | null {
  return cleared === null || cleared === 0
    ? null
    : `${cleared.toLocaleString("en-US")} cleared`;
}

/**
 * This chat's memories: how many there are, where to read them, and Clear all
 * memories, which asks first. While a clear runs the system progress view
 * waits in its place (the server clears in batches and does not say how many
 * there are in all); afterwards the caption says how it went. Clearing
 * invalidates every memory that cites this chat, as deleting a source does
 * (ui.md 3.5).
 */
export function MemoriesView(props: r<MemoriesViewProps>) {
  const value = countValue(props.count);
  const clearing = props.clear === "clearing";
  const caption = clearing ? undefined : clearCaption(props.clear);
  return (
    <FormSection {...(caption === undefined ? {} : { footer: caption })}>
      <FormRow
        title="Memories"
        chevron
        leading={<IconTile icon="memory" tone="tint" />}
        {...(value === undefined ? {} : { value })}
        onPress={props.onOpen}
      />
      {clearing && (
        <FormProgress
          title="Clearing memories…"
          fraction={null}
          note={clearedNote(props.cleared)}
        />
      )}
      {(hasMemories(props.count) || clearing) && (
        <FormRow
          title="Clear all memories"
          tone="destructive"
          disabled={clearing}
          leading={<IconTile icon="trash" tone="destructive" />}
          onPress={props.onAskClear}
        />
      )}
    </FormSection>
  );
}
