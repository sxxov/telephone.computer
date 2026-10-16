import type { ReactNode } from "react";
import { View } from "react-native";
import type { ChatListRow } from "../../../chats/merge";
import { SelectedStrip } from "./SelectedStrip";
import { StepFrame, StepHeading, useFrameInsets } from "./StepFrame";

export type ChooseChatsViewProps = {
  /** The chosen chats among those loaded, for the strip. */
  picked: readonly r<ChatListRow>[];
  /** Taking a chat out of the picks, from the strip. */
  onRemove: (row: r<ChatListRow>) => void;
  /** The chats under their letters (a `ChooserList`), which scrolls below the strip. */
  list: ReactNode;
  /** At least one chat is chosen, or Select All is on. */
  canContinue: boolean;
  onContinue: () => void;
  onBack: () => void;
};

/**
 * Step 1: the chats to share. The title and progress, the strip of the chats
 * chosen so far, and the list below; Continue waits for one chat.
 */
export function ChooseChatsView(props: r<ChooseChatsViewProps>) {
  const inset = useFrameInsets();
  return (
    <StepFrame
      title="Choose Chats"
      leading={{ label: "Back", icon: "back", onPress: props.onBack }}
      primary={{
        label: "Continue",
        onPress: props.onContinue,
        disabled: !props.canContinue,
      }}
    >
      <View style={{ flex: 1, paddingTop: inset.top }}>
        <StepHeading title="Choose Chats" step="chats" />
        <SelectedStrip rows={props.picked} onRemove={props.onRemove} />
        {props.list}
      </View>
    </StepFrame>
  );
}
