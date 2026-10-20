import { View } from "react-native";
import type { IconName } from "../icons";
import { LIST } from "../theme/expressive";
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
 * 17 pt semibold in the label colour on iOS; on Android M3's list section
 * header, titleSmall in onSurfaceVariant, 24 dp below the group before it and
 * 16 dp in from where it is placed: a screen that places it at its group's
 * edge (inside the 16 dp margin) lines it up with the rows' text (ui.md 1.10).
 * @deprecated Use `ListSection`'s `title`. Kept for the features that import it until their screen card moves them (UL-30).
 */
export function SectionHeader(props: r<SectionHeaderProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View
      style={[
        {
          marginTop: ios ? theme.space.xxl + theme.space.xs : LIST.groupGap,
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
      {/* Android: titleSmall's 14 sp, emphasized, in a role that keeps growing with the font size (tabs stop sooner). */}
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
