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
 * so the press reads as the avatar's own: on iOS the avatar sits in the same
 * system glass circle every other bar button has (AD0-87: the bar's two
 * corners were a flat disc and a glass circle); on Android M3's 32 dp top app
 * bar avatar in its 48 dp target.
 */
export function barAvatarButton(
  theme: r<Theme>,
  action: r<{ label: string; person: BarPerson; onPress: () => void }>,
): ReactElement {
  const target = theme.size.hit;
  return (
    <Router.Toolbar.View>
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
