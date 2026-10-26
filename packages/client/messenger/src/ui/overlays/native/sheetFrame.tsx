import {
  ModalBottomSheet,
  RNHostView as ComposeRNHostView,
} from "@expo/ui/jetpack-compose";
import {
  BottomSheet as SwiftBottomSheet,
  RNHostView as SwiftRNHostView,
} from "@expo/ui/swift-ui";
import {
  presentationBackgroundInteraction,
  presentationDetents,
  presentationDragIndicator,
  type PresentationBackgroundInteractionType,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { NativeHost } from "../../primitives/NativeHost";
import { useTheme } from "../../theme/useTheme";

/** A height a sheet rests at: as tall as its content, half the screen, or nearly all of it. */
export type SheetDetent = "fit" | "medium" | "large";

/** What every sheet the kit draws shares: whether it is up and its heights; every one dims what is behind it (§0 R-9). */
export type SheetFrameProps = {
  open: boolean;
  onDismiss: () => void;
  /** Smallest first; `["medium", "large"]` by default. */
  detents?: readonly SheetDetent[];
  children: ReactNode;
};

const DEFAULT_DETENTS: readonly SheetDetent[] = ["medium", "large"];

/**
 * iOS: what is behind the sheet takes no touch and stays dimmed at every
 * detent (§0 R-9; the system's default undims below the largest).
 */
const IOS_BACKGROUND: PresentationBackgroundInteractionType = "disabled";

/**
 * iOS: SwiftUI's sheet with the system grabber, at the system detents (a
 * `fit` sheet takes its content's height), in its own material: the app adds
 * no border, corner or shadow (ui.md 6.6).
 */
function IosSheetFrame(props: r<SheetFrameProps>) {
  const detents = props.detents ?? DEFAULT_DETENTS;
  const system = detents.filter(
    (detent: SheetDetent): detent is "medium" | "large" => detent !== "fit",
  );
  return (
    <NativeHost size={{ width: 0, height: 0 }}>
      <SwiftBottomSheet
        isPresented={props.open}
        onIsPresentedChange={(open: boolean) => {
          if (!open) props.onDismiss();
        }}
        fitToContents={detents.includes("fit")}
        modifiers={[
          ...(system.length === 0 ? [] : [presentationDetents([...system])]),
          presentationDragIndicator("visible"),
          presentationBackgroundInteraction(IOS_BACKGROUND),
        ]}
      >
        <SwiftRNHostView matchContents>
          <View>{props.children}</View>
        </SwiftRNHostView>
      </SwiftBottomSheet>
    </NativeHost>
  );
}

/**
 * Android: Material 3's `ModalBottomSheet` with M3's drag handle, the extra
 * large top corners and the modal surface, over the 32% scrim (§0 R-9). A
 * sheet with a half height opens there and grows to its
 * content; one without opens fully. No shadow: the scrim sets it apart.
 */
function AndroidSheetFrame(props: r<SheetFrameProps>) {
  const { color } = useTheme();
  const { width } = useWindowDimensions();
  if (!props.open) return null;
  const detents = props.detents ?? DEFAULT_DETENTS;
  return (
    <NativeHost size={{ width: 0, height: 0 }}>
      <ModalBottomSheet
        onDismissRequest={props.onDismiss}
        containerColor={color.surface.modal.base}
        contentColor={color.text.primary}
        scrimColor={color.scrim.modal}
        skipPartiallyExpanded={!detents.includes("medium")}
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

/** The platform's sheet around content: the one sheet renderer (DC-12) under `Sheet` and the deprecated `BottomSheet`. */
export function SheetFrame(props: r<SheetFrameProps>) {
  return useTheme().platform === "android" ? (
    <AndroidSheetFrame {...props} />
  ) : (
    <IosSheetFrame {...props} />
  );
}
