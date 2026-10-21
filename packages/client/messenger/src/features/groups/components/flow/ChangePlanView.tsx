import type { StorePlanId } from "@common/contracts/plans";
import { FormRow, FormScreen, FormSection } from "../../../../ui";
import {
  changePlanNote,
  fixedPlanNote,
  manageLabel,
  type PlanOffer,
} from "../../plans";
import type { FixedReason } from "../../../billing/change-state";
import { PlanGroups, type PlanChanges } from "./PlanSections";

/** What the Space's plan can do from here: nothing yet, nothing at all (and why), or change inside the store. */
export type ChangePlanMode =
  | { kind: "loading" }
  | { kind: "fixed"; reason: FixedReason }
  | { kind: "store"; changes: r<PlanChanges> };

export type ChangePlanViewProps = {
  /** The catalogue's plans with the store's prices. */
  plans: readonly r<PlanOffer>[];
  /** The plan the Space has now; null while it is not known. */
  current: StorePlanId | null;
  mode: r<ChangePlanMode>;
  /** What the last change is waiting on or came to, or "". */
  note: string;
  /** What went wrong with the last change, or "". */
  status: string;
  /** The phone's store, which the store's words name ("Manage in the App Store"). */
  platform: "ios" | "android";
  /** Opens the store's own page for the subscription, where it is cancelled or its payment is updated. */
  onManage: () => void;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

/** What the last change came to or is waiting on, and what went wrong with it, with their glyphs. */
function ChangeOutcome(props: r<{ note: string; status: string }>) {
  if (props.note === "" && props.status === "") return null;
  return (
    <FormSection>
      {props.note === "" ? null : (
        <FormRow leading={{ kind: "icon", icon: "info" }} title={props.note} />
      )}
      {props.status === "" ? null : (
        <FormRow
          leading={{ kind: "icon", icon: "warning" }}
          tone="destructive"
          title={props.status}
        />
      )}
    </FormSection>
  );
}

/**
 * The plans of an existing Space, opened by Upgrade (C134), as a settings page of native groups: the same plans
 * with their icons and the store's prices, the one the Space has now named so. Every other plan has a row to
 * upgrade or downgrade to it, bought in the store's own sheet (BP-07); a downgrade shows until the renewal. Then
 * Enterprise, and the store's own page for the subscription. A Space with no store subscription of this phone's
 * store says why its plan cannot be changed here, in one line.
 */
export function ChangePlanView(props: r<ChangePlanViewProps>) {
  const { mode, platform } = props;
  return (
    <FormScreen header={{ title: "Plans" }}>
      <PlanGroups
        plans={props.plans}
        current={props.current}
        changes={mode.kind === "store" ? mode.changes : null}
      />
      <ChangeOutcome note={props.note} status={props.status} />
      {mode.kind === "fixed" ? (
        <FormSection>
          <FormRow
            leading={{ kind: "icon", icon: "info" }}
            title={fixedPlanNote(mode.reason, platform)}
          />
        </FormSection>
      ) : null}
      {mode.kind === "store" ? (
        <FormSection footer={changePlanNote(platform)}>
          <FormRow
            leading={{ kind: "tile", icon: "openInApp", tone: "accent" }}
            title={manageLabel(platform)}
            onPress={props.onManage}
          />
        </FormSection>
      ) : null}
      <FormSection title="Enterprise">
        <FormRow
          leading={{ kind: "tile", icon: "mail" }}
          title="Contact us"
          subtitle="More seats, custom limits and an invoice, set up for you."
          accessibilityLabel="Contact us about Enterprise"
          onPress={props.onContact}
        />
      </FormSection>
    </FormScreen>
  );
}
