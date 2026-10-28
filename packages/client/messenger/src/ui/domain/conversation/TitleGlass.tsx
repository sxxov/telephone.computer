import {
  GlassEffectContainer,
  HStack,
  Host,
  RNHostView,
} from "@expo/ui/swift-ui";
import { glassEffect, padding } from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { useTheme } from "../../theme/useTheme";

/**
 * The conversation title's glass (C147, as Messages draws its name): the title opens Chat settings, so it is a control, and on
 * iOS every control floating over the page is one system glass capsule drawn by the system through `@expo/ui`, around the
 * title's own view (avatar, name, members) with `leading` and `trailing` room at its ends. The glass answers the touch; the title's own
 * press does the work. Android takes the title as it is.
 */
export function TitleGlass(
  props: r<{ leading: number; trailing: number; children: ReactElement }>,
): ReactElement {
  const theme = useTheme();
  if (theme.platform !== "ios") return props.children;
  return (
    <Host colorScheme={theme.scheme} matchContents>
      <GlassEffectContainer spacing={theme.layout.item}>
        <HStack
          modifiers={[
            padding({ leading: props.leading, trailing: props.trailing }),
            glassEffect({
              glass: { variant: "regular", interactive: true },
              shape: "capsule",
            }),
          ]}
        >
          <RNHostView matchContents>{props.children}</RNHostView>
        </HStack>
      </GlassEffectContainer>
    </Host>
  );
}
