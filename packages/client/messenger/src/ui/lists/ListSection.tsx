import type { ReactNode } from "react";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

export type ListSectionProps = {
  title?: string;
  /** A note under the group. */
  footer?: string;
  /** Its `Row`s. */
  children: ReactNode;
};

/**
 * A group of virtualised rows under a title, with the look `FormSection`
 * has. Stub: a title, the rows and the note; UL-12 draws the one segment model.
 */
export function ListSection(props: r<ListSectionProps>) {
  return (
    <Stack gap="item">
      {props.title === undefined ? null : (
        <Text textStyle="sectionHeader" heading>
          {props.title}
        </Text>
      )}
      {props.children}
      {props.footer === undefined ? null : (
        <Text textStyle="caption" tone="secondary">
          {props.footer}
        </Text>
      )}
    </Stack>
  );
}
