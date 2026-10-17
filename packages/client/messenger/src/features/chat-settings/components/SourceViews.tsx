import type { SourceNetwork } from "@common/contracts/source";
import { IconTile } from "../../../ui/components/IconTile";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { networkLabel } from "../../chats/format";
import type {
  LeaveAction,
  LeaveState,
  SourceFeatures,
} from "../source-features";
import { sourceCaption } from "../text";

/** The group's description, as plain information. */
export function AboutView(props: r<{ description: string }>) {
  return (
    <FormSection>
      <FormRow
        title="Group description"
        subtitle={props.description}
        leading={<IconTile icon="description" tone="muted" />}
      />
    </FormSection>
  );
}

/** The group's settings the source reports; each row is there only because the source gave it. */
export function SettingsView(props: r<{ features: SourceFeatures }>) {
  const { features } = props;
  return (
    <FormSection>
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
      {features.permissions !== undefined && (
        <FormRow
          title="Group permissions"
          subtitle={features.permissions}
          leading={<IconTile icon="settings" tone="muted" />}
        />
      )}
      {features.invite !== undefined && (
        <FormRow
          title="Invite via link"
          chevron
          leading={<IconTile icon="link" tone="tint" />}
          onPress={features.invite}
        />
      )}
    </FormSection>
  );
}

export type LeaveViewProps = {
  features: SourceFeatures;
  network: SourceNetwork;
  exit: LeaveState;
  report: LeaveState;
  /** What the last try said when it failed; "" otherwise. */
  status: string;
  /** Asks the confirmation: the screen asks it in the native dialog. */
  onAsk: (action: LeaveAction) => void;
};

/** One of Exit group and Report group: the action, or once done what was done. */
function LeaveRow(
  props: r<{
    action: LeaveAction;
    state: LeaveState;
    network: SourceNetwork;
    onAsk: (action: LeaveAction) => void;
  }>,
) {
  const exit = props.action === "exit";
  if (props.state === "done")
    return (
      <FormRow
        title={
          exit
            ? "You left this group"
            : `Report sent to ${networkLabel(props.network)}`
        }
        leading={<IconTile icon="check" tone="muted" />}
      />
    );
  return (
    <FormRow
      title={exit ? "Exit group" : "Report group"}
      tone="destructive"
      busy={props.state === "pending"}
      disabled={props.state === "pending"}
      leading={<IconTile icon={exit ? "exit" : "report"} tone="destructive" />}
      onPress={() => props.onAsk(props.action)}
    />
  );
}

/**
 * Exit group and Report group, each a destructive row that asks first. A
 * source that supports neither has no section; a failed try is said under
 * the rows.
 */
export function LeaveView(props: r<LeaveViewProps>) {
  const { features } = props;
  return (
    <FormSection {...(props.status === "" ? {} : { footer: props.status })}>
      {features.exit !== undefined && (
        <LeaveRow
          action="exit"
          state={props.exit}
          network={props.network}
          onAsk={props.onAsk}
        />
      )}
      {features.report !== undefined && (
        <LeaveRow
          action="report"
          state={props.report}
          network={props.network}
          onAsk={props.onAsk}
        />
      )}
    </FormSection>
  );
}

/** The caption that ends the screen, saying the options are the source app's: a section of nothing but its footer. */
export function CaptionView(props: r<{ network: SourceNetwork }>) {
  return (
    <FormSection footer={sourceCaption(props.network)}>{null}</FormSection>
  );
}
