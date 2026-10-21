import { useEffect, useState } from "react";
import { pickerSlot, type PickRequest } from "./pickers";
import {
  SearchablePickerSheet,
  type PickerChoice,
} from "./SearchablePickerSheet";

/** The choices whose title, subtitle, value or key holds the search. */
function matching(
  choices: readonly r<PickerChoice>[],
  query: string,
): readonly r<PickerChoice>[] {
  const typed = query.trim().toLowerCase();
  if (typed === "") return choices;
  return choices.filter((choice: r<PickerChoice>) =>
    [choice.title, choice.subtitle, choice.value, choice.key].some(
      (word: string | undefined) =>
        word !== undefined && word.toLowerCase().includes(typed),
    ),
  );
}

/**
 * Where `pickers.pick` draws: the searchable sheet of the pick on screen,
 * with its own search. Mounted once beside the screen's content (as
 * `DialogHost` is), never inside a native form.
 */
export function PickerHost() {
  const [request, setRequest] = useState<r<PickRequest> | null>(null);
  const [query, setQuery] = useState("");
  useEffect(
    () =>
      pickerSlot.subscribe((next: r<PickRequest> | null) => {
        setQuery("");
        setRequest(next);
      }),
    [],
  );
  if (request === null) return null;
  return (
    <SearchablePickerSheet
      open
      onDismiss={() => request.settle(null)}
      title={request.title}
      choices={matching(request.choices, query)}
      {...(request.selected === undefined
        ? {}
        : { selected: request.selected })}
      onChange={(key: string) => request.settle(key)}
      search={{
        value: query,
        onChange: setQuery,
        placeholder: request.placeholder,
      }}
      {...(request.empty === undefined ? {} : { empty: request.empty })}
    />
  );
}
