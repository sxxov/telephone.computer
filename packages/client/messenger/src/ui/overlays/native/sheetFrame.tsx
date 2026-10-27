import {
  ModalBottomSheet,
  RNHostView as ComposeRNHostView,
} from "@expo/ui/jetpack-compose";
import {
  BottomSheet as SwiftBottomSheet,
  Group,
  RNHostView as SwiftRNHostView,
  VStack,
} from "@expo/ui/swift-ui";
import {
  frame,
  presentationBackground,
  presentationBackgroundInteraction,
  presentationDetents,
  presentationDragIndicator,
  type PresentationBackgroundInteractionType,
} from "@expo/ui/swift-ui/modifiers";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Keyboard, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeHost } from "../../primitives/NativeHost";
import { DRAG_HANDLE } from "../../theme/expressive";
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
 * The height a sheet's content may take (Android): the window less the status
 * bar, the drag handle and the keyboard, so a sheet that grows with its
 * content stops under the status bar with its handle and title in view and
 * the content inside it shrinks, instead of the keyboard pushing the sheet's
 * top off the screen (AD1-18). `null` where the system sizes the sheet itself
 * (iOS) and outside a sheet.
 */
export const SheetRoomContext = createContext<number | null>(null);

/**
 * The keyboard's height, 0 while it is down. A sheet is a window of its own
 * (Android's `ModalBottomSheet` is a dialog), and the keyboard raised for a
 * field in it is not reported to keyboard-controller's hooks, which follow the
 * app's window; the system's keyboard events are (AD1-18).
 */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) =>
      setHeight(event.endCoordinates.height),
    );
    const hidden = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return height;
}

/** The room a sheet's content has, or null when the system sizes the sheet. */
export function useSheetRoom(): number | null {
  return useContext(SheetRoomContext);
}

/**
 * iOS: what is behind the sheet takes no touch and stays dimmed at every
 * detent (§0 R-9; the system's default undims below the largest).
 */
const IOS_BACKGROUND: PresentationBackgroundInteractionType = "disabled";

/**
 * iOS: SwiftUI's sheet with the system grabber, at the system detents (a
 * `fit` sheet takes its content's height), in its own material: the app adds
 * no border, corner or shadow (ui.md 6.6). The presentation modifiers (the
 * detents, the grabber, the background and what is behind) belong on a
 * `Group` inside the sheet: on the sheet itself they reach the host, not the
 * presentation, and every sheet then rose to full height with no grabber
 * (AD1-29). The content is as wide as the screen, set from the sheet's top
 * under the grabber, on the sheet's own modal tone, not centred in it at its
 * own natural size.
 */
function IosSheetFrame(props: r<SheetFrameProps>) {
  const { color } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const detents = props.detents ?? DEFAULT_DETENTS;
  const fit = detents.includes("fit");
  // A sheet that only rises to its large height has a known room: the window under the status bar, above the home indicator or the keyboard (AD1-18, AD1-29). The others are sized by the system's detents.
  const room = detents.every((detent: SheetDetent) => detent === "large")
    ? Math.max(height - insets.top - Math.max(keyboard, insets.bottom), 0)
    : null;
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
        fitToContents={fit}
      >
        <Group
          modifiers={[
            ...(system.length === 0 || fit
              ? []
              : [presentationDetents([...system])]),
            presentationDragIndicator("visible"),
            presentationBackgroundInteraction(IOS_BACKGROUND),
            presentationBackground(color.surface.modal.base),
          ]}
        >
          <VStack
            modifiers={[
              // A fit sheet reads its content's height, so only a sheet with its own detents fills them.
              frame(
                fit
                  ? { maxWidth: Infinity, alignment: "top" }
                  : {
                      maxWidth: Infinity,
                      maxHeight: Infinity,
                      alignment: "top",
                    },
              ),
            ]}
          >
            <SwiftRNHostView matchContents>
              <View
                style={{ width, ...(room === null ? {} : { maxHeight: room }) }}
              >
                <SheetRoomContext.Provider value={room}>
                  {props.children}
                </SheetRoomContext.Provider>
              </View>
            </SwiftRNHostView>
          </VStack>
        </Group>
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
  const { width, height } = useWindowDimensions();
  const top = useSafeAreaInsets().top;
  const keyboard = useKeyboardHeight();
  const room = Math.max(height - top - DRAG_HANDLE.area - keyboard, 0);
  if (!props.open) return null;
  const detents = props.detents ?? DEFAULT_DETENTS;
  // A sheet with only the large height is a task to finish: it opens to the room it has, not to its content's height.
  const full = detents.every((detent: SheetDetent) => detent === "large");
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
          <View
            style={{
              width,
              maxHeight: room,
              ...(full ? { minHeight: room } : {}),
            }}
          >
            <SheetRoomContext.Provider value={room}>
              {props.children}
            </SheetRoomContext.Provider>
          </View>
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
