import { FlowPage, FormSection, PhoneNumberField } from "../../../ui";
import { dialText, flagOf, searchCountries, type Country } from "../countries";
import type { StageAction, StageState } from "../whatsapp-stages";

/** Every country the number can be in, as the kit's country picker lists them: the flag beside the name (C137). */
const COUNTRIES = searchCountries("");
const CHOICES = COUNTRIES.map((country: r<Country>) => ({
  code: country.region,
  name: `${flagOf(country)} ${country.name}`,
  dial: dialText(country),
}));

/**
 * FTUE05, "Link WhatsApp" (C137): only the number to link, as the kit's
 * phone number field (its country, Malaysia +60 by default, from the
 * searchable country picker, and the number after its calling code) in a
 * native form. Continue asks WhatsApp for a code, and the pairing page shows
 * what to do in WhatsApp. The system's back leaves the link.
 */
export function WhatsAppNumberStage(
  props: r<{
    state: StageState;
    dispatch: (action: r<StageAction>) => void;
    valid: boolean;
    /** Asks WhatsApp for a code for the number. */
    onContinue: () => void;
  }>,
) {
  const { state, dispatch } = props;
  return (
    <FlowPage
      title="Link WhatsApp"
      subtitle="Enter the number you use on WhatsApp. We show you what to do next."
      form
      action={{
        primary: {
          label: "Continue",
          disabled: !props.valid,
          onPress: props.onContinue,
        },
      }}
    >
      <FormSection fields>
        <PhoneNumberField
          label="Phone number"
          // The note is about the number, so it is the field's own supporting line, at the field's inset as About You's
          // is (AD0-76, AD0-109); the last two words are tied so one never stands alone.
          supporting="We only use your number to get your link code from WhatsApp. We never message your contacts."
          countries={CHOICES}
          value={{ country: state.country.region, number: state.national }}
          onChange={(value: r<{ country: string; number: string }>) => {
            const country = COUNTRIES.find(
              (each: r<Country>) => each.region === value.country,
            );
            if (
              country !== undefined &&
              country.region !== state.country.region
            )
              dispatch({ type: "country", country });
            if (value.number !== state.national)
              dispatch({ type: "typed", text: value.number });
          }}
          {...(props.valid ? { onSubmit: props.onContinue } : {})}
        />
      </FormSection>
    </FlowPage>
  );
}
