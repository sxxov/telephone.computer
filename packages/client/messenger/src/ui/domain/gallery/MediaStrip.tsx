import { Children, isValidElement, type ReactNode } from "react";
import { View } from "react-native";
import { FormCustom } from "../../lists/native/FormCustom";
import { PATTERN_ROLES } from "../../theme/patterns";
import { useTheme } from "../../theme/useTheme";

export type MediaStripProps = {
  /** The newest photos and videos, each a `MediaTile` (or a feature's component that draws one). */
  children: ReactNode;
};

/**
 * The newest media of a chat as a row of a `FormSection` (ui.md 3.5): four
 * equal square slots across the group's width, an empty one for each photo
 * the chat lacks, so the tiles keep their size. The group hosts it.
 */
export function MediaStrip(props: r<MediaStripProps>) {
  const theme = useTheme();
  const tiles = Children.toArray(props.children);
  const empty = Math.max(0, PATTERN_ROLES.mediaStripSlots - tiles.length);
  return (
    <FormCustom>
      <View
        style={{
          flexDirection: "row",
          gap: theme.spacing[2],
          paddingVertical: theme.spacing[2],
        }}
      >
        {tiles.map((tile: r<ReactNode>, index: number) => (
          <View
            key={
              isValidElement(tile) && tile.key !== null
                ? tile.key
                : `tile-${String(index)}`
            }
            style={{ flex: 1 }}
          >
            {tile}
          </View>
        ))}
        {Array.from({ length: empty }, (_: unknown, slot: number) => (
          <View key={`empty-${String(slot)}`} style={{ flex: 1 }} />
        ))}
      </View>
    </FormCustom>
  );
}
