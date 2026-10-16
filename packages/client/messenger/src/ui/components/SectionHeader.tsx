import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { Text } from "./Text";

export type SectionHeaderProps = {
  title: string;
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
        },
        props.layout,
      ]}
    >
      <Text
        role={ios ? "headline" : "callout"}
        strong={!ios}
        color={ios ? "label" : "labelSecondary"}
        header
      >
        {props.title}
      </Text>
    </View>
  );
}
