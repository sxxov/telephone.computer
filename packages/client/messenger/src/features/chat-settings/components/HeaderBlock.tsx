import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { Section, VStack } from "@expo/ui/swift-ui";
import {
  listRowBackground,
  listRowInsets,
  listRowSeparator,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { useTheme } from "../../../ui/theme/useTheme";
import { FormCustom } from "../../groups/components/form/FormCustom";

/** The block takes the whole width of the row: the content centres itself. */
const NO_INSETS = { top: 0, leading: 0, bottom: 0, trailing: 0 } as const;

/**
 * The block at the top of a native form that is not rows of data: the chat's
 * avatar and name, then its actions. It scrolls with the list. On iOS it is a
 * section whose rows have no card and no separator, as the system's own contact
 * cards sit on the grouped background; on Android the two are hosted straight
 * in the list. The avatar block is a React Native view (the avatar is one),
 * which the form hosts at its own width and the height it needs; the
 * `actions` are native form content and sit in the form itself, so no native
 * control is hosted inside a hosted view.
 */
export function HeaderBlock(
  props: r<{ children: ReactElement; actions: ReactElement }>,
) {
  if (useTheme().platform === "android")
    return (
      <>
        <Column modifiers={[fillMaxWidth()]}>
          <FormCustom>{props.children}</FormCustom>
        </Column>
        {props.actions}
      </>
    );
  return (
    <Section>
      <VStack
        modifiers={[
          listRowBackground("clear"),
          listRowSeparator("hidden"),
          listRowInsets(NO_INSETS),
        ]}
      >
        <FormCustom>{props.children}</FormCustom>
      </VStack>
      {props.actions}
    </Section>
  );
}
