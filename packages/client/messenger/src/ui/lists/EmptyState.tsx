import { View } from "react-native";
import { Button } from "../controls/Button";
import { Spinner } from "../feedback/Spinner";
import type { IconName } from "../icons";
import { HeroIcon } from "../identity/HeroIcon";
import { Text } from "../primitives/Text";
import type { Action } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";

export type EmptyStateProps = {
  /** `empty` (the default): nothing here yet; `loading`: the first read; `failed`: it could not be read. */
  state?: "empty" | "loading" | "failed";
  icon?: IconName;
  title: string;
  body?: string;
  /** What to do about it: start something, or try again. */
  action?: Action;
};

/** The symbol a failed read shows when the screen names none: a bare "!", as the hero's shape is its circle (AD0-35). */
const FAILED_ICON: IconName = "alert";

/**
 * A whole page's or list's "nothing here", centred in the room it is given:
 * the hero icon (the quiet hero, which shows on the page tone), the title
 * (Heading, the same role on both platforms), the body (Body, secondary) and
 * one action. `empty` invites the person to start something, so its action is
 * the prominent one; `failed` shows a bare "!" in the hero unless the screen
 * names another, and its action (try again) is a secondary button; `loading`
 * is the large spinner with the title as its words. One line of a list's end
 * is a `ListStatus`.
 */
export function EmptyState(props: r<EmptyStateProps>) {
  const theme = useTheme();
  const state = props.state ?? "empty";
  if (state === "loading")
    return (
      <View
        style={{
          flexGrow: 1,
          alignItems: "center",
          justifyContent: "center",
          padding: theme.layout.section,
        }}
      >
        <Spinner size="large" label={props.title} />
      </View>
    );
  const icon = props.icon ?? (state === "failed" ? FAILED_ICON : undefined);
  const { action } = props;
  return (
    <View
      accessibilityLiveRegion={state === "failed" ? "polite" : "none"}
      style={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: theme.layout.item,
        padding: theme.layout.section,
      }}
    >
      {icon === undefined ? null : <HeroIcon icon={icon} />}
      <Text textStyle="heading" align="center" heading>
        {props.title}
      </Text>
      {props.body === undefined ? null : (
        <Text textStyle="body" tone="secondary" align="center">
          {props.body}
        </Text>
      )}
      {action === undefined ? null : (
        <View style={{ marginTop: theme.layout.item }}>
          <Button
            label={action.label}
            onPress={action.onPress}
            emphasis={state === "failed" ? "secondary" : "primary"}
            {...(action.icon === undefined ? {} : { icon: action.icon })}
            {...(action.accessibilityLabel === undefined
              ? {}
              : { accessibilityLabel: action.accessibilityLabel })}
            {...(action.disabled === undefined
              ? {}
              : { disabled: action.disabled })}
            {...(action.busy === undefined ? {} : { busy: action.busy })}
          />
        </View>
      )}
    </View>
  );
}
