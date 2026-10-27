import { FlashList } from "@shopify/flash-list";
import { View, useWindowDimensions } from "react-native";
import { SearchField } from "../fields/SearchField";
import { ListStatus } from "../lists/ListStatus";
import { Row } from "../lists/Row";
import { Sheet, useSheetRoom } from "../overlays/Sheet";
import type { Segment } from "../primitives/vocabulary";
import { screenMargin } from "../theme/layout";
import { PATTERN_ROLES } from "../theme/patterns";
import { useTheme } from "../theme/useTheme";

/** A choice the picker offers; `value` sits at the row's end ("+60"). */
export type PickerChoice = {
  key: string;
  title: string;
  subtitle?: string;
  value?: string;
};

export type SearchablePickerSheetProps = {
  open: boolean;
  onDismiss: () => void;
  title: string;
  /** The choices that match the search, in the order they are shown; the screen filters them. */
  choices: readonly PickerChoice[];
  /** The key of the current choice. */
  selected?: string;
  onChange: (key: string) => void;
  search: {
    value: string;
    onChange: (query: string) => void;
    placeholder: string;
  };
  /** What the list says when no choice matches: "No countries match your search." */
  empty?: string;
};

/** One choice: a row with its radio (a single choice, §0 R-5), its value at the end. */
function ChoiceRow(
  props: r<{
    choice: PickerChoice;
    selected: boolean;
    segment: Segment;
    onPress: () => void;
  }>,
) {
  const { choice } = props;
  return (
    <Row
      density="setting"
      title={choice.title}
      {...(choice.subtitle === undefined ? {} : { subtitle: choice.subtitle })}
      {...(choice.value === undefined
        ? {}
        : { trailing: { kind: "value" as const, value: choice.value } })}
      selection={{ kind: "single", selected: props.selected }}
      segment={props.segment}
      onPress={props.onPress}
    />
  );
}

/**
 * The choices that match, as one virtualised group of rows. Its height is the
 * room the sheet has left under the search field: with the keyboard up the
 * sheet stops under the status bar with its handle and title in view, and the
 * list shrinks (AD1-18); where the sheet has no known room, a share of the
 * window.
 */
function Choices(props: r<SearchablePickerSheetProps>) {
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const room = useSheetRoom();
  const share = height * PATTERN_ROLES.sheetListShare;
  const left =
    room === null
      ? share
      : Math.max(room - theme.size.hit - theme.layout.item, 0);
  return (
    <View style={{ height: left }}>
      <FlashList
        data={props.choices}
        extraData={props.selected}
        keyExtractor={(choice: r<PickerChoice>) => choice.key}
        renderItem={({
          item,
          index,
        }: r<{ item: PickerChoice; index: number }>) => (
          <ChoiceRow
            choice={item}
            selected={item.key === props.selected}
            segment={{ index, count: props.choices.length }}
            onPress={() => props.onChange(item.key)}
          />
        )}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          props.empty === undefined ? null : (
            <ListStatus state="empty" label={props.empty} />
          )
        }
      />
    </View>
  );
}

/**
 * A long single choice in a sheet (a country): the sheet's title, the search
 * field drawn for a sheet (`inSheet`, one search look, §0 R-6) and under it
 * the choices that match, which scroll on their own as a virtualised list,
 * as one group of rows, each with its radio. Picking one calls `onChange`; the screen closes
 * the sheet. The sheet itself (title, modal surface, scrim) is `Sheet`'s.
 */
export function SearchablePickerSheet(props: r<SearchablePickerSheetProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const margin = screenMargin(theme.layout.screenMargins, width).list;
  return (
    <Sheet
      open={props.open}
      onDismiss={props.onDismiss}
      title={props.title}
      detents={["large"]}
    >
      <View style={{ gap: theme.layout.item }}>
        {/* In the margins the rows' group takes, so the field lines up with the rows under it. */}
        <View style={{ paddingHorizontal: margin }}>
          <SearchField {...props.search} placement="inSheet" />
        </View>
        <Choices {...props} />
      </View>
    </Sheet>
  );
}
