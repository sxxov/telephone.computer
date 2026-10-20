import { FormRow } from "../lists/FormRow";
import { dialogs } from "../overlays/dialogs";
import { FIELD_WORDS } from "./copy";
import { TextField } from "./TextField";

/** A country, as the picker lists it: its region code ("MY"), name and dialling code ("+60"). */
type PhoneCountry = { code: string; name: string; dial: string };

/** A phone number: the country it is in and the number as typed. */
type PhoneNumber = { country: string; number: string };

export type PhoneNumberFieldProps = {
  label: string;
  value: PhoneNumber;
  onChange: (value: r<PhoneNumber>) => void;
  countries: readonly PhoneCountry[];
  supporting?: string;
  error?: string;
  onSubmit?: () => void;
};

const choiceOf = (country: r<PhoneCountry>) => ({
  key: country.code,
  label: `${country.name} ${country.dial}`,
});

/**
 * A phone number with its country, as rows of one native form group: the
 * country (its name and dialling code; a press opens the picker) over the
 * number's text field, whose prefix is the country's dialling code.
 *
 * The picker is a placeholder until UL-17's SearchablePickerSheet: the
 * `dialogs.choose` list of the countries, behind the same props.
 */
export function PhoneNumberField(props: r<PhoneNumberFieldProps>) {
  const country = props.countries.find(
    (one: r<PhoneCountry>) => one.code === props.value.country,
  );
  const pick = async () => {
    const chosen = await dialogs.choose({
      title: FIELD_WORDS.country,
      choices: props.countries.map(choiceOf),
    });
    if (chosen !== null)
      props.onChange({ country: chosen, number: props.value.number });
  };
  return (
    <>
      <FormRow
        title={FIELD_WORDS.country}
        trailing={{
          kind: "value",
          value: country === undefined ? "" : choiceOf(country).label,
        }}
        onPress={() => void pick()}
      />
      <TextField
        label={props.label}
        kind="phone"
        value={props.value.number}
        onChange={(number: string) =>
          props.onChange({ country: props.value.country, number })
        }
        {...(country === undefined ? {} : { prefix: country.dial })}
        {...(props.supporting === undefined
          ? {}
          : { supporting: props.supporting })}
        {...(props.error === undefined ? {} : { error: props.error })}
        {...(props.onSubmit === undefined ? {} : { onSubmit: props.onSubmit })}
      />
    </>
  );
}
