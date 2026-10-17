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
 * The block at the top of a native form that is not rows: the chat's avatar,
 * name and actions. It scrolls with the list. On iOS it is a section whose one
 * row has no card and no separator, as the system's own contact cards sit on
 * the grouped background; on Android it is hosted straight in the list. The
 * content is a React Native view (an avatar and native buttons), which the
 * form hosts at its own width and the height it needs.
 */
export function HeaderBlock(props: r<{ children: ReactElement }>) {
  if (useTheme().platform === "android")
    return (
      <Column modifiers={[fillMaxWidth()]}>
        <FormCustom>{props.children}</FormCustom>
      </Column>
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
    </Section>
  );
}
