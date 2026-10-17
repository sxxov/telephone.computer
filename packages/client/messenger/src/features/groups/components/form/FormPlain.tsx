import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { Section, VStack } from "@expo/ui/swift-ui";
import {
  listRowBackground,
  listRowInsets,
  listRowSeparator,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { View } from "react-native";
import { useTheme } from "../../../../ui/theme/useTheme";
import { FormCustom } from "./FormCustom";

/** The row takes the whole width: the content pads itself. */
const NO_INSETS = { top: 0, leading: 0, bottom: 0, trailing: 0 } as const;

/**
 * Plain content in a native form: a block with no card and no separator, such
 * as the words and the picture at the top of a first-run page, or a note
 * between sections. It scrolls with the rows. On iOS it is a section whose row
 * has no card, as the system's own forms carry an introduction; on Android the
 * list hosts it straight. The content is a React Native view, which the form
 * hosts at its own width and the height it needs. A screen reader reaches it
 * in its place among the rows.
 */
export function FormPlain(props: r<{ children: ReactElement }>) {
  const { platform, space } = useTheme();
  const content = (
    <FormCustom>
      {/* iOS rows have no inset here; Android's list already pads its sides. */}
      <View style={{ paddingHorizontal: platform === "ios" ? space.lg : 0 }}>
        {props.children}
      </View>
    </FormCustom>
  );
  if (platform === "android")
    return <Column modifiers={[fillMaxWidth()]}>{content}</Column>;
  return (
    <Section>
      <VStack
        modifiers={[
          listRowBackground("clear"),
          listRowSeparator("hidden"),
          listRowInsets(NO_INSETS),
        ]}
      >
        {content}
      </VStack>
    </Section>
  );
}
