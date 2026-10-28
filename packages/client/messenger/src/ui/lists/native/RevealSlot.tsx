import { Box, RNHostView as ComposeHost } from "@expo/ui/jetpack-compose";
import { Overlay, RNHostView as SwiftHost } from "@expo/ui/swift-ui";
import type { ReactElement } from "react";
import { View, useWindowDimensions } from "react-native";
import { useTheme } from "../../theme/useTheme";

/**
 * A native row's slot in its group, with its hosted skeleton over it while it
 * gives way (OWN-6, T13). The slot is one native container that never changes
 * shape, so the row inside it can be replaced (the placeholder row by the real
 * one) while the skeleton, a React Native view hosted over the row's own box,
 * stays mounted and keeps drawing: no frame shows the real row before its first
 * draw, or none at all. The skeleton is laid over the row, not beside it, so it
 * never adds to the row's height. `cover` is null once the reveal is over.
 *
 * iOS: SwiftUI's `overlay` on the row (the row's own modifiers, the raised
 * fill and the separator, stay on the row), the skeleton given the row's size.
 * Android: a `Box` holding the row and the skeleton in one place; Compose does
 * not hand a hosted view the size of its Box's other child (`matchParentSize`
 * reaches only the views that read a Box's scope, and a host does not), so the
 * skeleton is laid out at the row's own height, from its parts, and the Box is
 * the taller of the two.
 */
export function RevealSlot(
  props: r<{ cover: ReactElement | null; children: ReactElement }>,
) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  if (theme.platform === "ios")
    return (
      <Overlay alignment="topLeading">
        {props.children}
        {props.cover === null ? null : (
          <Overlay.Content>
            <SwiftHost>
              <View style={{ flex: 1 }}>{props.cover}</View>
            </SwiftHost>
          </Overlay.Content>
        )}
      </Overlay>
    );
  return (
    <Box contentAlignment="center">
      {props.children}
      {props.cover === null ? null : (
        <ComposeHost matchContents={{ vertical: true }}>
          <View style={{ width: width - 2 * theme.spacing[4] }}>
            {props.cover}
          </View>
        </ComposeHost>
      )}
    </Box>
  );
}
