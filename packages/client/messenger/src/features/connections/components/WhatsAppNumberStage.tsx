import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormSection } from "../../../ui/form/FormSection";
import { FirstRunFormIntro } from "../../auth/components/FirstRunIntro";
import type { Country } from "../countries";
import type { StageAction, StageState } from "../whatsapp-stages";
import { PhoneNumberField } from "./PhoneNumberField";

/**
 * FTUE05, "Link WhatsApp" (C137): only the number to link, in one joined
 * field of the calling code and the number, in a native form. Continue asks
 * WhatsApp for a code, and the pairing page shows what to do in WhatsApp. The
 * system's back leaves the link.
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
  return (
    <FirstRunPage
      title="Link WhatsApp"
      actions={{
        primary: {
          label: "Continue",
          disabled: !props.valid,
          onPress: props.onContinue,
        },
      }}
      form={
        <>
          <FirstRunFormIntro subtitle="Enter the number you use on WhatsApp. We show you what to do next." />
          <FormSection
            fields
            footer="We only use your number to get your link code from WhatsApp. We never message your contacts."
          >
            <PhoneNumberField
              country={props.state.country}
              national={props.state.national}
              onCountry={(country: r<Country>) =>
                props.dispatch({ type: "country", country })
              }
              onTyped={(text: string) =>
                props.dispatch({ type: "typed", text })
              }
              {...(props.valid ? { onSubmit: props.onContinue } : {})}
            />
          </FormSection>
        </>
      }
    />
  );
}
