import { Box, Host as ComposeHost } from "@expo/ui/jetpack-compose";
import {
  clickable,
  defaultMinSize,
  fillMaxSize,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import { Host as SwiftHost } from "@expo/ui/swift-ui";
import type { ReactElement } from "react";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./placement";

type Matched = boolean | { vertical?: boolean; horizontal?: boolean };

export type NativeHostProps = {
  /** Where the host sits; a screen places a control and never restyles it. */
  layout?: Layout | undefined;
  /** The host's own size, in points or dp; a side left out follows the parent (or the content, when matched). */
  size?: { width?: number; height?: number };
  /**
   * Android: the host is at least this tall (the 48 dp touch area) and grows
   * with its content, so large text is never clipped; the control sits in the
   * middle of it. No height is fixed around the text.
   */
  minHeight?: number;
  /** The host takes its size from the native content on these sides. */
  matchContents?: Matched;
  /**
   * Android: a tap on the host's empty margin presses the control too, for a
   * control that is drawn under the 48 dp minimum and cannot grow to it. The
   * margin is one TalkBack node with the control's `label`. Material's own
   * buttons, icon buttons and checkboxes grow their touch target to 48 dp
   * themselves, so they need none; the host's `minHeight` keeps that target
   * inside the view. iOS controls take their margin in SwiftUI (`iosHitArea`).
   */
  margin?: { label: string; onPress: () => void } | undefined;
  children: ReactElement;
};

/** `matchContents` with the vertical side added: a host with a minimum height takes its height from its content. */
function growing(matched: r<Matched> | undefined): Matched {
  const sides =
    typeof matched === "object"
      ? matched
      : matched === true
        ? { vertical: true, horizontal: true }
        : {};
  return { ...sides, vertical: true };
}

/**
 * The view a native control draws in: a SwiftUI host on iOS, a Jetpack Compose
 * host on Android, in the system appearance. iOS sets no tint, so a control
 * with no colour of its own keeps the system's (a switch stays green, C135);
 * the controls that carry the app's accent name it themselves. Android seeds
 * its Material 3 palette from the neutral accent, which the patched `@expo/ui`
 * makes monochrome, so it follows neither the wallpaper nor a hue. Every `@expo/ui` control needs one, and each host is a native
 * view of its own, so a screen holds a few of them (a button, a switch), never
 * one per list row where a row can be drawn without one (a selection mark on
 * iOS).
 *
 * Compose places its content at the top start of the host; on Android the
 * content is centred in the host so a control shorter than its touch area sits
 * in the middle of it.
 */
export function NativeHost(props: r<NativeHostProps>) {
  const theme = useTheme();
  const { minHeight } = props;
  const style = [
    props.layout,
    props.size,
    ...(minHeight === undefined ? [] : [{ minHeight }]),
  ];
  if (theme.platform === "ios")
    return (
      <SwiftHost
        colorScheme={theme.scheme}
        {...(props.matchContents === undefined
          ? {}
          : { matchContents: props.matchContents })}
        style={style}
      >
        {props.children}
      </SwiftHost>
    );
  const matched =
    minHeight === undefined
      ? props.matchContents
      : growing(props.matchContents);
  return (
    <ComposeHost
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      {...(matched === undefined ? {} : { matchContents: matched })}
      style={style}
    >
      <Box
        contentAlignment="center"
        modifiers={[
          minHeight === undefined
            ? fillMaxSize()
            : defaultMinSize({ minHeight }),
          ...(props.margin === undefined
            ? []
            : [
                semantics({ contentDescription: props.margin.label }),
                clickable(props.margin.onPress, { indication: false }),
              ]),
        ]}
      >
        {props.children}
      </Box>
    </ComposeHost>
  );
}
