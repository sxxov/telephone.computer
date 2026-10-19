import { SelectMenu } from "../../../ui/components/SelectMenu";
import { SEARCH_SORTS, type SearchSort } from "../state";

export type SortMenuProps = {
  selected: SearchSort;
  onSelect: (sort: SearchSort) => void;
};

/**
 * The Sort button of Search results (ui.md 3.6) and the platform's own menu
 * under it: Relevance, Newest first, Oldest first, drawn by the kit's
 * `SelectMenu`. iOS: the system menu on a Liquid Glass circle beside the
 * scope's segmented control, both controls over the results (DR-15,
 * `b36c50f0`), the chosen order checked by the system. Android: M3
 * Expressive's menu, the chosen order in tertiaryContainer with the medium
 * shape and a leading check, every label lined up (`12555f44`). The system
 * places the menu at the button, so it follows the text size.
 */
export function SortMenu(props: r<SortMenuProps>) {
  return (
    <SelectMenu
      icon="sort"
      label="Sort results"
      options={SEARCH_SORTS}
      selected={props.selected}
      onSelect={(key: string) => {
        const sort = SEARCH_SORTS.find((choice) => choice.key === key);
        if (sort !== undefined) props.onSelect(sort.key);
      }}
    />
  );
}
