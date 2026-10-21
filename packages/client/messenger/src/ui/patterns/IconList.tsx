import { View } from "react-native";
import type { IconName } from "../icons";
import { HeroIcon } from "../identity/HeroIcon";
import { IconTile } from "../identity/IconTile";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";

/** One point with its glyph, and a line that says more under it. */
type IconListItem = { icon: IconName; text: string; detail?: string };

export type IconListProps = {
  items: readonly IconListItem[];
  /**
   * `row` (the default): the glyph as a row's leading symbol. `hero`: the
   * benefits that are a page's point (a new Space's welcome), each glyph a
   * `HeroIcon` in the hero shape on both platforms (R3-40, ui.md 1.10).
   */
  size?: "row" | "hero";
};

/**
 * Benefits or facts, each with its glyph (the welcome pages, the summary of
 * the first run, a plan's highlights): the glyph as a row's leading symbol
 * (a tile on Android, the bare symbol in its fixed column on iOS) beside the
 * words in the body style, and any detail under them in the secondary tone.
 * One point is one element to a screen reader; the glyph is decoration.
 */
export function IconList(props: r<IconListProps>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.spacing[4] }}>
      {props.items.map((item: r<IconListItem>) => (
        <View
          key={item.text}
          accessible
          accessibilityLabel={
            item.detail === undefined
              ? item.text
              : `${item.text}, ${item.detail}`
          }
          style={{
            flexDirection: "row",
            alignItems: item.detail === undefined ? "center" : "flex-start",
            gap: theme.layout.rowLeadingGap,
          }}
        >
          {props.size === "hero" ? (
            <HeroIcon icon={item.icon} tone="neutral" />
          ) : (
            <IconTile icon={item.icon} size="row" />
          )}
          <View style={{ flex: 1, minWidth: 0, gap: theme.spacing[0.5] }}>
            <Text textStyle="body">{item.text}</Text>
            {item.detail === undefined ? null : (
              <Text textStyle="supporting" tone="secondary">
                {item.detail}
              </Text>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}
