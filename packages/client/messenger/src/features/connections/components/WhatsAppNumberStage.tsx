import { IconTile } from "../../../ui/components/IconTile";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { FormTextField } from "../../groups/components/form/FormTextField";
import type { StageAction, StageState } from "../whatsapp-stages";
import { CountryPicker } from "./CountryPicker";

/** The three stages of linking, as the overview lists them. */
const OVERVIEW = [
  ["Your number", "Tell us which WhatsApp number to link."],
  ["Open WhatsApp", "We show you exactly where to tap."],
  ["Enter the code", "Type the 8-character code we give you."],
] as const;

/** FTUE05, "Link WhatsApp": the three stages, and the number to link, in a native form. The system's back leaves the link. */
export function WhatsAppNumberStage(
  props: r<{
    state: StageState;
    dispatch: (action: r<StageAction>) => void;
    valid: boolean;
  }>,
) {
  const next = () => props.dispatch({ type: "continue" });
  return (
    <FirstRunPage
      title="Link WhatsApp"
      subtitle="It takes about a minute. You will switch to WhatsApp for one step, then come right back."
      actions={{
        primary: { label: "Continue", disabled: !props.valid, onPress: next },
      }}
      form={
        <>
          <FormSection>
            {OVERVIEW.map(([title, detail], index: number) => (
              <FormRow
                key={title}
                leading={<IconTile round label={String(index + 1)} />}
                title={title}
                subtitle={detail}
                accessibilityLabel={`Step ${String(index + 1)}, ${title}. ${detail}`}
              />
            ))}
          </FormSection>
          <FormSection
            fields
            title="Your WhatsApp number"
            footer="We only use your number to get your link code from WhatsApp. We never message your contacts."
          >
            <CountryPicker
              selected={props.state.country}
              onSelect={(country) =>
                props.dispatch({ type: "country", country })
              }
            />
            <FormTextField
              label="Phone number"
              kind="phone"
              placeholder="12-345 6789"
              maxLength={20}
              value={props.state.national}
              onChange={(text: string) =>
                props.dispatch({ type: "typed", text })
              }
              {...(props.valid ? { onSubmit: next } : {})}
            />
          </FormSection>
        </>
      }
    />
  );
}
