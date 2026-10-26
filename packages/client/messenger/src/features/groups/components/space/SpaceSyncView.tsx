import { Callout, FormBlock, FormRow, FormSection } from "../../../../ui";
import type { SyncRow } from "../../../sync/usage-text";

export type SpaceSyncViewProps = {
  row: r<SyncRow>;
  /** The call Resume is making (a history call is running): its row waits and is off. */
  resuming: boolean;
  onResume: () => void;
  onUpgrade: () => void;
  /** What the last history call failed with, in words, or "". */
  failure: string;
};

/** The tile of a state: red when memorising stopped, neutral when it is paused, the accent otherwise. */
function tone(row: r<SyncRow>): "accent" | "neutral" | "destructive" {
  if (row.livePaused && row.state !== "exhausted") return "neutral";
  switch (row.state) {
    case "exhausted":
      return "destructive";
    case "auto_paused":
    case "manually_paused":
      return "neutral";
    case "up_to_date":
    case "analysing":
      return "accent";
  }
}

/**
 * The Space's sync status on its own screen (C134, moved from Settings by C137): its state with the month's figures
 * under it (live messages paused when the month's quota is used, even while the gift keeps history going), Resume
 * when history is paused, and Upgrade, for the owner, when the month's messages are used up.
 */
export function SpaceSyncView(props: r<SpaceSyncViewProps>) {
  const { row } = props;
  return (
    <>
      <FormSection title="Sync status">
        <FormRow
          title={row.title}
          subtitle={row.subtitle}
          leading={{ kind: "tile", icon: row.icon, tone: tone(row) }}
        />
        {row.resume !== null && (
          <FormRow
            title="Resume"
            busy={props.resuming}
            disabled={props.resuming}
            onPress={props.onResume}
          />
        )}
        {row.upgrade && (
          <FormRow
            title="Upgrade"
            trailing={{ kind: "chevron" }}
            onPress={props.onUpgrade}
          />
        )}
      </FormSection>
      {props.failure !== "" && (
        <FormBlock>
          <Callout tone="destructive" body={props.failure} />
        </FormBlock>
      )}
    </>
  );
}
