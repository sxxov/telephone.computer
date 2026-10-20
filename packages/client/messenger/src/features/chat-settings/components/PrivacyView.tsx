import type { ReactElement } from "react";
import { grouped } from "../../../lib/format";
import { IconTile } from "../../../ui/components/IconTile";
import { FormProgress } from "../../../ui/form/FormProgress";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { clearCaption, type ClearStep } from "../clear";
import { hasMemories, type MemoryCount } from "../memory-count";
import type { SourceFeatures } from "../source-features";
import { removeFromSpaceText } from "../text";

/** Clearing this chat's memories, and how far a clear has got. */
export type MemoryClearView = {
  count: MemoryCount;
  clear: ClearStep;
  /** How many memories the running clear has removed so far; null before the server says. */
  cleared: number | null;
  /** Asks the confirmation: the screen asks it in the native dialog. */
  onAskClear: () => void;
};

/** Taking this chat out of the Space it is shared with. */
export type SpaceRemovalView = {
  /** The Space the chat is shared with. */
  name: string;
  /** What the last removal said when it did not go through; "" otherwise. */
  status: string;
  removing: boolean;
  /** Asks the confirmation: the screen asks it in the native dialog. */
  onAskRemove: () => void;
};

export type PrivacyViewProps = {
  /** The source's disappearing messages and encryption, where it reports them. */
  features: Pick<SourceFeatures, "disappearing" | "encryption">;
  /** Null without a signed-in account: there are no memories to clear. */
  memories: MemoryClearView | null;
  /** Null when the chat is in no Space. */
  space: SpaceRemovalView | null;
};

/** The line under the progress bar: how far the clear has got, once the server says. */
function clearedNote(cleared: number | null): string | null {
  return cleared === null || cleared === 0
    ? null
    : `${grouped(cleared)} cleared`;
}

/** The caption under the section: how the last clear went, then what removing from the Space does or why it did not. */
function captionOf(props: r<PrivacyViewProps>): string | undefined {
  const lines: string[] = [];
  const clear =
    props.memories === null || props.memories.clear === "clearing"
      ? undefined
      : clearCaption(props.memories.clear);
  if (clear !== undefined) lines.push(clear);
  if (props.space !== null)
    lines.push(
      props.space.status === ""
        ? removeFromSpaceText(props.space.name)
        : props.space.status,
    );
  return lines.length === 0 ? undefined : lines.join("\n\n");
}

/** The clear's rows: the progress view while it runs, and Clear all memories once there is something to clear. */
function clearRows(memories: r<MemoryClearView> | null): ReactElement[] {
  if (memories === null) return [];
  const clearing = memories.clear === "clearing";
  const rows: ReactElement[] = [];
  if (clearing)
    rows.push(
      <FormProgress
        key="clearing"
        title="Clearing memories…"
        fraction={null}
        note={clearedNote(memories.cleared)}
      />,
    );
  if (hasMemories(memories.count) || clearing)
    rows.push(
      <FormRow
        key="clear"
        title="Clear all memories"
        tone="destructive"
        disabled={clearing}
        leading={<IconTile icon="trash" tone="destructive" />}
        onPress={memories.onAskClear}
      />,
    );
  return rows;
}

/**
 * Privacy & Security (C137): what keeps this chat private and what it shares.
 * First what the source app reports (disappearing messages, end-to-end
 * encryption), then the app's own actions, each asking first: Clear all
 * memories, which invalidates every memory that cites this chat as deleting a
 * source does (ui.md 3.5), and Remove from Space, which stops sharing its
 * memories with the Space's members. While a clear runs the system progress
 * view waits in its place. A chat with none of these has no section.
 */
export function PrivacyView(props: r<PrivacyViewProps>) {
  const { features, space } = props;
  const clear = clearRows(props.memories);
  const empty =
    features.disappearing === undefined &&
    features.encryption === undefined &&
    clear.length === 0 &&
    space === null;
  if (empty) return null;
  const caption = captionOf(props);
  return (
    <FormSection
      title="Privacy & Security"
      {...(caption === undefined ? {} : { footer: caption })}
    >
      {features.disappearing !== undefined && (
        <FormRow
          title="Disappearing messages"
          value={features.disappearing}
          leading={<IconTile icon="timer" tone="muted" />}
        />
      )}
      {features.encryption !== undefined && (
        <FormRow
          title="Encryption"
          subtitle={features.encryption}
          leading={<IconTile icon="lock" tone="muted" />}
        />
      )}
      {clear}
      {space !== null && (
        <FormRow
          title="Remove from Space"
          tone="destructive"
          disabled={space.removing}
          busy={space.removing}
          leading={<IconTile icon="space" tone="destructive" />}
          onPress={space.onAskRemove}
        />
      )}
    </FormSection>
  );
}
