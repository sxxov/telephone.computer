import { useState } from "react";
import { View } from "react-native";
import { SearchField as KitSearchField } from "../fields/SearchField";
import type { Layout } from "./layout";

export type SearchFieldProps = {
  placeholder: string;
  onChange: (query: string) => void;
  layout?: Layout | undefined;
};

/**
 * A search field above the list it filters, which keeps its own query.
 *
 * @deprecated The kit's `SearchField` (`src/ui/fields`), controlled, with
 * `placement="inPicker"`; this alias draws it until the New Space chats
 * picker moves to it (UL-25).
 */
export function SearchField(props: r<SearchFieldProps>) {
  const [query, setQuery] = useState("");
  return (
    <View style={props.layout}>
      <KitSearchField
        value={query}
        onChange={(next: string) => {
          setQuery(next);
          props.onChange(next);
        }}
        placeholder={props.placeholder}
        placement="inPicker"
      />
    </View>
  );
}
