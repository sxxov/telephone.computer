import type { StorePlanId } from "@common/contracts/plans";
import { IconTile } from "../../../../ui/components/IconTile";
import { useTheme } from "../../../../ui/theme/useTheme";
import {
  changePlanNote,
  fixedPlanNote,
  manageLabel,
  type PlanOffer,
} from "../../plans";
import type { FixedReason } from "../../../billing/change-state";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { FormPlain } from "../../../../ui/form/FormPlain";
import { EnterpriseLink } from "./LegalLinks";
import { PlanSections, type PlanChanges } from "./PlanSections";
import { LinksGap } from "./PlansView";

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
  /** Opens the store's own page for the subscription, where it is cancelled or its payment is updated. */
  onManage: () => void;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

/**
 * The plans of an existing Space, opened by Upgrade (C134): the same plans with the store's prices and the one
 * the Space has now marked. Every other plan has a row to upgrade or downgrade to it, bought in the store's own
 * sheet (BP-07); a downgrade shows until the renewal. A Space with no store subscription of this phone's store
 * says why its plan cannot be changed here, in one line.
 */
export function ChangePlanView(props: r<ChangePlanViewProps>) {
  const { platform, space } = useTheme();
  const { mode } = props;
  return (
    <FormScreen grouped>
      <PlanSections
        plans={props.plans}
        chosen={null}
        current={props.current}
        onChoose={null}
        changes={mode.kind === "store" ? mode.changes : null}
      />
      <FormPlain>
        <LinksGap gap={space.xxl}>
          <EnterpriseLink onContact={props.onContact} />
        </LinksGap>
      </FormPlain>
      {(props.note !== "" || props.status !== "") && (
        <FormSection>
          {props.note !== "" && <FormRow title={props.note} />}
          {props.status !== "" && (
            <FormRow title={props.status} tone="destructive" />
          )}
        </FormSection>
      )}
      {mode.kind === "fixed" && (
        <FormSection>
          <FormRow title={fixedPlanNote(mode.reason, platform)} />
        </FormSection>
      )}
      {mode.kind === "store" && (
        <FormSection footer={changePlanNote(platform)}>
          <FormRow
            tone="tint"
            title={manageLabel(platform)}
            leading={<IconTile icon="openInApp" tone="tint" />}
            onPress={props.onManage}
          />
        </FormSection>
      )}
    </FormScreen>
  );
}
