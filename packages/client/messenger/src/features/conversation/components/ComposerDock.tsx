import type { LocalConnection } from "@common/contracts/connector";
import type { CanonicalChatRef } from "@common/contracts/source";
import { View } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";
import type { DraftStore } from "../../../data/drafts";
import { Composer } from "../../composer/components/Composer";
import type { ComposerModel } from "../../composer/hooks/useComposer";
import type { ReplyContext } from "../../composer/reply-context";
import { RefineBar } from "../../suggestions/components/RefineBar";
import type { SuggestionTarget } from "../../suggestions/requests";

/** The composer floats 12 from the sides. */
const SIDE = 12;

export type ComposerDockProps = {
  drafts: DraftStore;
  connection: LocalConnection;
  chat: CanonicalChatRef;
  chatKey: string;
  composer: ComposerModel;
  reply: ReplyContext | null;
  /** The target the wand is open for; null while it is closed. */
  wand: r<SuggestionTarget> | null;
  /** The target the wand would refine for; null when there is none, which disables it. */
  refineFor: r<SuggestionTarget> | null;
  onWand: (target: r<SuggestionTarget> | null) => void;
  /** Distance from the bottom of the screen: above the keyboard or the home indicator. */
  bottom: number;
  onHeight: (height: number) => void;
};

/**
 * The floating bottom area: the refine panel (UI-04 completes it) over the
 * composer. It sits over the timeline, so the timeline pads its end by the
 * height this reports.
 */
export function ComposerDock(props: r<ComposerDockProps>) {
  const theme = useTheme();
  return (
    <View
      pointerEvents="box-none"
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        left: SIDE,
        right: SIDE,
        bottom: props.bottom,
        gap: theme.space.sm,
      }}
    >
      <RefineBar
        drafts={props.drafts}
        connection={props.connection}
        chat={props.chat}
        chatKey={props.chatKey}
        target={props.wand}
        onClose={() => props.onWand(null)}
      />
      <Composer
        model={props.composer}
        reply={props.reply}
        onRefine={
          props.refineFor === null ? null : () => props.onWand(props.refineFor)
        }
      />
    </View>
  );
}
