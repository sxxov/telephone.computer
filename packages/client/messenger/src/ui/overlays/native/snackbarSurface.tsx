import {
  Host,
  Snackbar as ComposeSnackbar,
  SnackbarHost as ComposeSnackbarHost,
  type SnackbarHostRef,
} from "@expo/ui/jetpack-compose";
import { useState, type Ref } from "react";
import { View } from "react-native";
import { NOTICE } from "../../theme/notice";
import { useTheme } from "../../theme/useTheme";

/**
 * Material 3's snackbar host on the inverse surface (neutral grey, never the
 * primary fill of the buttons beside it), the action in M3's inverse primary:
 * the one Compose view behind Android's overlay snackbar and the standing one
 * in the dock. The native view keeps M3's own 12 dp around the notice and draws
 * its shadow in it, so the host is wider and taller than the notice by that room
 * and cropped to it (`NOTICE.android.ring`): the notice stands exactly on the
 * width it is given and no shadow is seen (T6, T17). The crop is as tall as the
 * notice, and 0 while none is up. `onReady` is the host's first layout: it binds
 * `showSnackbar` only once Compose has composed it, so asking before that fails
 * with "No handler registered" (UL-04). `over` stands the crop over the page at those edges; without it the crop is in the flow.
 */
export function SnackbarSurface(
  props: r<{
    hostRef: Ref<SnackbarHostRef>;
    onReady: () => void;
    over?: { left: number; right: number; bottom: number };
  }>,
) {
  const theme = useTheme();
  const { color } = theme;
  const { ring } = NOTICE.android;
  // The Compose content's height, M3's room included: 0 while no snackbar is up.
  const [content, setContent] = useState(0);
  return (
    <View
      pointerEvents="box-none"
      style={[
        props.over === undefined
          ? undefined
          : {
              position: "absolute",
              left: props.over.left,
              right: props.over.right,
              bottom: props.over.bottom,
            },
        { height: Math.max(0, content - 2 * ring), overflow: "hidden" },
      ]}
    >
      <Host
        colorScheme={theme.scheme}
        seedColor={theme.seed}
        matchContents={{ vertical: true }}
        onLayoutContent={(event) => {
          setContent(event.nativeEvent.height);
          props.onReady();
        }}
        pointerEvents="box-none"
        style={{ position: "absolute", left: -ring, right: -ring, top: -ring }}
      >
        <ComposeSnackbarHost ref={props.hostRef}>
          <ComposeSnackbar
            containerColor={color.inverse.surface}
            contentColor={color.inverse.onSurface}
            actionContentColor={color.inverse.action}
            dismissActionContentColor={color.inverse.onSurface}
          />
        </ComposeSnackbarHost>
      </Host>
    </View>
  );
}
