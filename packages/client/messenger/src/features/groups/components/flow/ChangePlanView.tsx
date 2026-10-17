import type { StorePlanId } from "@common/contracts/plans";
import { IconTile } from "../../../../ui/components/IconTile";
import { useTheme } from "../../../../ui/theme/useTheme";
import { changePlanLabel, changePlanNote, type PlanOffer } from "../../plans";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { PlanSections } from "./PlanSections";

export type ChangePlanViewProps = {
  /** The catalogue's plans with the store's prices. */
  plans: readonly r<PlanOffer>[];
  /** The plan the Space has now; null while it is not known. */
  current: StorePlanId | null;
  /** Opens the store's list of subscriptions, where the plan is changed. */
  onManage: () => void;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

/**
 * The plans of an existing Space, opened by Upgrade (C134): the same plans with the store's prices and the
 * one the Space has now marked, and the way to change it, which is the store's own subscription page (the plan
 * is bought there, and the server follows the store's notice).
 */
export function ChangePlanView(props: r<ChangePlanViewProps>) {
  const { platform } = useTheme();
  return (
    <FormScreen>
      <PlanSections
        plans={props.plans}
        chosen={null}
        current={props.current}
        onChoose={null}
        onContact={props.onContact}
      />
      <FormSection footer={changePlanNote(platform)}>
        <FormRow
          tone="tint"
          title={changePlanLabel(platform)}
          leading={<IconTile icon="openInApp" tone="tint" />}
          onPress={props.onManage}
        />
      </FormSection>
    </FormScreen>
  );
}
