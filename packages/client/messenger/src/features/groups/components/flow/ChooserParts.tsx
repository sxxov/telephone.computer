import { NATIVE_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useRef, type ReactElement } from "react";
import { View } from "react-native";
import { LetterIndex } from "../../../../ui/components/LetterIndex";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { SearchField } from "../../../../ui/components/SearchField";
import { SecondaryButton } from "../../../../ui/components/SecondaryButton";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import { INDEX_LETTERS, jumpTarget, type ChooserItem } from "../../chooser";
import { ChooserItemView } from "./ChooserItemView";

export type ChooserControlsProps = {
  query: string;
  onQuery: (query: string) => void;
  /** Select All is on: every chat, including chats linked later. */
  all: boolean;
  onToggleAll: () => void;
  disabled?: boolean;
};

/** The search field, and the Select All row under it. */
export function ChooserControls(props: r<ChooserControlsProps>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg, gap: theme.space.md }}>
      {/* The list narrows as the person types, so nothing waits for Search. */}
      <SearchField
        label="Search chats"
        placeholder="Search chats"
        value={props.query}
        maxLength={NATIVE_SEARCH_QUERY_MAX_LENGTH}
        onChange={props.onQuery}
        onSubmit={() => undefined}
        onClear={() => props.onQuery("")}
      />
      <ListGroup>
        <ListRow
          title="Select all chats"
          subtitle="Includes chats you link later"
          selected={props.all}
          disabled={props.disabled === true}
          onPress={props.onToggleAll}
        />
      </ListGroup>
    </View>
  );
}

/** Under the last letter while the rest of the chats are read, or when a page failed. */
export function ReadingFooter(
  props: r<{ reading: "done" | "reading" | "failed"; onRetry: () => void }>,
) {
  const theme = useTheme();
  if (props.reading === "done") return null;
  return (
    <View style={{ alignItems: "center", paddingVertical: theme.space.lg }}>
      {props.reading === "reading" ? (
        <Text role="caption" color="labelSecondary" center>
          Reading more chats…
        </Text>
      ) : (
        <SecondaryButton
          variant="text"
          label="Could not read all chats. Try again"
          onPress={props.onRetry}
        />
      )}
    </View>
  );
}

export type ChooserListProps = {
  /** Above the first letter: the controls, and on a longer screen what comes before them. */
  header: ReactElement;
  items: readonly r<ChooserItem>[];
  isSelected: (chatKey: string) => boolean;
  onToggle: (row: r<ChatListRow>) => void;
  disabled?: boolean;
  /** What an empty list says: no match, or no chats yet. */
  empty: string;
  /** Under the last letter. */
  footer?: ReactElement | null;
  /** The bottom padding that clears the bottom action. */
  bottomInset: number;
};

/**
 * The chats under their letters, sorted by name, with the A to Z index down
 * the edge. The list is flat, a letter or a chat per item, so a long alphabet
 * stays cheap to draw; the index scrolls to the first letter at or after the
 * one tapped.
 */
export function ChooserList(props: r<ChooserListProps>) {
  const theme = useTheme();
  const listRef = useRef<FlashListRef<r<ChooserItem>>>(null);
  const jump = (letter: string) => {
    const index = jumpTarget(letter, props.items);
    if (index !== null)
      void listRef.current?.scrollToIndex({ index, animated: true });
  };
  return (
    <View style={{ flex: 1 }}>
      <FlashList
        ref={listRef}
        data={props.items}
        extraData={props.isSelected}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.kind}
        renderItem={({ item }) => (
          <ChooserItemView
            item={item}
            isSelected={props.isSelected}
            disabled={props.disabled === true}
            onToggle={props.onToggle}
          />
        )}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: props.bottomInset }}
        ListHeaderComponent={props.header}
        ListEmptyComponent={
          <View style={{ padding: theme.space.xl }}>
            <Text role="callout" color="labelSecondary" center>
              {props.empty}
            </Text>
          </View>
        }
        ListFooterComponent={props.footer ?? null}
      />
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          right: 2,
          justifyContent: "center",
        }}
      >
        <LetterIndex letters={INDEX_LETTERS} onSelect={jump} />
      </View>
    </View>
  );
}
