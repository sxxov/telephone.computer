import type { IconName } from "../icons";
import { IconTile } from "../identity/IconTile";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

/** One point with its glyph. */
type IconListItem = { icon: IconName; text: string };

export type IconListProps = { items: readonly IconListItem[] };

/** Benefits or features, each with a glyph. Stub: tiles beside their lines; UL-17 owns it. */
export function IconList(props: r<IconListProps>) {
  return (
    <Stack gap="item">
      {props.items.map((item: r<IconListItem>) => (
        <Stack key={item.text} direction="horizontal" gap="item" align="center">
          <IconTile icon={item.icon} size="row" />
          <Text textStyle="body" layout={{ flex: "fill" }}>
            {item.text}
          </Text>
        </Stack>
      ))}
    </Stack>
  );
}
