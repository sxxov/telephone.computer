import { View } from "react-native";
import { Composer } from "../../composer/components/Composer";
import type { ComposerModel } from "../../composer/hooks/useComposer";
import type { ReplyContext } from "../../composer/reply-context";

/** The composer floats 12 from the sides. */
const SIDE = 12;

export type ComposerDockProps = {
  composer: ComposerModel;
  reply: ReplyContext | null;
  /** Opens the reply sheet on its refine row; null when there is nothing to refine for, which disables the wand. */
  onRefine: (() => void) | null;
  /** Distance from the bottom of the screen: above the keyboard or the home indicator. */
  bottom: number;
  onHeight: (height: number) => void;
};

/**
 * The floating bottom area: the composer, which sits over the timeline, so the
 * timeline pads its end by the height this reports. The wand opens the reply
 * sheet's refine row (the sheet rises above this area).
 */
export function ComposerDock(props: r<ComposerDockProps>) {
  return (
    <View
      pointerEvents="box-none"
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        left: SIDE,
        right: SIDE,
        bottom: props.bottom,
      }}
    >
      <Composer
        model={props.composer}
        reply={props.reply}
        onRefine={props.onRefine}
      />
    </View>
  );
}
