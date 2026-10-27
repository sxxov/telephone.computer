import { pickers } from "../patterns/pickers";
import { FIELD_WORDS, regionFlag } from "./copy";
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

/**
 * A phone number with its country as one joined field (AD0-42, `a618ac57`):
 * the country's flag and dialling code with the picker's mark at the field's
 * start, then the number. A press on the country opens the searchable country
 * picker (`SearchablePickerSheet`, through `pickers`, so the sheet is never one
 * of the form's rows). The dialling code is shown once.
 */
export function PhoneNumberField(props: r<PhoneNumberFieldProps>) {
  const country = props.countries.find(
    (one: r<PhoneCountry>) => one.code === props.value.country,
  );
  const pick = async () => {
    const chosen = await pickers.pick({
      title: FIELD_WORDS.country,
      choices: props.countries.map((one: r<PhoneCountry>) => ({
        key: one.code,
        title: one.name,
        value: one.dial,
      })),
      selected: props.value.country,
      placeholder: FIELD_WORDS.searchCountries,
      empty: FIELD_WORDS.noCountry,
    });
    if (chosen !== null)
      props.onChange({ country: chosen, number: props.value.number });
  };
  return (
    <TextField
      label={props.label}
      kind="phone"
      value={props.value.number}
      onChange={(number: string) =>
        props.onChange({ country: props.value.country, number })
      }
      leadingPicker={{
        label:
          country === undefined
            ? FIELD_WORDS.country
            : `${regionFlag(country.code)} ${country.dial}`,
        accessibilityLabel:
          country === undefined
            ? FIELD_WORDS.country
            : FIELD_WORDS.countryOf(country.name, country.dial),
        onPress: () => void pick(),
      }}
      {...(props.supporting === undefined
        ? {}
        : { supporting: props.supporting })}
      {...(props.error === undefined ? {} : { error: props.error })}
      {...(props.onSubmit === undefined ? {} : { onSubmit: props.onSubmit })}
    />
  );
}
