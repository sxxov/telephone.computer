import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";
import type { ChatListRow } from "../../../chats/merge";
import { SelectedStrip } from "./SelectedStrip";
import { StepFrame, StepHeading } from "./StepFrame";

export type ChooseChatsViewProps = {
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

/**
 * Step 1: the chats to share, under the native bar's large title and search
 * bar. "Step 1 of 4", the strip of the chats chosen so far and Select All are
 * the list's header; Continue waits for one chat.
 */
export function ChooseChatsView(props: r<ChooseChatsViewProps>) {
  return (
    <StepFrame
      primary={{
        label: "Continue",
        onPress: props.onContinue,
        disabled: !props.canContinue,
      }}
    >
      {props.list(
        <View>
          <StepHeading step="chats" />
          <SelectedStrip rows={props.picked} onRemove={props.onRemove} />
          {props.selectAll}
        </View>,
      )}
    </StepFrame>
  );
}
