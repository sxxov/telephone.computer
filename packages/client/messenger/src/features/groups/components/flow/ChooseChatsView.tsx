import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";
import { countText } from "../../../../lib/format";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import { SearchField } from "../../../../ui/components/SearchField";
import { INDEX_GUTTER } from "../../chooser";
import { SelectedStrip } from "./SelectedStrip";
import { StepFrame, StepHeading } from "./StepFrame";

export type ChooseChatsViewProps = {
  /** The search typed so far narrows the list. */
  onSearch: (query: string) => void;
  /** How many chats are picked one by one; null with Select All, which picks every chat. */
  pickedCount: number | null;
  /** The chosen chats among those loaded, for the strip. */
  picked: readonly r<ChatListRow>[];
  /** Taking a chat out of the picks, from the strip. */
  onRemove: (row: r<ChatListRow>) => void;
  /** Select All (`SelectAllRow`), which sits under the strip. */
  selectAll: ReactNode;
  /** The chats under their letters (a `ChooserList`), given what goes above the first letter. */
  list: (header: r<ReactElement>) => ReactNode;
  /** At least one chat is chosen, or Select All is on. */
  canContinue: boolean;
  onContinue: () => void;
};

/** What picking means (C137 asked for more than one line; C136's privacy wording). */
const PICK_EXPLANATION =
  "Your Space makes its memories from the chats you pick here. Members see those memories, never the messages.";

/** "No chats picked yet", "3 chats picked", "Every chat picked". */
function pickedText(count: number | null): string {
  if (count === null) return "Every chat picked, including ones you link later";
  if (count === 0) return "No chats picked yet. Pick at least one to continue.";
  return `${countText(count, "chat")} picked`;
}

/**
 * The margin at the trailing edge of the header: it leaves the A–Z index its
 * gutter, which runs down the whole page beside the header too (DR-09: on iOS
 * the index lay over the search field and the Select All switch).
 */
function useTrailing(): number {
  return INDEX_GUTTER;
}

/** The words above the strip: what picking means, and how many are picked (out of the bar, C137). */
function Explanation(props: r<{ pickedCount: number | null }>) {
  const theme = useTheme();
  const trailing = useTrailing();
  return (
    <View
      style={{
        paddingLeft: theme.space.lg,
        paddingRight: trailing,
        gap: theme.space.sm,
        marginBottom: theme.space.md,
      }}
    >
      <Text role="body" color="mutedForeground">
        {PICK_EXPLANATION}
      </Text>
      <View accessibilityLiveRegion="polite">
        <Text role="callout" color="mutedForeground">
          {pickedText(props.pickedCount)}
        </Text>
      </View>
    </View>
  );
}

/**
 * Step 1: the chats to share. The list's header holds "Step 1 of 4", what picking means with the count (in the
 * subtitle's grey, as on every first page of a flow), the strip of picks (its row kept whether or not anything is
 * picked, so the list never shifts), then the inline search right above Select All and the chats it narrows
 * (`c9547f40`); Continue waits for one chat.
 */
export function ChooseChatsView(props: r<ChooseChatsViewProps>) {
  const theme = useTheme();
  const trailing = useTrailing();
  return (
    <StepFrame
      primary={{
        label: "Continue",
        onPress: props.onContinue,
        disabled: !props.canContinue,
      }}
    >
      {props.list(
        <View style={{ paddingBottom: theme.space.md }}>
          <StepHeading step="chats" trailing={trailing} />
          <Explanation pickedCount={props.pickedCount} />
          <SelectedStrip rows={props.picked} onRemove={props.onRemove} />
          <SearchField
            placeholder="Search chats"
            onChange={props.onSearch}
            layout={{
              marginLeft: theme.space.lg,
              marginRight: trailing,
              marginBottom: theme.space.lg,
            }}
          />
          {props.selectAll}
        </View>,
      )}
    </StepFrame>
  );
}
