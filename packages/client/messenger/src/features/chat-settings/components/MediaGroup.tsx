import type { ReactNode } from "react";
import { View } from "react-native";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { useTheme } from "../../../ui/theme/useTheme";
import { Block } from "./Block";

export type MediaGroupProps = {
  /** How many photos, videos, links and files the chat has, as the row's value. */
  value: string;
  /** The newest photos and videos as tiles; nothing when the chat has none. */
  strip: ReactNode;
  /** Opens the gallery. */
  onOpen: () => void;
};

/**
 * The chat's media, links and docs (ui.md 3.5): the row that opens the
 * gallery, under a strip of the newest photos. The settings screen shows it
 * only when the chat has some.
 */
export function MediaGroup(props: r<MediaGroupProps>) {
  const theme = useTheme();
  return (
    <Block>
      {props.strip !== null && (
        <View
          style={{
            flexDirection: "row",
            gap: theme.space.sm,
            marginBottom: theme.space.sm,
          }}
        >
          {props.strip}
        </View>
      )}
      <ListGroup inset="icon">
        <ListRow
          title="Media, links and docs"
          value={props.value}
          chevron
          leading={<IconTile icon="photos" tone={{ kind: 3 }} />}
          onPress={props.onOpen}
        />
      </ListGroup>
    </Block>
  );
}
