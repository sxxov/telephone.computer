import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../groups/components/form/FormRow";
import { FormSection } from "../../../groups/components/form/FormSection";
import type { SyncRow } from "../../../sync/usage-text";

export type SyncStatusGroupProps = {
  /** The Space's name. */
  space: string;
  row: r<SyncRow>;
  /** The call Resume is making (a history call is running): its row waits and is off. */
  resuming: boolean;
  onResume: () => void;
  onUpgrade: () => void;
  /** What the last history call failed with, in words, or "". */
  failure: string;
};

/** The tile of a state: red when memorising stopped, grey when it is paused, the accent otherwise. */
function tone(state: SyncRow["state"]): "tint" | "muted" | "destructive" {
  switch (state) {
    case "exhausted":
      return "destructive";
    case "auto_paused":
    case "manually_paused":
      return "muted";
    case "up_to_date":
    case "analysing":
      return "tint";
  }
}

/**
 * One Space's sync status in Settings (C134): its state in one of five words with the month's figures under
 * it, Resume when history is paused, and Upgrade, for the owner, when the month's messages are used up.
 */
export function SyncStatusGroup(props: r<SyncStatusGroupProps>) {
  const { row } = props;
  return (
    <FormSection
      title={`Sync status · ${props.space}`}
      {...(props.failure === "" ? {} : { footer: props.failure })}
    >
      <FormRow
        title={row.title}
        subtitle={row.subtitle}
        leading={<IconTile icon={row.icon} tone={tone(row.state)} />}
      />
      {row.resume !== null && (
        <FormRow
          tone="tint"
          title="Resume"
          busy={props.resuming}
          disabled={props.resuming}
          onPress={props.onResume}
        />
      )}
      {row.upgrade && (
        <FormRow
          tone="tint"
          title="Upgrade"
          chevron
          onPress={props.onUpgrade}
        />
      )}
    </FormSection>
  );
}
