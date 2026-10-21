import type { StorePlanId } from "@common/contracts/plans";
import {
  ChoiceCard,
  FormBlock,
  Stack,
  Text,
  type ChoiceCardProps,
} from "../../../../ui";
import { changeDirection } from "../../../billing/direction";
import {
  changeActionDetail,
  changeActionLabel,
  pendingNote,
  pendingTitle,
  priceLine,
  type PlanOffer,
} from "../../plans";
import { PLAN_ICONS } from "../../space-plan";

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

/**
 * One plan as a card (R3-55, R3-56): its icon at the row size (R3-49), its name over the store's price, and what
 * it includes as a checked list, on a raised card on both platforms (R3-50). With `onPress` it is a choice with
 * its radio (§0 R-5, R3-54), ringed when chosen; without, it sums up the one plan a page is about.
 */
export function PlanCard(
  props: r<{ offer: r<PlanOffer>; selected?: boolean; onPress?: () => void }>,
) {
  const { offer } = props;
  return (
    <ChoiceCard
      icon={PLAN_ICONS[offer.id]}
      title={offer.name}
      price={priceLine(offer)}
      bullets={offer.features}
      {...(props.onPress === undefined
        ? {}
        : { selected: props.selected === true, onPress: props.onPress })}
    />
  );
}

/** All Plans' one choice: every plan a card with its radio, the chosen one ringed (C134, C137). */
export function PlanChoices(
  props: r<{
    plans: readonly r<PlanOffer>[];
    chosen: StorePlanId;
    onChoose: (plan: StorePlanId) => void;
  }>,
) {
  return (
    <Stack gap="item">
      {props.plans.map((offer: r<PlanOffer>) => (
        <PlanCard
          key={offer.id}
          offer={offer}
          selected={props.chosen === offer.id}
          onPress={() => props.onChoose(offer.id)}
        />
      ))}
    </Stack>
  );
}

type PlanGroupsProps = {
  plans: readonly r<PlanOffer>[];
  /** The plan the Space has now; null while it is not known. */
  current: StorePlanId | null;
  /** Upgrade and Downgrade on the plans other than the current one; null where the plan cannot be changed here. */
  changes: r<PlanChanges> | null;
};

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

/** A change to this plan: the card's action and when it takes effect. */
type Change = { action: NonNullable<ChoiceCardProps["action"]>; when: string };

/** The change to this plan, or none: the plan the Space has, or the one waiting for the renewal. */
function changeOf(
  offer: r<PlanOffer>,
  current: StorePlanId | null,
  changes: r<PlanChanges> | null,
): Change | null {
  if (changes === null || current === null || changes.pending === offer.id)
    return null;
  const direction = changeDirection(current, offer.id);
  if (direction === null) return null;
  return {
    action: {
      label: changeActionLabel(direction, offer.id),
      icon: direction === "upgrade" ? "up" : "down",
      busy: changes.busy,
      disabled: changes.busy,
      onPress: () => changes.onChange(offer.id),
    },
    when: changeActionDetail(direction, changes.renews),
  };
}

/** What waits for the renewal, said under the plan the Space has now; null when nothing waits. */
function pendingOf(
  isCurrent: boolean,
  changes: r<PlanChanges> | null,
): string | null {
  if (!isCurrent || changes === null || changes.pending === null) return null;
  return pendingNote(changes.pending, changes.renews);
}

/**
 * One plan of a Space's own Plans screen (C134, BP-07) as a card, as All Plans draws it (R3-55, R3-56): its icon,
 * its name (the plan the Space has now named so) over the store's price and what it includes, and, on every other
 * plan, its Upgrade or Downgrade with when it takes effect under it. While a downgrade waits for the renewal, the
 * plan it goes to is titled with the day, and the plan the Space has says what it changes to.
 */
function PlanGroup(
  props: r<{
    offer: r<PlanOffer>;
    current: StorePlanId | null;
    changes: r<PlanChanges> | null;
  }>,
) {
  const { offer, changes } = props;
  const isCurrent = props.current === offer.id;
  const change = changeOf(offer, props.current, changes);
  const note = change?.when ?? pendingOf(isCurrent, changes);
  return (
    <Stack gap="item">
      <ChoiceCard
        icon={PLAN_ICONS[offer.id]}
        title={titleOf(offer, isCurrent, changes)}
        price={priceLine(offer)}
        bullets={offer.features}
        {...(change === null ? {} : { action: change.action })}
      />
      {note === null ? null : (
        <Text textStyle="caption" tone="secondary">
          {note}
        </Text>
      )}
    </Stack>
  );
}

/**
 * The plans of a Space's own Plans screen (C134): Personal, Team and Company with the store's prices, seats,
 * monthly messages, the import gift and support, each a card, in one plain block of the page's form. Enterprise,
 * which has no store product, is a row under them.
 */
export function PlanGroups(props: r<PlanGroupsProps>) {
  return (
    <FormBlock>
      <Stack gap="section">
        {props.plans.map((offer: r<PlanOffer>) => (
          <PlanGroup
            key={offer.id}
            offer={offer}
            current={props.current}
            changes={props.changes}
          />
        ))}
      </Stack>
    </FormBlock>
  );
}
