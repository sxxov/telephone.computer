import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { View } from "react-native";
import { LetterIndex } from "../../../../ui/components/LetterIndex";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import {
  INDEX_LETTERS,
  jumpTarget,
  letterIndices,
  rowSegments,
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
 * and the system keeps the rows clear of the bar). Both platforms have the A–Z
 * index down the trailing edge, which can be tapped or dragged (`LetterIndex`,
 * C137: "where is the a..z scroll bar"), with the rows kept clear of it;
 * Android's letter headers also stick to the top as the list scrolls, over
 * each letter's chats as one M3 Expressive list group (`rowSegments`).
 */
export function ChooserList(props: r<ChooserListProps>) {
  const ios = useTheme().platform === "ios";
  const listRef = useRef<FlashListRef<r<ChooserItem>>>(null);
  // Android's sticky letters read the list's layouts (FlashList's StickyHeaders), which exist only once the list
  // has been laid out: asked for them on its first frame it throws "not enough layouts" and the app closes,
  // which a list mounted under the strip of picks, or one that is slow to lay out, reaches. So they start with
  // the first layout (`onLoad`).
  const [loaded, setLoaded] = useState(false);
  const stickyLetters = !ios && loaded;
  const segments = useMemo(() => rowSegments(props.items), [props.items]);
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
        renderItem={({ item, index }) => (
          <ChooserItemView
            item={item}
            segment={segments[index] ?? null}
            isSelected={props.isSelected}
            disabled={props.disabled === true}
            onToggle={props.onToggle}
          />
        )}
        contentInsetAdjustmentBehavior="automatic"
        {...(stickyLetters
          ? { stickyHeaderIndices: letterIndices(props.items) }
          : {})}
        onLoad={() => setLoaded(true)}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: props.bottomInset }}
        ListHeaderComponent={props.header}
        ListEmptyComponent={<>{props.empty}</>}
        ListFooterComponent={props.footer ?? null}
      />
      {props.items.length > 0 && (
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
