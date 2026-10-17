import type { StorePlanId } from "@common/contracts/plans";
import { IconTile } from "../../../../ui/components/IconTile";
import {
  ENTERPRISE_OFFER,
  planDetails,
  priceLine,
  type PlanOffer,
} from "../../plans";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

export type PlanSectionsProps = {
  plans: readonly r<PlanOffer>[];
  /** The plan chosen, in the new Space flow; null where the plans are only shown. */
  chosen: StorePlanId | null;
  /** The plan the Space has now, on a Space's own Plans screen; null in the flow. */
  current: StorePlanId | null;
  /** Chooses a plan; null where the plans are only shown. */
  onChoose: ((plan: StorePlanId) => void) | null;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

/** What a screen reader says of a plan: its name, its price and what it includes, and whether it is the choice. */
function planLabel(offer: r<PlanOffer>, chosen: boolean): string {
  return `${offer.name}${chosen ? ", chosen" : ""}: ${priceLine(offer)}. ${planDetails(offer)}`;
}

/**
 * One plan (C134): its name as the section's title, then one row with the
 * store's price over what it includes. In the flow the row is the choice, a
 * check on iOS and a checkbox on Android; on a Space's own screen the plan it
 * has now carries the check and is named in the title.
 */
function PlanSection(
  props: r<
    Pick<PlanSectionsProps, "chosen" | "current" | "onChoose"> & {
      offer: r<PlanOffer>;
    }
  >,
) {
  const { offer, onChoose } = props;
  const isCurrent = props.current === offer.id;
  const marked = props.chosen === null ? isCurrent : props.chosen === offer.id;
  // A plan that can only be looked at has no mark but the one its Space has now.
  const marks = onChoose !== null || isCurrent;
  return (
    <FormSection
      title={isCurrent ? `${offer.name} · Current plan` : offer.name}
    >
      <FormRow
        title={priceLine(offer)}
        subtitle={planDetails(offer)}
        {...(marks ? { selected: marked } : {})}
        accessibilityLabel={planLabel(offer, marked)}
        {...(onChoose === null ? {} : { onPress: () => onChoose(offer.id) })}
      />
    </FormSection>
  );
}

/**
 * The plans as native form sections (C134): Personal, Team and Company with
 * the store's prices, seats, monthly messages and support, then Enterprise,
 * which has no store product and so is a way to ask (a mail link).
 */
export function PlanSections(props: r<PlanSectionsProps>) {
  return (
    <>
      {props.plans.map((offer: r<PlanOffer>) => (
        <PlanSection
          key={offer.id}
          offer={offer}
          chosen={props.chosen}
          current={props.current}
          onChoose={props.onChoose}
        />
      ))}
      <FormSection title={ENTERPRISE_OFFER.name}>
        <FormRow
          tone="tint"
          title={ENTERPRISE_OFFER.title}
          subtitle={ENTERPRISE_OFFER.details}
          leading={<IconTile icon="mail" tone="tint" />}
          onPress={props.onContact}
        />
      </FormSection>
    </>
  );
}
