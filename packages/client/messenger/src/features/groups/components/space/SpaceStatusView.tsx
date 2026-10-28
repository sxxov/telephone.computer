import { FormRow, FormSection, type FormRowProps } from "../../../../ui";
import { grouped } from "../../../../lib/format";
import type { MemoryProgress } from "../../../sync/memory-progress";
import type { SpacePlanRow } from "../../space-plan";

export type SpaceStatusViewProps = {
  /** The plan row: the plan, its seats, messages and renewal (C137). */
  plan: r<SpacePlanRow>;
  /** Opens the Space's plans, for its owner; null for everyone else, whose row only shows the plan. */
  onPlan: (() => void) | null;
  /** How far reading the Space's messages for memories has come; null when nothing is read (C131). */
  progress: MemoryProgress | null;
  onMemories: () => void;
  /** Resubscribe, for the owner of a paused Space only; null for everyone else. */
  resubscribe: { busy: boolean; onPress: () => void } | null;
};

/**
 * How far reading the messages for memories has come, as a row: the words
 * "Messages read" over the count and what could not be read, and a bar at
 * its end for the share read, so the title is short and never wraps beside
 * the bar at the largest text (AD0-108); the bar waits, and the value line is
 * held, while the first messages are still being found.
 */
function progressRow(progress: r<MemoryProgress>): FormRowProps {
  const waiting = progress.state === "waiting";
  const count = `${grouped(progress.read)} of ${grouped(progress.found)}`;
  // The title is final from the first frame; while nothing has been found the value line is the kit's pending subtitle
  // (a line of ink), so the row keeps its height and the figures take their line in place.
  const subtitle =
    progress.note === null ? count : `${count} · ${progress.note}`;
  return {
    title: "Messages read",
    leading: { kind: "tile", icon: "chats" },
    ...(waiting ? { subtitlePending: true } : { subtitle }),
    trailing: { kind: "progress", value: waiting ? null : progress.fraction },
  };
}

/** The plan row: the whole plan, and for the owner a chevron to manage it. */
function planRow(props: r<SpaceStatusViewProps>): FormRowProps {
  const { plan, onPlan } = props;
  const row: FormRowProps = {
    title: plan.title,
    subtitle: plan.subtitle,
    leading: { kind: "tile", icon: plan.icon },
  };
  if (onPlan === null) return row;
  return {
    ...row,
    trailing: { kind: "chevron" },
    onPress: onPlan,
    accessibilityLabel: `${plan.title}. ${plan.subtitle.replaceAll("\n", ". ")}. Manage plan`,
  };
}

/**
 * The top of a Space (C137): first, with no heading, its plan row with the whole plan and a chevron to manage it,
 * and the owner's Resubscribe on a paused Space; then how many of its messages have been read for memories
 * (waiting while nothing has been found yet) and the way to the memories its members share. The bar has the
 * page's title and its back button.
 */
export function SpaceStatusView(props: r<SpaceStatusViewProps>) {
  const { progress } = props;
  return (
    <>
      <FormSection>
        <FormRow {...planRow(props)} />
        {props.resubscribe !== null && (
          <FormRow
            title="Resubscribe"
            subtitle="Pay for this Space again to turn AI and sharing back on."
            busy={props.resubscribe.busy}
            disabled={props.resubscribe.busy}
            onPress={props.resubscribe.onPress}
          />
        )}
      </FormSection>
      <FormSection>
        {progress !== null && <FormRow {...progressRow(progress)} />}
        <FormRow
          title="Shared memories"
          leading={{ kind: "tile", icon: "memory" }}
          trailing={{ kind: "chevron" }}
          onPress={props.onMemories}
        />
      </FormSection>
    </>
  );
}
