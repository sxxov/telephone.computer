import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { ConfirmDialog } from "../../../ui/components/ConfirmDialog";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { networkLabel } from "../../chats/format";
import {
  hasLeaveOptions,
  hasSettings,
  type LeaveAction,
  type LeaveState,
  type SourceFeatures,
} from "../source-features";
import { Block } from "./Block";

export type SourceGroupsProps = {
  features: SourceFeatures;
  /** The groups that are not the source's, which sit between its description and its settings. */
  children?: ReactNode;
  network: SourceNetwork;
  /** The chat's name, which the Exit question names. */
  title: string;
  exit: LeaveState;
  report: LeaveState;
  /** The confirmation that is open, if any. */
  asking: LeaveAction | null;
  onAsk: (action: LeaveAction) => void;
  onConfirm: (action: LeaveAction) => void;
  onCancel: () => void;
};

/** The group's description, as plain information. */
function InfoGroup(props: r<{ description: string }>) {
  return (
    <Block>
      <ListGroup inset="icon">
        <ListRow
          title="Group description"
          subtitle={props.description}
          leading={<IconTile icon="description" tone={{ kind: 5 }} />}
        />
      </ListGroup>
    </Block>
  );
}

/** The group's settings the source reports; each row is there only because the source gave it. */
function SettingsGroup(props: r<{ features: SourceFeatures }>) {
  const { features } = props;
  return (
    <Block>
      <ListGroup inset="icon">
        {features.disappearing !== undefined && (
          <ListRow
            title="Disappearing messages"
            value={features.disappearing}
            leading={<IconTile icon="timer" tone={{ kind: 5 }} />}
          />
        )}
        {features.encryption !== undefined && (
          <ListRow
            title="Encryption"
            subtitle={features.encryption}
            leading={<IconTile icon="lock" tone={{ kind: 5 }} />}
          />
        )}
        {features.permissions !== undefined && (
          <ListRow
            title="Group permissions"
            subtitle={features.permissions}
            leading={<IconTile icon="settings" tone={{ kind: 5 }} />}
          />
        )}
        {features.invite !== undefined && (
          <ListRow
            title="Invite via link"
            chevron
            leading={<IconTile icon="link" tone="tint" />}
            onPress={features.invite}
          />
        )}
      </ListGroup>
    </Block>
  );
}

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
      <ListRow
        title={
          exit
            ? "You left this group"
            : `Report sent to ${networkLabel(props.network)}`
        }
        leading={<IconTile icon="check" tone="muted" />}
      />
    );
  return (
    <ListRow
      title={exit ? "Exit group" : "Report group"}
      destructive
      disabled={props.state === "pending"}
      leading={<IconTile icon={exit ? "exit" : "report"} tone="destructive" />}
      onPress={() => props.onAsk(props.action)}
    />
  );
}

function failure(props: r<SourceGroupsProps>): string | undefined {
  if (props.exit === "failed") return "Couldn't leave the group. Try again.";
  if (props.report === "failed") return "Couldn't send the report. Try again.";
  return undefined;
}

/** The confirmation of Exit group or Report group, in the source app's name. */
function leaveDialog(action: LeaveAction, props: r<SourceGroupsProps>) {
  const app = networkLabel(props.network);
  const exit = action === "exit";
  return {
    visible: props.asking === action,
    title: exit ? `Exit ${props.title}?` : "Report this group?",
    message: exit
      ? `You will leave this group on ${app} and stop receiving its messages.`
      : `The report goes to ${app}. Nobody in the group is told.`,
    actions: [
      {
        label: exit ? "Exit" : "Report",
        tone: "destructive" as const,
        onPress: () => props.onConfirm(action),
      },
    ],
    onCancel: props.onCancel,
  };
}

/** Exit group and Report group, each behind its confirmation. */
function LeaveGroup(props: r<SourceGroupsProps>) {
  const { features } = props;
  const caption = failure(props);
  return (
    <Block>
      <ListGroup
        inset="icon"
        {...(caption === undefined ? {} : { footer: caption })}
      >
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
      </ListGroup>
      {features.exit !== undefined && (
        <ConfirmDialog {...leaveDialog("exit", props)} />
      )}
      {features.report !== undefined && (
        <ConfirmDialog {...leaveDialog("report", props)} />
      )}
    </Block>
  );
}

/**
 * The options only the source app has: the group's description, then the
 * `children` (the person's own memories and Space), then the group's settings
 * and Exit and Report. A group shows exactly what its source reports, so a
 * source that reports nothing adds nothing to the screen.
 */
export function SourceGroups(props: r<SourceGroupsProps>) {
  const { features } = props;
  return (
    <>
      {features.description !== undefined && (
        <InfoGroup description={features.description} />
      )}
      {props.children}
      {hasSettings(features) && <SettingsGroup features={features} />}
      {hasLeaveOptions(features) && <LeaveGroup {...props} />}
    </>
  );
}
