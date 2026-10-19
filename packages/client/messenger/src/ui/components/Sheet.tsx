import {
  ModalBottomSheet,
  RNHostView as ComposeRNHostView,
} from "@expo/ui/jetpack-compose";
import {
  BottomSheet as SwiftBottomSheet,
  RNHostView as SwiftRNHostView,
} from "@expo/ui/swift-ui";
import {
  presentationDetents,
  presentationDragIndicator,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { useWindowDimensions, View } from "react-native";
import { DRAG_HANDLE } from "../theme/expressive";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { NativeHost } from "./NativeHost";

/**
 * The colour behind a sheet's content: on Android M3's surfaceContainerLow
 * (`popover`, ui.md 1.10), the colour of every sheet, never white or the page
 * colour; on iOS the system background the sheet's own material sits on.
 * A sheet route pairs it with `useBar().sheet`; `BottomSheet` takes it itself.
 */
export function sheetColor(theme: r<Theme>) {
  return theme.platform === "android"
    ? theme.tokens.popover
    : theme.tokens.backgroundList;
}

/**
 * M3's drag handle (ui.md 1.10): a 32 x 4 dp pill in onSurfaceVariant,
 * centred in a 48 dp tall area, for the top of a sheet the system draws none
 * on. The native stack's form sheet draws none on Android, so a sheet route's
 * content starts with it. iOS's sheets draw the system grabber themselves, so
 * it draws nothing there. It is decoration: the sheet is dismissed by
 * dragging, the back gesture or a tap outside.
 */
export function SheetHandle() {
  const theme = useTheme();
  if (theme.platform === "ios") return null;
  return (
    <View
      {...HIDDEN}
      style={{
        height: DRAG_HANDLE.area,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: DRAG_HANDLE.width,
          height: DRAG_HANDLE.height,
          borderRadius: DRAG_HANDLE.height / 2,
          backgroundColor: theme.tokens.mutedForeground,
        }}
      />
    </View>
  );
}

export type BottomSheetProps = {
  /** Whether the sheet is up. */
  open: boolean;
  /** The person dismissed it: a drag down, the back gesture or a tap outside. */
  onDismiss: () => void;
  /** What the sheet holds, a React Native view; it takes the height it needs. */
  children: ReactElement;
};

/**
 * A modal bottom sheet in the platform's own component: Material 3's
 * `ModalBottomSheet` on Android, with its drag handle, extra large top corners
 * and surfaceContainerLow, over a scrim; SwiftUI's sheet on iOS, fitted to its
 * content, with the system grabber. Use it for a sheet that is not a route,
 * such as a message's memories (C137).
 */
export function BottomSheet(props: r<BottomSheetProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  if (theme.platform === "android") {
    if (!props.open) return null;
    return (
      <NativeHost size={{ width: 0, height: 0 }}>
        <ModalBottomSheet
          onDismissRequest={props.onDismiss}
          containerColor={theme.tokens.popover}
          contentColor={theme.tokens.foreground}
          showDragHandle
        >
          {/* Compose's host lays a view out at the view's own width, so the content gets a root of the sheet's width (see FormCustom). */}
          <ComposeRNHostView matchContents>
            <View style={{ width }}>{props.children}</View>
          </ComposeRNHostView>
        </ModalBottomSheet>
      </NativeHost>
    );
  }
  return (
    <NativeHost size={{ width: 0, height: 0 }}>
      <SwiftBottomSheet
        isPresented={props.open}
        onIsPresentedChange={(open: boolean) => {
          if (!open) props.onDismiss();
        }}
        fitToContents
        modifiers={[
          presentationDetents(["medium", "large"]),
          presentationDragIndicator("visible"),
        ]}
      >
        <SwiftRNHostView matchContents>{props.children}</SwiftRNHostView>
      </SwiftBottomSheet>
    </NativeHost>
  );
}
