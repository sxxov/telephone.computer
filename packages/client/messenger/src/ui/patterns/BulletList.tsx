import { View } from "react-native";
import { Icon } from "../primitives/Icon";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";

export type BulletListProps = {
  items: readonly string[];
  /**
   * The checks sit centred in a row's leading column (the glyph column of a
   * plan's card), so every point's words start on the edge of the title
   * beside that glyph: a card has two edges, not three (AD0-36).
   */
  inColumn?: boolean;
};

/**
 * A short list of points, a plan's features: each a check at the inline size
 * beside its words in the supporting style, lined up with the first line.
 * Each point is one element to a screen reader; the check is decoration.
 */
export function BulletList(props: r<BulletListProps>) {
  const theme = useTheme();
  const column = props.inColumn === true;
  return (
    <View style={{ gap: theme.spacing[1.5] }}>
      {props.items.map((item: string) => (
        <View
          key={item}
          accessible
          accessibilityLabel={item}
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            gap: column ? theme.layout.rowLeadingGap : theme.spacing[2],
          }}
        >
          <View
            style={
              column
                ? { width: theme.size.tile.row, alignItems: "center" }
                : undefined
            }
          >
            <Icon name="check" size="supporting" tone="secondary" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text textStyle="supporting">{item}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}
