import { FormRow, FormSection, type FormRowProps } from "../../../../ui";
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
 * How far reading the messages for memories has come, as a row: the words,
 * what could not be read under them, and the share read at its end; it waits
 * while the first messages are still being found.
 */
function progressRow(progress: r<MemoryProgress>): FormRowProps {
  return {
    title: progress.text,
    leading: { kind: "tile", icon: "memory", tone: "accent" },
    ...(progress.note === null ? {} : { subtitle: progress.note }),
    ...(progress.state === "waiting"
      ? { busy: true }
      : {
          trailing: {
            kind: "value",
            value: `${Math.round(progress.fraction * 100)}%`,
          },
        }),
  };
}

/** The plan row: the whole plan, and for the owner a chevron to manage it. */
function planRow(props: r<SpaceStatusViewProps>): FormRowProps {
  const { plan, onPlan } = props;
  const row: FormRowProps = {
    title: plan.title,
    subtitle: plan.subtitle,
    leading: { kind: "tile", icon: plan.icon, tone: "accent" },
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
          leading={{ kind: "tile", icon: "memory", tone: "accent" }}
          trailing={{ kind: "chevron" }}
          onPress={props.onMemories}
        />
      </FormSection>
    </>
  );
}
