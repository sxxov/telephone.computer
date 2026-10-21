import type { ReactNode } from "react";
import { Box } from "../primitives/Box";
import { Stack } from "../primitives/Stack";
import { Surface } from "../primitives/Surface";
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
  /**
   * The content is groups of rows (`ListSection`), which keep the screen
   * margins themselves: the sheet adds none at their sides, and its title
   * stays in the margins.
   */
  groups?: boolean;
  children: ReactNode;
};

/**
 * A sheet over the screen (DC-12), the one sheet of the app that is not a
 * route: SwiftUI's sheet with the grabber on iOS, Material's modal bottom
 * sheet with its handle on Android; detents; the modal surface with its
 * heading in the `heading` style and its content at the layout roles'
 * margins (R3-24), drawn on `Surface level="base" context="modal"` so the
 * groups inside take the modal pairs, lighter than the sheet (§0 R-1); a scrim that dims what is behind at every height and no
 * shadow (§0 R-9). Groups of rows (`groups`) keep their own margins. A sheet
 * that is a route takes `SheetScreen` instead.
 */
export function Sheet(props: r<SheetProps>) {
  // Android's drag handle stands in a 48 dp area of its own above the content; iOS's grabber floats over it.
  const top = useTheme().platform === "android" ? "none" : "section";
  const groups = props.groups === true;
  const title =
    props.title === undefined ? null : (
      <Text textStyle="heading" heading>
        {props.title}
      </Text>
    );
  return (
    <SheetFrame
      open={props.open}
      onDismiss={props.onDismiss}
      {...(props.detents === undefined ? {} : { detents: props.detents })}
      {...(props.scrim === undefined ? {} : { scrim: props.scrim })}
    >
      <Surface level="base" context="modal">
        <Stack
          gap="item"
          padding={{
            horizontal: groups ? "none" : "screenMargin",
            top,
            bottom: "section",
          }}
        >
          {groups && title !== null ? (
            <Box padding={{ horizontal: "screenMargin" }}>{title}</Box>
          ) : (
            title
          )}
          {props.children}
        </Stack>
      </Surface>
    </SheetFrame>
  );
}
