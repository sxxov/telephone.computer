import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import { View } from "react-native";
import { Avatar } from "../identity/Avatar";
import { Touchable } from "../primitives/Touchable";
import type { Theme } from "../theme/theme";

/** The person shown in a bar button: their name, for the monogram. */
export type BarPerson = { name: string };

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
            <Avatar name={action.person.name} size="bar" />
          </View>
        </Touchable>
      </View>
    </Router.Toolbar.View>
  );
}
