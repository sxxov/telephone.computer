import type { StorePlanId } from "@common/contracts/plans";
import {
  changeDirection,
  type PlanChangeDirection,
} from "../../../billing/direction";
import { IconTile } from "../../../../ui/components/IconTile";
import {
  changeActionDetail,
  changeActionLabel,
  pendingNote,
  pendingTitle,
  planBullets,
  planDetails,
  priceLine,
  type PlanOffer,
} from "../../plans";
import { FormChoiceRow } from "../../../../ui/form/FormChoiceRow";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import { useTheme } from "../../../../ui/theme/useTheme";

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
 * One plan (C134): its name as the section's title, then one row with the store's price over what it includes,
 * a bullet a line (C137). In the flow the row is a single choice (`ChoiceRow`: a radio on Android, a check on iOS);
 * on a Space's own screen the plan it has now carries the check and is named in the title, and every other plan
 * has a row to upgrade or downgrade to it (BP-07). While a downgrade waits for the renewal, the plan it goes to is
 * titled with the day, and the plan the Space has says what it changes to.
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
      {onChoose === null ? (
        <FormRow
          title={priceLine(offer)}
          subtitle={planBullets(offer)}
          {...(isCurrent ? { selected: true } : {})}
          accessibilityLabel={planLabel(offer, isCurrent)}
        />
      ) : (
        <FormChoiceRow
          title={priceLine(offer)}
          subtitle={planBullets(offer)}
          selected={props.chosen === offer.id}
          accessibilityLabel={planLabel(offer, props.chosen === offer.id)}
          onPress={() => onChoose(offer.id)}
        />
      )}
      {changes != null && direction !== null && !waiting && (
        <ChangeRow offer={offer} direction={direction} changes={changes} />
      )}
    </FormSection>
  );
}

/**
 * Android, choosing in the flow: the plans as one M3 Expressive list group of
 * radio items (one choice, C137), each with its name, the store's price at its
 * end and what it includes as bullets under them; the chosen one also takes
 * the container colour. While the store has not given a price, the bullets
 * start by saying so.
 */
function AndroidChoices(
  props: r<{
    plans: readonly r<PlanOffer>[];
    chosen: StorePlanId | null;
    onChoose: (plan: StorePlanId) => void;
  }>,
) {
  return (
    <FormSection>
      {props.plans.map((offer: r<PlanOffer>) => {
        const chosen = props.chosen === offer.id;
        return (
          <FormChoiceRow
            key={offer.id}
            title={offer.name}
            {...(offer.price === null ? {} : { value: priceLine(offer) })}
            subtitle={
              offer.price === null
                ? `${priceLine(offer)}\n${planBullets(offer)}`
                : planBullets(offer)
            }
            selected={chosen}
            accessibilityLabel={planLabel(offer, chosen)}
            onPress={() => props.onChoose(offer.id)}
          />
        );
      })}
    </FormSection>
  );
}

/**
 * The plans as native form sections (C134): Personal, Team and Company with the store's prices, seats, monthly
 * messages, the import gift and support. Enterprise, which has no store product, is a link under them
 * (`EnterpriseLink`).
 */
export function PlanSections(props: r<PlanSectionsProps>) {
  const android = useTheme().platform === "android";
  if (android && props.onChoose !== null)
    return (
      <AndroidChoices
        plans={props.plans}
        chosen={props.chosen}
        onChoose={props.onChoose}
      />
    );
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
    </>
  );
}
