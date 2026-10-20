import type { ReactNode } from "react";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

export type SheetScreenProps = {
  /** Its heading, drawn on both platforms (R3-24). */
  title: string;
  children: ReactNode;
  action?: ActionAreaProps;
};

/**
 * A route shown as a sheet, on the modal surface, with its insets and bottom
 * action. Stub: the title over the content; UL-16 puts the title in the
 * sheet's bar and owns the surface context.
 */
export function SheetScreen(props: r<SheetScreenProps>) {
  return (
    <>
      <Stack gap="item" padding={{ horizontal: "screenMargin" }}>
        <Text textStyle="heading" heading>
          {props.title}
        </Text>
        {props.children}
      </Stack>
      {props.action === undefined ? null : <ActionArea {...props.action} />}
    </>
  );
}
