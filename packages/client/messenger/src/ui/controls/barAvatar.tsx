import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import { View } from "react-native";
import { Avatar } from "../identity/Avatar";
import { Touchable } from "../primitives/Touchable";
import type { Theme } from "../theme/theme";

/** The person shown in a bar button: their name for the monogram, and what picks its look. */
export type BarPerson = { name: string; seed?: string };

/**
 * A person's avatar as a bar button, in the platform's touch target, round
 * so the press reads as the avatar's own: on iOS the avatar fills the 44 pt
 * circle a glass bar button has, with no glass capsule of its own around it
 * (DR-15); on Android M3's 32 dp top app bar avatar in its 48 dp target.
 */
export function barAvatarButton(
  theme: r<Theme>,
  action: r<{ label: string; person: BarPerson; onPress: () => void }>,
): ReactElement {
  const target = theme.size.hit;
  return (
    <Router.Toolbar.View hidesSharedBackground={theme.platform === "ios"}>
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
            <Avatar
              name={action.person.name}
              size="bar"
              {...(action.person.seed === undefined
                ? {}
                : { seed: action.person.seed })}
            />
          </View>
        </Touchable>
      </View>
    </Router.Toolbar.View>
  );
}
