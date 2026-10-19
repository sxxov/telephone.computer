import { IconTile } from "../../../../ui/components/IconTile";
import { FormProgress } from "../../../../ui/form/FormProgress";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import type { MemoryProgress } from "../../../sync/memory-progress";
import type { SpacePlanRow } from "../../space-plan";
import { NavRow } from "../form/NavRow";
import { SectionGap } from "../form/SectionGap";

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
 * The top of a Space (C137): first, with no heading, its plan row with the whole plan and a chevron to manage it,
 * and the owner's Resubscribe on a paused Space; then how many of its messages have been read for memories (the
 * system progress view, waiting while nothing has been found yet) and the way to the memories its members share.
 * The Space's name and its back button are the native bar's.
 */
export function SpaceStatusView(props: r<SpaceStatusViewProps>) {
  const { progress, plan } = props;
  return (
    <>
      <FormSection>
        {props.onPlan === null ? (
          <FormRow
            title={plan.title}
            subtitle={plan.subtitle}
            leading={<IconTile icon={plan.icon} tone="tint" />}
          />
        ) : (
          <NavRow
            title={plan.title}
            subtitle={plan.subtitle}
            leading={<IconTile icon={plan.icon} tone="tint" />}
            onPress={props.onPlan}
            accessibilityLabel={`${plan.title}. ${plan.subtitle.replaceAll("\n", ". ")}. Manage plan`}
          />
        )}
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
      <SectionGap />
      <FormSection>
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
      </FormSection>
    </>
  );
}
