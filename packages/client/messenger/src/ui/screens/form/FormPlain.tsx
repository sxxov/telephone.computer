import { Column } from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  padding as composePadding,
} from "@expo/ui/jetpack-compose/modifiers";
import { Section, VStack } from "@expo/ui/swift-ui";
import {
  frame,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  listSectionMargins,
  listSectionSpacing,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { useWindowDimensions, View } from "react-native";
import { GROUP_LABEL } from "../../theme/expressive";
import { screenMargin } from "../../theme/layout";
import { useTheme } from "../../theme/useTheme";
import { FormCustom } from "../../lists/native/FormCustom";

/** The row takes the whole width: the content pads itself. */
const NO_INSETS = { top: 0, leading: 0, bottom: 0, trailing: 0 } as const;

/**
 * iOS: a list row is never shorter than the system's minimum row height, and
 * centres shorter content in it. The block under the large title hangs from
 * its top instead, so a page whose first block is only its step progress
 * starts it where every other page does (AD0-63): the block's frame takes
 * the row's whole height and puts its content at the top.
 */
const TOP = frame({
  maxHeight: Number.MAX_SAFE_INTEGER,
  alignment: "topLeading",
});

/**
 * Plain content in a native form: a block with no card and no separator, such
 * as the words and the picture at the top of a first-run page, or a note
 * between sections. It scrolls with the rows. On iOS it is a section whose row
 * has no card, as the system's own forms carry an introduction; on Android the
 * list hosts it straight. The content is a React Native view, which the form
 * hosts at its own width and the height it needs. A screen reader reaches it
 * in its place among the rows.
 *
 * iOS: the words line up with the rows' text and the section footers, or,
 * `flush`, with the large title and the cards' edge (a first-run page's own
 * words, its subtitle and its note). `lead` is the block under the large
 * title, flush and just under the bar rather than a section's gap below it.
 */
export function FormPlain(
  props: r<{
    children: ReactElement;
    lead?: boolean;
    flush?: boolean;
    /**
     * iOS: no gap of the form's own between this block and the section after it, for a lead that ends in the step
     * progress: the section's own top room and 2 pt are the whole gap from the bar to the first block, as far
     * as the other steps' first blocks are (AD2-13).
     */
    tight?: boolean;
  }>,
) {
  const { platform, layout, spacing } = useTheme();
  const { width } = useWindowDimensions();
  const lead = props.lead === true;
  const flush = lead || props.flush === true;
  const ios = platform === "ios";
  // iOS: a flush block spans the whole width (its section has no side margins)
  // and pads itself to the large title's margin; another block pads to the
  // rows' text inside the form's margins. Android's list already pads its sides.
  const padding = !ios
    ? 0
    : flush
      ? screenMargin(layout.screenMargins, width).list
      : spacing[4];
  const content = (
    <FormCustom bare full={flush}>
      <View style={{ paddingHorizontal: padding }}>{props.children}</View>
    </FormCustom>
  );
  // Android: a block has the gap a group has above it (M3 Expressive's 24 dp between groups), so a callout or a
  // card after a group or another block is never 2 dp under it (AD0-109); the block at the top has none.
  if (!ios)
    return (
      <Column
        modifiers={[
          fillMaxWidth(),
          ...(lead ? [] : [composePadding(0, GROUP_LABEL.top, 0, 0)]),
        ]}
      >
        {content}
      </Column>
    );
  return (
    <Section
      modifiers={[
        ...(flush
          ? [listSectionMargins({ edges: "horizontal", length: 0 })]
          : []),
        ...(lead ? [listSectionMargins({ edges: "top", length: 0 })] : []),
        ...(props.tight === true ? [listSectionSpacing(spacing[0.5])] : []),
      ]}
    >
      <VStack
        modifiers={[
          listRowBackground("clear"),
          listRowSeparator("hidden"),
          listRowInsets(NO_INSETS),
          ...(lead ? [TOP] : []),
        ]}
      >
        {content}
      </VStack>
    </Section>
  );
}
