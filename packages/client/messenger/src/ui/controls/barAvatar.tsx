import { Stack as Router } from "expo-router";
import { useEffect, useRef, type ReactElement } from "react";
import { Animated, View } from "react-native";
import { Avatar } from "../identity/Avatar";
import {
  SurfaceContext,
  plateFill,
  type SurfaceInfo,
} from "../primitives/surfaceContext";
import { Touchable } from "../primitives/Touchable";
import { MOTION_ROLES } from "../theme/motion";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

/** The person shown in a bar button: their name, for the monogram; empty while the account is still being read. */
export type BarPerson = { name: string };

/**
 * What the bar button sits on: iOS's bar is the chat list's plain page (white in light), Android's the page itself, so the
 * plate is the system's grey on iOS's white and a step lighter than Android's page.
 */
function barSurface(theme: r<Theme>): SurfaceInfo {
  return {
    scope: "screen",
    level: "base",
    fill: theme.platform === "ios" ? theme.color.surface.plain : null,
  };
}

/**
 * The bar's avatar: while the person's name is not known (an empty name) it is the empty plate at the avatar's final size,
 * never the person glyph, and when the name arrives the monogram cross-fades in over that plate (UL-73-LAUNCH-4, T13).
 */
function BarAvatar(props: r<{ name: string }>) {
  const theme = useTheme();
  const named = props.name.trim() !== "";
  const shown = useRef(new Animated.Value(named ? 1 : 0)).current;
  useEffect(() => {
    if (!named) {
      shown.setValue(0);
      return;
    }
    Animated.timing(shown, {
      toValue: 1,
      duration: MOTION_ROLES.loading.reveal,
      useNativeDriver: true,
    }).start();
  }, [named, shown]);
  const side = theme.size.avatar.bar;
  const surface = barSurface(theme);
  return (
    <SurfaceContext value={surface}>
      <View style={{ width: side, height: side }}>
        <View
          style={{
            position: "absolute",
            width: side,
            height: side,
            borderRadius: side / 2,
            backgroundColor: plateFill(theme, surface),
          }}
        />
        <Animated.View style={{ opacity: shown }}>
          {named ? <Avatar name={props.name} size="bar" /> : null}
        </Animated.View>
      </View>
    </SurfaceContext>
  );
}

/**
 * A person's avatar as a bar button, in the platform's touch target, round
 * so the press reads as the avatar's own: on iOS the avatar alone, a circle the size of the glass buttons beside it,
 * with no glass behind it (C147: a profile picture is never glass; the system drew a capsule around it); on Android
 * M3's 32 dp top app bar avatar in its 48 dp target.
 */
export function barAvatarButton(
  theme: r<Theme>,
  action: r<{ label: string; person: BarPerson; onPress: () => void }>,
): ReactElement {
  const target = theme.size.hit;
  return (
    <Router.Toolbar.View hidesSharedBackground>
      <View
        style={{
          width: target,
          height: target,
          borderRadius: theme.radius.control,
          overflow: "hidden",
        }}
      >
        <Touchable
          onPress={action.onPress}
          accessibilityLabel={action.label}
          layout={{ flex: "fill" }}
        >
          <View
            style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          >
            <BarAvatar name={action.person.name} />
          </View>
        </Touchable>
      </View>
    </Router.Toolbar.View>
  );
}
