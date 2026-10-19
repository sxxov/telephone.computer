import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { Composer } from "../../composer/components/Composer";
import type { ComposerModel } from "../../composer/hooks/useComposer";
import { useTheme } from "../../../ui/theme/useTheme";

/** The composer floats 12 from the sides. */
const SIDE = 12;
/** Android: the page colour reaches this far above the composer, the room the timeline leaves above it. */
const BACKDROP_ABOVE = 8;

export type ComposerDockProps = {
  composer: ComposerModel;
  /** What floats above the composer for a reply: the reply sheet, up or as its strip; null when there is no reply. */
  strip: ReactNode;
  /** Opens the reply sheet on its refine row; null when there is nothing to refine for, which disables the wand. */
  onRefine: (() => void) | null;
  /** Distance from the bottom of the screen with the keyboard down: the home indicator's height or more. */
  bottom: number;
  onHeight: (height: number) => void;
  /** The reply sheet's Ask field is in use: the composer's row gives way, so one field shows (DR-17). */
  asking: boolean;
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
 * composer under it (the strip is the composer's top piece, in its glass
 * group). It sits over the timeline, so the timeline pads its end by the
 * height this reports, the strip's included. The wand opens the reply sheet's
 * refine row.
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
      }}
    >
      {theme.platform === "android" && (
        // Android: the composer's pieces sit on the page colour, which runs
        // to the screen's edges and bottom, so the timeline scrolls behind an
        // opaque area as under a bottom app bar (M3) instead of showing
        // between the pieces. iOS keeps its glass over the content.
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: -SIDE,
            right: -SIDE,
            top: -BACKDROP_ABOVE,
            bottom: -props.bottom,
            backgroundColor: theme.tokens.backgroundList,
          }}
        />
      )}
      <Composer
        model={props.composer}
        onRefine={props.onRefine}
        strip={props.strip}
        hideRow={props.asking}
      />
    </View>
  );
}
