import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { Composer } from "../../composer/components/Composer";
import type { ComposerModel } from "../../composer/hooks/useComposer";
import type { ReplyContext } from "../../composer/reply-context";

/** The composer floats 12 from the sides. */
const SIDE = 12;

/** The room between the strip and the composer. */
const STRIP_GAP = 8;

export type ComposerDockProps = {
  composer: ComposerModel;
  /** The reply sheet's strip, above the composer while the sheet is set; null when there is none. */
  strip: ReactNode;
  reply: ReplyContext | null;
  /** Opens the reply sheet on its refine row; null when there is nothing to refine for, which disables the wand. */
  onRefine: (() => void) | null;
  /** Distance from the bottom of the screen with the keyboard down: the home indicator's height or more. */
  bottom: number;
  onHeight: (height: number) => void;
};

/**
 * Everything that floats over the timeline and stays above the keyboard: the
 * composer and what Remember this tells. The layer is the size of the screen
 * and moves up with the keyboard, frame by frame, so what is placed in it from
 * the bottom (`bottom`) is placed from the keyboard's top while it is up, with
 * `keyboardOffset` less than the keyboard's height between them (the room the
 * composer already stands off the bottom, less its gap above the keyboard).
 * It takes no touches itself.
 */
export function FloatingLayer(
  props: r<{ keyboardOffset: number; children: ReactNode }>,
) {
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      offset={{ closed: 0, opened: props.keyboardOffset }}
      style={StyleSheet.absoluteFill}
    >
      {props.children}
    </KeyboardStickyView>
  );
}

/**
 * The floating bottom area: the strip when the reply sheet is set, and the
 * composer under it. It sits over the timeline, so the timeline pads its end
 * by the height this reports, the strip's included. The wand opens the reply
 * sheet's refine row.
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
      {props.strip !== null && (
        <View style={{ marginBottom: STRIP_GAP }}>{props.strip}</View>
      )}
      <Composer
        model={props.composer}
        reply={props.reply}
        onRefine={props.onRefine}
      />
    </View>
  );
}
