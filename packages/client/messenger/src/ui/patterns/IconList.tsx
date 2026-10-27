import { View } from "react-native";
import type { IconName } from "../icons";
import { HeroIcon } from "../identity/HeroIcon";
import { IconTile } from "../identity/IconTile";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";
import { tieEnd } from "../../lib/tie";
import { FirstLine } from "./parts/firstLine";

/** One point with its glyph, and a line that says more under it. */
type IconListItem = { icon: IconName; text: string; detail?: string };

export type IconListProps = {
  items: readonly IconListItem[];
  /**
   * `row` (the default): the glyph as a row's leading symbol. `hero`: the
   * benefits that are a page's point (a new Space's welcome), each glyph a
   * `HeroIcon` in the platform's hero shape (R3-40, AD0-34).
   */
  size?: "row" | "hero";
};

/**
 * The point's glyph. A hero centres on the point's words. A row's symbol
 * lines up with the first line (AD0-95), as Callout and BulletList put theirs:
 * on iOS the bare symbol is centred on a strut one body line tall; on Android
 * it is the 40 dp circle at the top, the words centred on it while they fit
 * one line (Material's list item).
 */
function Glyph(props: r<{ icon: IconName; size: "row" | "hero" }>) {
  const theme = useTheme();
  if (props.size === "hero") return <HeroIcon icon={props.icon} />;
  const tile = <IconTile icon={props.icon} size="row" />;
  if (theme.platform === "android") return tile;
  return <FirstLine textStyle="body">{tile}</FirstLine>;
}

/**
 * Benefits or facts, each with its glyph (the welcome pages, the summary of
 * the first run, a plan's highlights): the glyph as a row's leading symbol
 * (a tile on Android, the bare symbol in its fixed column on iOS) beside the
 * words in the body style, and any detail under them in the secondary tone.
 * One point is one element to a screen reader; the glyph is decoration.
 * Its words keep their last two together, so no point ends on a lone word.
 */
export function IconList(props: r<IconListProps>) {
  const theme = useTheme();
  const size = props.size ?? "row";
  const hero = size === "hero";
  const circled = !hero && theme.platform === "android";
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
            alignItems: hero ? "center" : "flex-start",
            gap: theme.layout.rowLeadingGap,
          }}
        >
          <Glyph icon={item.icon} size={size} />
          <View
            style={{
              flex: 1,
              minWidth: 0,
              gap: theme.spacing[0.5],
              ...(circled
                ? { minHeight: theme.size.tile.row, justifyContent: "center" }
                : {}),
            }}
          >
            {/* The last two words are tied, so a wrapped point never leaves one word alone on its last line (AD1-10). */}
            <Text textStyle="body">{tieEnd(item.text)}</Text>
            {item.detail === undefined ? null : (
              <Text textStyle="supporting" tone="secondary">
                {tieEnd(item.detail)}
              </Text>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}
