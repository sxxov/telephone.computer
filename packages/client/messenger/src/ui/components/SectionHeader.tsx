import { View } from "react-native";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { Text } from "./Text";

/** The glyph before a header's title. */
const HEADER_ICON = 18;

export type SectionHeaderProps = {
  title: string;
  /** A tint glyph before the title, such as the memory sparkle. */
  icon?: IconName;
  layout?: Layout | undefined;
};

/**
 * A section's title above its list, in sentence case (never small capitals):
 * 17 pt semibold in the label colour on iOS, Material's medium subheader on
 * Android.
 */
export function SectionHeader(props: r<SectionHeaderProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View
      style={[
        {
          marginTop: theme.space.xxl + theme.space.xs,
          marginBottom: theme.space.sm,
          paddingHorizontal: ios ? theme.space.xs : theme.space.lg,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm - 2,
        },
        props.layout,
      ]}
    >
      {props.icon !== undefined && (
        <Icon name={props.icon} size={HEADER_ICON} color="primary" />
      )}
      <Text
        role={ios ? "headline" : "callout"}
        strong={!ios}
        color={ios ? "foreground" : "mutedForeground"}
        header
      >
        {props.title}
      </Text>
    </View>
  );
}
