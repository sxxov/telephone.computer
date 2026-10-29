import { GlassEffectContainer, HStack, Host, Spacer } from "@expo/ui/swift-ui";
import { frame, glassEffect } from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../../theme/useTheme";

/** A flexible frame that takes whatever room the host offers: a finite stand-in for SwiftUI's `.infinity`. */
const ALL_ROOM = 10_000;

/**
 * The conversation title's glass (C147, as Messages draws its name): the title opens Chat settings, so it is a control, and on
 * iOS every control floating over the page is one system glass capsule drawn by the system through `@expo/ui`, behind the
 * title's own view (avatar, name, members) with `leading` and `trailing` room at its ends. The title's view is React Native's and
 * lays itself out in the first pass, and the capsule fills whatever size that gives: the chip is its final size from its first frame,
 * where a glass host that measured its React Native content came up as wide as the bar offered and then shrank to the title as the
 * bar slid in (C150: nothing jumps on entering a chat). The title's own press does the work. Android takes the title as it is.
 */
export function TitleGlass(
  props: r<{ leading: number; trailing: number; children: ReactElement }>,
): ReactElement {
  const theme = useTheme();
  if (theme.platform !== "ios") return props.children;
  return (
    <View style={{ paddingLeft: props.leading, paddingRight: props.trailing }}>
      <Host
        colorScheme={theme.scheme}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      >
        <GlassEffectContainer spacing={theme.layout.item}>
          <HStack
            modifiers={[
              frame({ maxWidth: ALL_ROOM, maxHeight: ALL_ROOM }),
              glassEffect({
                glass: { variant: "regular", interactive: true },
                shape: "capsule",
              }),
            ]}
          >
            <Spacer />
          </HStack>
        </GlassEffectContainer>
      </Host>
      {props.children}
    </View>
  );
}
