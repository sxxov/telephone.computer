import {
  ChoiceCard,
  FormBlock,
  FormRow,
  FormScreen,
  FormSection,
  Stack,
  type FormBlockProps,
} from "../../index";
import { NOTHING } from "../Demo";

/**
 * The plans of a Space's own Plans page, as cards: one block of the form. The plan the Space is on is marked by the
 * card's own "Current plan" status (under the price at large text), never inside its title, and prices are in the
 * catalogue's one sample currency, ringgit, as the Choice card page has them (AD2-19).
 */
function PlanCards(): FormBlockProps["children"] {
  return (
    <Stack gap="item">
      <ChoiceCard
        icon="person"
        title="Personal"
        price="RM 9.90 a month"
        bullets={["1 member", "10,000 messages a month"]}
        current
      />
      <ChoiceCard
        icon="people"
        title="Team"
        price="RM 99.90 a month"
        bullets={["Up to 10 members", "100,000 messages a month"]}
        action={{ label: "Upgrade to Team", onPress: NOTHING }}
      />
    </Stack>
  );
}

/** A native form with plain blocks among its groups: plan cards, then a group of rows. */
export function FormBlockPage() {
  return (
    <FormScreen>
      <FormBlock>
        <PlanCards />
      </FormBlock>
      <FormSection title="Enterprise">
        <FormRow title="Contact us" onPress={NOTHING} />
      </FormSection>
    </FormScreen>
  );
}
