import {
  ModalBottomSheet,
  RNHostView as ComposeRNHostView,
} from "@expo/ui/jetpack-compose";
import {
  BottomSheet,
  Group,
  RNHostView as SwiftRNHostView,
} from "@expo/ui/swift-ui";
import {
  presentationBackgroundInteraction,
  presentationDetents,
  presentationDragIndicator,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeHost } from "../../../ui/components/NativeHost";
import { useTheme } from "../../../ui/theme/useTheme";
import { isStripDetent, sheetDetents } from "../sheet-detents";

export type ReplySheetFrameProps = {
  /** The sheet is presented. */
  open: boolean;
  /** At its strip height (iOS; Android's sheet has one height). */
  collapsed: boolean;
  /** The person dragged the sheet to its strip (true) or up to half height (false). */
  onCollapsed: (collapsed: boolean) => void;
  /** The person dismissed the sheet: dragged it down from the strip, or Android's Back. */
  onClose: () => void;
  /** What the sheet holds, hosted as React Native views. */
  children: ReactElement;
};

/** The host the native sheet is presented from: nothing of it shows, the sheet is the platform's own. */
const PRESENTER = { position: "absolute", width: 1, height: 1 } as const;

/**
 * iOS: the system sheet with two detents, the strip and half the screen, and
 * the timeline behind it usable at both (`presentationBackgroundInteraction`).
 * The system draws its glass, its drag indicator and its gestures: dragging
 * the sheet down from the strip dismisses it, and dragging between the
 * detents reports `onCollapsed`. A change of `collapsed` moves the sheet.
 */
function IosFrame(props: r<ReplySheetFrameProps>) {
  const insets = useSafeAreaInsets();
  const detents = useMemo(() => sheetDetents(insets.bottom), [insets.bottom]);
  const [strip, half] = detents;
  return (
    <NativeHost layout={PRESENTER}>
      <BottomSheet
        isPresented={props.open}
        onIsPresentedChange={(presented: boolean) => {
          if (!presented) props.onClose();
        }}
      >
        <Group
          modifiers={[
            presentationDetents([strip, half], {
              selection: props.collapsed ? strip : half,
              onSelectionChange: (detent) =>
                props.onCollapsed(isStripDetent(detent)),
            }),
            presentationBackgroundInteraction("enabled"),
            presentationDragIndicator("visible"),
          ]}
        >
          <SwiftRNHostView>{props.children}</SwiftRNHostView>
        </Group>
      </BottomSheet>
    </NativeHost>
  );
}

/**
 * Android: Material 3's modal bottom sheet, partly expanded at about half the
 * screen and expandable by dragging. It is modal, with the system scrim, so it
 * has no strip and the timeline is not usable behind it (Compose offers no
 * sheet that is not modal; a form sheet route with an undimmed detent is the
 * alternative that needs the layout's routes).
 */
function AndroidFrame(props: r<ReplySheetFrameProps>) {
  if (!props.open) return null;
  return (
    <NativeHost layout={PRESENTER}>
      <ModalBottomSheet onDismissRequest={props.onClose}>
        <ComposeRNHostView matchContents={{ vertical: true }}>
          {props.children}
        </ComposeRNHostView>
      </ModalBottomSheet>
    </NativeHost>
  );
}

/**
 * The reply sheet's native frame: the platform's own sheet, which presents
 * its content over the timeline and is dismissed the platform's way. It holds
 * no state: the reply sheet's state (open, collapsed) drives it, and what the
 * person does to it is reported back.
 */
export function ReplySheetFrame(props: r<ReplySheetFrameProps>) {
  return useTheme().platform === "ios" ? (
    <IosFrame {...props} />
  ) : (
    <AndroidFrame {...props} />
  );
}
