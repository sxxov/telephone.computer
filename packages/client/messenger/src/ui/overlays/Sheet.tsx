import type { ReactNode } from "react";
import { BottomSheet } from "../components/Sheet";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

/** A height a sheet rests at: as tall as its content, half the screen, or nearly all of it. */
type SheetDetent = "fit" | "medium" | "large";

export type SheetProps = {
  open: boolean;
  onDismiss: () => void;
  /** Its heading, drawn on both platforms (R3-24). */
  title?: string;
  /** The heights it rests at, smallest first; `["medium", "large"]` by default. */
  detents?: readonly SheetDetent[];
  /** `modal` (the default) dims what is behind it (§0 R-9); `none` leaves it usable, as the reply sheet's half height does. */
  scrim?: "modal" | "none";
  children: ReactNode;
};

/**
 * A sheet over the screen, on the modal surface. Stub: today's bottom sheet
 * with its title above the content; UL-14 draws detents, the scrim and the
 * modal surface context.
 */
export function Sheet(props: r<SheetProps>) {
  return (
    <BottomSheet open={props.open} onDismiss={props.onDismiss}>
      <Stack gap="item" padding="item">
        {props.title === undefined ? null : (
          <Text textStyle="heading" heading>
            {props.title}
          </Text>
        )}
        {props.children}
      </Stack>
    </BottomSheet>
  );
}
