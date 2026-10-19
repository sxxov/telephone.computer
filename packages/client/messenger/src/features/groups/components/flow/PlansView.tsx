import type { StorePlanId } from "@common/contracts/plans";
import type { ReactElement } from "react";
import { View } from "react-native";
import { FormPlain } from "../../../../ui/form/FormPlain";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { useTheme } from "../../../../ui/theme/useTheme";
import { type PlanOffer, offerFor } from "../../plans";
import { EnterpriseLink, LegalLinks, type LegalPage } from "./LegalLinks";
import { PlanSections } from "./PlanSections";
import { PurchaseStatusSection } from "./PurchaseStatusSection";
import { StepFrame, useFrameBottom } from "./StepFrame";

export type PlansViewProps = {
  /** The catalogue's plans with the store's prices. */
  plans: readonly r<PlanOffer>[];
  plan: StorePlanId;
  onPlan: (plan: StorePlanId) => void;
  /** Goes back to the plan page with the chosen plan, where Subscribe buys it. */
  onChoose: () => void;
  /** Restore purchase, in the bar's overflow menu (C137). */
  onRestore: () => void;
  /** What a restore found, or "". */
  note: string;
  /** What went wrong, or "". */
  status: string;
  legal: LegalPage | null;
  onLegal: (page: LegalPage) => void;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

/**
 * Android: room above a block of links under the plans, which the list does
 * not leave above plain content (24 dp, a group's gap, ui.md 1.10). iOS's form
 * spaces its sections itself.
 */
export function LinksGap(props: r<{ gap: number; children: ReactElement }>) {
  if (useTheme().platform !== "android") return <>{props.children}</>;
  return <View style={{ paddingTop: props.gap }}>{props.children}</View>;
}

/**
 * All Plans as a native form under the large title (C134, C137): Personal, Team and Company with the store's
 * prices and what each includes as bullets, one chosen as a radio; Enterprise and the legal pages as links. "Choose"
 * takes the plan back to the plan page, the one place that buys, with the price on its button and the renewal
 * terms under it. Restore purchase is in the bar's overflow menu.
 */
export function PlansView(props: r<PlansViewProps>) {
  const theme = useTheme();
  const bottom = useFrameBottom();
  const chosen = offerFor(props.plans, props.plan);
  return (
    <StepFrame
      grouped
      menu={[{ label: "Restore purchase", onPress: props.onRestore }]}
      primary={{ label: `Choose ${chosen.name}`, onPress: props.onChoose }}
    >
      <FormScreen grouped bottomInset={bottom}>
        <PlanSections
          plans={props.plans}
          chosen={props.plan}
          current={null}
          onChoose={props.onPlan}
        />
        <PurchaseStatusSection
          subscribing={false}
          stuck={null}
          note={props.note}
          status={props.status}
        />
        <FormPlain>
          <LinksGap gap={theme.space.xxl}>
            <EnterpriseLink onContact={props.onContact} />
          </LinksGap>
        </FormPlain>
        <FormPlain>
          <LinksGap gap={theme.space.sm}>
            <LegalLinks legal={props.legal} onLegal={props.onLegal} />
          </LinksGap>
        </FormPlain>
      </FormScreen>
    </StepFrame>
  );
}
