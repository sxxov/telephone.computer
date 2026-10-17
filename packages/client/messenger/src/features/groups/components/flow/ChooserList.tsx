import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useRef, type ReactElement, type ReactNode } from "react";
import { View } from "react-native";
import { LetterIndex } from "../../../../ui/components/LetterIndex";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import {
  INDEX_LETTERS,
  jumpTarget,
  letterIndices,
  type ChooserItem,
} from "../../chooser";
import { ChooserItemView } from "./ChooserItemView";

export type ChooserListProps = {
  /** Above the first letter: the step's progress, the strip of picks and Select All. */
  header: r<ReactElement>;
  items: readonly r<ChooserItem>[];
  isSelected: (chatKey: string) => boolean;
  onToggle: (row: r<ChatListRow>) => void;
  disabled?: boolean;
  /** What an empty list says: no match, no chats yet, or the read in progress. */
  empty: ReactNode;
  /** Under the last letter. */
  footer?: ReactElement | null;
  /** The bottom padding that clears the bottom action. */
  bottomInset: number;
};

/**
 * The chats under their letters, sorted by name, in one flat virtualized
 * list, the screen's first scroll view (so the large title collapses with it
 * and the system keeps the rows clear of the bar). iOS has the section index
 * down the edge, which can be dragged (`LetterIndex`); Android's letter
 * headers stick to the top as the list scrolls, and it has no index.
 */
export function ChooserList(props: r<ChooserListProps>) {
  const ios = useTheme().platform === "ios";
  const listRef = useRef<FlashListRef<r<ChooserItem>>>(null);
  const jump = (letter: string) => {
    const index = jumpTarget(letter, props.items);
    if (index !== null)
      void listRef.current?.scrollToIndex({ index, animated: false });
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
        contentInsetAdjustmentBehavior="automatic"
        {...(ios ? {} : { stickyHeaderIndices: letterIndices(props.items) })}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: props.bottomInset }}
        ListHeaderComponent={props.header}
        ListEmptyComponent={<>{props.empty}</>}
        ListFooterComponent={props.footer ?? null}
      />
      {ios && (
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
      )}
    </View>
  );
}
