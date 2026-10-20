import { SearchField as Field } from "../components/SearchField";

export type SearchFieldProps = {
  value: string;
  onChange: (query: string) => void;
  placeholder: string;
  /** Where it sits: under a large title, at the top of a sheet, or above a picker's list. */
  placement: "header" | "inSheet" | "inPicker";
  /** The person searched from the keyboard. */
  onSubmit?: () => void;
  /** The person left search: Cancel on iOS, the back arrow in the field on Android. */
  onCancel?: () => void;
  /** Search started or ended: the title and pills give way to results while it is active. */
  onActiveChange?: (active: boolean) => void;
};

/**
 * One search field per platform (§0 R-6). Stub: today's field, which keeps
 * its own text; UL-13 makes it controlled, with every placement and the
 * active state.
 */
export function SearchField(props: r<SearchFieldProps>) {
  return <Field placeholder={props.placeholder} onChange={props.onChange} />;
}
