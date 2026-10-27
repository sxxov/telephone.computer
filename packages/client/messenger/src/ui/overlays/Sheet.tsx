import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { Box } from "../primitives/Box";
import { Stack } from "../primitives/Stack";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";
import {
  SheetFrame,
  SheetRoomContext,
  useSheetRoom,
  type SheetDetent,
} from "./native/sheetFrame";

export { useSheetRoom } from "./native/sheetFrame";

export type SheetProps = {
  open: boolean;
  onDismiss: () => void;
  /** Its heading, drawn on both platforms (R3-34). */
  title?: string;
  /** The heights it rests at, smallest first; `["medium", "large"]` by default. A task to finish takes `["large"]` (ui.md 6.6). */
  detents?: readonly SheetDetent[];
  /**
   * The content is groups of rows (`ListSection`), which keep the screen
   * margins themselves: the sheet adds none at their sides, and its title
   * stays in the margins.
   */
  groups?: boolean;
  children: ReactNode;
};

/**
 * What is inside the sheet: the modal surface, its heading and its content.
 * It is drawn inside the frame, so it reads the room the frame leaves it.
 */
function SheetBody(props: r<SheetProps>) {
  const theme = useTheme();
  // Android's drag handle stands in a 48 dp area of its own above the content; iOS's grabber floats over it.
  const ios = theme.platform === "ios";
  const top = ios ? "section" : "none";
  const groups = props.groups === true;
  // What is left of the frame's room for the content once the title and the padding are taken off (AD1-18).
  const room = useSheetRoom();
  const [titleHeight, setTitleHeight] = useState(0);
  const contentRoom =
    room === null
      ? null
      : Math.max(
          room -
            (ios ? theme.layout.section : 0) -
            titleHeight -
            theme.layout.item -
            theme.layout.section,
          0,
        );
  const title =
    props.title === undefined ? null : (
      // iOS sets a sheet's title in the middle, as the system's sheets do; Android's stays on the leading edge (AD1-29).
      <View
        onLayout={(event) => setTitleHeight(event.nativeEvent.layout.height)}
      >
        <Text textStyle="heading" heading {...(ios ? { align: "center" } : {})}>
          {props.title}
        </Text>
      </View>
    );
  return (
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
        <SheetRoomContext.Provider value={contentRoom}>
          {props.children}
        </SheetRoomContext.Provider>
      </Stack>
    </Surface>
  );
}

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
  return (
    <SheetFrame
      open={props.open}
      onDismiss={props.onDismiss}
      {...(props.detents === undefined ? {} : { detents: props.detents })}
    >
      <SheetBody {...props} />
    </SheetFrame>
  );
}
