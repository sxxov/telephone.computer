import { IconTile } from "../../../../ui/components/IconTile";
import type { MemoryProgress } from "../../../sync/memory-progress";
import { FormProgress } from "../../../../ui/form/FormProgress";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import type { GroupItem } from "../../requests";

const STATUS_TEXT: Record<GroupItem["status"], string> = {
  provisioning: "Getting ready: AI is not available yet.",
  active: "Active.",
  paused: "Paused: AI and sharing are off until the Space is paid again.",
  expired: "Expired.",
};

export type SpaceStatusViewProps = {
  status: GroupItem["status"];
  /** How far reading the Space's messages for memories has come; null when nothing is read (C131). */
  progress: MemoryProgress | null;
  onMemories: () => void;
  /** Resubscribe, for the owner of a paused Space only; null for everyone else. */
  resubscribe: { busy: boolean; onPress: () => void } | null;
};

/**
 * The top of a Space: its status line, under it how many of its messages have
 * been read for memories (the system progress view, waiting while nothing has
 * been found yet), the way to the memories its members share, and the owner's
 * Resubscribe on a paused Space. The Space's name and its back button are the
 * native bar's.
 */
export function SpaceStatusView(props: r<SpaceStatusViewProps>) {
  const { progress } = props;
  return (
    <FormSection>
      <FormRow title={STATUS_TEXT[props.status]} />
      {progress !== null && (
        <FormProgress
          title={progress.text}
          fraction={progress.state === "waiting" ? null : progress.fraction}
          note={progress.note}
        />
      )}
      <FormRow
        title="Shared memories"
        chevron
        leading={<IconTile icon="memory" tone="tint" />}
        onPress={props.onMemories}
      />
      {props.resubscribe !== null && (
        <FormRow
          tone="tint"
          title="Resubscribe"
          subtitle="Pay for this Space again to turn AI and sharing back on."
          busy={props.resubscribe.busy}
          disabled={props.resubscribe.busy}
          onPress={props.resubscribe.onPress}
        />
      )}
    </FormSection>
  );
}
