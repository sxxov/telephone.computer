import type { GalleryItem } from "@common/contracts/native/gallery";
import { Pressable, View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { dayLabel } from "../../chats/format";
import { fileSizeLine, fileTitle } from "../gallery";

/** The room a row keeps above and below its text, so it is a touch target tall. */
const ROW_PAD = 12;

/**
 * One file of the Docs shelf: its name as the source gave it, then its size
 * and the day it was sent. Files are named, not opened: the app has no viewer
 * for them yet.
 */
export function FileRow(props: r<{ item: GalleryItem; now: number }>) {
  const theme = useTheme();
  const size = fileSizeLine(props.item);
  const day = dayLabel(props.item.event.sentAt, props.now);
  const detail = [size, day].filter(
    (part) => part !== undefined && part !== "",
  );
  return (
    <View
      accessible
      accessibilityLabel={[fileTitle(props.item), ...detail].join(", ")}
      style={{
        paddingVertical: ROW_PAD,
        paddingHorizontal: theme.space.lg,
      }}
    >
      <Text role="body" numberOfLines={2}>
        {fileTitle(props.item)}
      </Text>
      <Text role="caption" color="labelSecondary">
        {detail.join(" · ")}
      </Text>
    </View>
  );
}

/**
 * One message of the Links shelf: its first link, which opens, over the
 * message's own words and the day it was sent.
 */
export function LinkRow(
  props: r<{ item: GalleryItem; now: number; onOpen: (url: string) => void }>,
) {
  const theme = useTheme();
  const link = props.item.links[0];
  const day = dayLabel(props.item.event.sentAt, props.now);
  const words = props.item.event.text.trim();
  const body = (
    <>
      <Text
        role="body"
        color={link === undefined ? "label" : "tint"}
        numberOfLines={1}
      >
        {link ?? words}
      </Text>
      {link !== undefined && words !== "" && (
        <Text role="caption" color="labelSecondary" numberOfLines={2}>
          {words}
        </Text>
      )}
      <Text role="caption" color="labelTertiary">
        {day}
      </Text>
    </>
  );
  const box = { paddingVertical: ROW_PAD, paddingHorizontal: theme.space.lg };
  if (link === undefined) return <View style={box}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${link}, ${day}`}
      onPress={() => props.onOpen(link)}
      style={box}
    >
      {body}
    </Pressable>
  );
}
