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
 * A phone number with its country. Stub: the number in a text field after
 * the country's code; UL-13 opens the country picker (SearchablePickerSheet).
 */
export function PhoneNumberField(props: r<PhoneNumberFieldProps>) {
  const country = props.countries.find(
    (one: r<PhoneCountry>) => one.code === props.value.country,
  );
  return (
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
  );
}
