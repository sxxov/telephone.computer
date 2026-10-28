import type { ReactElement } from "react";
import {
  GroupedList,
  ListFooter,
  ListHeader,
  ListStatus,
  Row,
  SearchScopes,
  Surface,
  type GroupedListProps,
  type ListFooterProps,
  type ListHeaderProps,
  type RowTextPart,
} from "../../index";
import { NOTHING } from "../Demo";

/** An item of the sample: a header, a row in its group, a status or a note. */
type Sample =
  | ({ kind: "header"; key: string } & ListHeaderProps)
  | {
      kind: "row";
      key: string;
      title: string;
      subtitle?: string;
      index: number;
      count: number;
    }
  | { kind: "status"; key: string; label: string }
  | ({ kind: "footer"; key: string } & ListFooterProps);

/** A message's words with the searched one marked. */
const FOUND: readonly RowTextPart[] = [
  { text: "The " },
  { text: "clinic", marked: true },
  { text: " opens at 9 tomorrow" },
];

const SAMPLES: readonly Sample[] = [
  { kind: "header", key: "h1", title: "Recent searches", first: true },
  { kind: "row", key: "r1", title: "clinic", index: 0, count: 2 },
  { kind: "row", key: "r2", title: "satay", index: 1, count: 2 },
  { kind: "header", key: "h2", title: "Messages on this phone" },
  {
    kind: "row",
    key: "m1",
    title: "Tan family",
    subtitle: "The clinic opens at 9 tomorrow",
    index: 0,
    count: 1,
  },
  { kind: "status", key: "s1", label: "Searching older messages…" },
  { kind: "header", key: "h3", title: "Memories" },
  {
    kind: "row",
    key: "n1",
    title: "Dinner on Friday at 8",
    index: 0,
    count: 1,
  },
  {
    kind: "footer",
    key: "f1",
    text: "Shared memories never include other members' messages.",
  },
  // `flush`: the header of a page of plain blocks, at the page's margin.
  { kind: "header", key: "h4", title: "A page's own list", flush: true },
];

const drawn: GroupedListProps<Sample>["renderItem"] = (
  item: r<Sample>,
): ReactElement => {
  switch (item.kind) {
    case "header":
      return (
        <ListHeader
          title={item.title}
          first={item.first === true}
          flush={item.flush === true}
        />
      );
    case "row":
      return (
        <Row
          density="setting"
          title={item.title}
          {...(item.subtitle === undefined ? {} : { subtitle: FOUND })}
          segment={{ index: item.index, count: item.count }}
          onPress={NOTHING}
        />
      );
    case "status":
      return <ListStatus state="loading" label={item.label} />;
    case "footer":
      return <ListFooter text={item.text} />;
  }
};

/** Search's results as the list draws them: headers, rows in their groups (a searched word marked), a status and a note, under controls. */
export function GroupedListPage() {
  return (
    <Surface level="base" layout={{ flex: "fill" }}>
      <GroupedList
        items={SAMPLES}
        keyOf={(item: r<Sample>) => item.key}
        kindOf={(item: r<Sample>) => item.kind}
        renderItem={drawn}
        top={
          <SearchScopes
            scopes={{
              items: [
                { key: "all", label: "All" },
                { key: "messages", label: "Messages" },
                { key: "memories", label: "Memories" },
              ],
              selected: "all",
              onChange: NOTHING,
              accessibilityLabel: "Search scope",
            }}
          />
        }
      />
    </Surface>
  );
}
