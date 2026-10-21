import type { ReactNode } from "react";
import { View } from "react-native";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";
import { SheetFrame, type SheetDetent } from "./native/sheetFrame";

export type SheetProps = {
  open: boolean;
  onDismiss: () => void;
  /** Its heading, drawn on both platforms (R3-34). */
  title?: string;
  /** The heights it rests at, smallest first; `["medium", "large"]` by default. A task to finish takes `["large"]` (ui.md 6.6). */
  detents?: readonly SheetDetent[];
  /** `modal` (the default) dims what is behind it at every height (§0 R-9); `none` leaves it undimmed up to the half height. */
  scrim?: "modal" | "none";
  children: ReactNode;
};

/**
 * The sheet's own base on the modal context (ui-library.md §5.5): the page
 * tone in light and a step up in dark, so the groups inside it are lighter
 * than it (§0 R-1). UL-10's `Surface level="base" context="modal"` takes
 * this place at its merge, which tells the groups inside that they sit on a
 * modal surface.
 */
function ModalSurface(props: r<{ children: ReactNode }>) {
  const { color } = useTheme();
  return (
    <View style={{ backgroundColor: color.surface.modal.base }}>
      {props.children}
    </View>
  );
}

/**
 * A sheet over the screen (DC-12), the one sheet of the app that is not a
 * route: SwiftUI's sheet with the grabber on iOS, Material's modal bottom
 * sheet with its handle on Android; detents; the modal surface with its
 * heading in the `heading` style and its content at the layout roles'
 * margins (R3-24); a scrim that dims what is behind at every height and no
 * shadow (§0 R-9). A sheet that is a route takes `useBar().sheet` instead.
 */
export function Sheet(props: r<SheetProps>) {
  // Android's drag handle stands in a 48 dp area of its own above the content; iOS's grabber floats over it.
  const top = useTheme().platform === "android" ? "none" : "section";
  return (
    <SheetFrame
      open={props.open}
      onDismiss={props.onDismiss}
      {...(props.detents === undefined ? {} : { detents: props.detents })}
      {...(props.scrim === undefined ? {} : { scrim: props.scrim })}
    >
      <ModalSurface>
        <Stack
          gap="item"
          padding={{ horizontal: "screenMargin", top, bottom: "section" }}
        >
          {props.title === undefined ? null : (
            <Text textStyle="heading" heading>
              {props.title}
            </Text>
          )}
          {props.children}
        </Stack>
      </ModalSurface>
    </SheetFrame>
  );
}
