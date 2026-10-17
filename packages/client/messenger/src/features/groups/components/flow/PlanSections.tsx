import type { StorePlanId } from "@common/contracts/plans";
import {
  changeDirection,
  type PlanChangeDirection,
} from "../../../billing/direction";
import { IconTile } from "../../../../ui/components/IconTile";
import {
  changeActionDetail,
  changeActionLabel,
  ENTERPRISE_OFFER,
  pendingNote,
  pendingTitle,
  planDetails,
  priceLine,
  type PlanOffer,
} from "../../plans";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

/** Changing a Space's plan from its own Plans screen (BP-07): what each other plan offers, and a downgrade that waits. */
export type PlanChanges = {
  /** The day the plan renews, which a downgrade waits for ("Nov 3"). */
  renews: string;
  /** The plan that takes over at the renewal, when a downgrade is scheduled. */
  pending: StorePlanId | null;
  /** A change is running: its rows show a spinner and do not press. */
  busy: boolean;
  onChange: (plan: StorePlanId) => void;
};

export type PlanSectionsProps = {
  plans: readonly r<PlanOffer>[];
  /** The plan chosen, in the new Space flow; null where the plans are only shown. */
  chosen: StorePlanId | null;
  /** The plan the Space has now, on a Space's own Plans screen; null in the flow. */
  current: StorePlanId | null;
  /** Chooses a plan; null where the plans are only shown. */
  onChoose: ((plan: StorePlanId) => void) | null;
  /** Upgrade and Downgrade on the plans other than the current one; null where the plan cannot be changed here. */
  changes?: r<PlanChanges> | null;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

/** What a screen reader says of a plan: its name, its price and what it includes, and whether it is the choice. */
function planLabel(offer: r<PlanOffer>, chosen: boolean): string {
  return `${offer.name}${chosen ? ", chosen" : ""}: ${priceLine(offer)}. ${planDetails(offer)}`;
}

/** The section's title: the plan the Space has, or the one that takes over at the renewal, marked as such. */
function titleOf(
  offer: r<PlanOffer>,
  isCurrent: boolean,
  changes: r<PlanChanges> | null,
): string {
  if (isCurrent) return `${offer.name} · Current plan`;
  return changes?.pending === offer.id
    ? pendingTitle(offer.id, changes.renews)
    : offer.name;
}

/** The row that changes the Space to this plan, or none when the plan is the one waiting for the renewal. */
function ChangeRow(
  props: r<{
    offer: r<PlanOffer>;
    direction: PlanChangeDirection;
    changes: r<PlanChanges>;
  }>,
) {
  const { offer, direction, changes } = props;
  return (
    <FormRow
      tone="tint"
      title={changeActionLabel(direction, offer.id)}
      subtitle={changeActionDetail(direction, changes.renews)}
      leading={
        <IconTile icon={direction === "upgrade" ? "up" : "down"} tone="tint" />
      }
      busy={changes.busy}
      disabled={changes.busy}
      onPress={() => changes.onChange(offer.id)}
    />
  );
}

/**
 * One plan (C134): its name as the section's title, then one row with the
 * store's price over what it includes. In the flow the row is the choice, a
 * check on iOS and a checkbox on Android; on a Space's own screen the plan it
 * has now carries the check and is named in the title, and every other plan
 * has a row to upgrade or downgrade to it (BP-07). While a downgrade waits for
 * the renewal, the plan it goes to is titled with the day, and the plan the
 * Space has says what it changes to.
 */
function PlanSection(
  props: r<
    Pick<PlanSectionsProps, "chosen" | "current" | "onChoose"> & {
      offer: r<PlanOffer>;
      changes: r<PlanChanges> | null;
    }
  >,
) {
  const { offer, onChoose, changes } = props;
  const isCurrent = props.current === offer.id;
  const marked = props.chosen === null ? isCurrent : props.chosen === offer.id;
  // A plan that can only be looked at has no mark but the one its Space has now.
  const marks = onChoose !== null || isCurrent;
  const direction =
    props.current === null || isCurrent
      ? null
      : changeDirection(props.current, offer.id);
  const waiting = changes?.pending === offer.id;
  return (
    <FormSection
      title={titleOf(offer, isCurrent, changes)}
      {...(isCurrent && changes?.pending != null
        ? { footer: pendingNote(changes.pending, changes.renews) }
        : {})}
    >
      <FormRow
        title={priceLine(offer)}
        subtitle={planDetails(offer)}
        {...(marks ? { selected: marked } : {})}
        accessibilityLabel={planLabel(offer, marked)}
        {...(onChoose === null ? {} : { onPress: () => onChoose(offer.id) })}
      />
      {changes != null && direction !== null && !waiting && (
        <ChangeRow offer={offer} direction={direction} changes={changes} />
      )}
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
          changes={props.changes ?? null}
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
