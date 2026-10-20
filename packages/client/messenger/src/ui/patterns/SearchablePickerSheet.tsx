import { SearchField } from "../fields/SearchField";
import { FormRow } from "../lists/FormRow";
import { Sheet } from "../overlays/Sheet";

/** A choice the picker offers. */
type PickerChoice = { key: string; title: string; subtitle?: string };

export type SearchablePickerSheetProps = {
  open: boolean;
  onDismiss: () => void;
  title: string;
  choices: readonly PickerChoice[];
  /** The key of the current choice. */
  selected?: string;
  onChange: (key: string) => void;
  search: {
    value: string;
    onChange: (query: string) => void;
    placeholder: string;
  };
};

/** A sheet with a search field over a list of single choices: a country. Stub: kit parts; UL-17 owns it. */
export function SearchablePickerSheet(props: r<SearchablePickerSheetProps>) {
  return (
    <Sheet open={props.open} onDismiss={props.onDismiss} title={props.title}>
      <SearchField {...props.search} placement="inSheet" />
      {props.choices.map((choice: r<PickerChoice>) => (
        <FormRow
          key={choice.key}
          title={choice.title}
          {...(choice.subtitle === undefined
            ? {}
            : { subtitle: choice.subtitle })}
          selection={{
            kind: "single",
            selected: choice.key === props.selected,
          }}
          onPress={() => props.onChange(choice.key)}
        />
      ))}
    </Sheet>
  );
}
