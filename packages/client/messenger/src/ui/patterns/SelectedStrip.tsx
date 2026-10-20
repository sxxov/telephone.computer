import type { SourceNetwork } from "@common/contracts/source";
import { ScrollView } from "react-native";
import { Avatar } from "../identity/Avatar";
import { Stack } from "../primitives/Stack";

/** A picked chat or person in the strip. */
export type SelectedItem = {
  key: string;
  name: string;
  seed?: string;
  photo?: string;
  badge?: SourceNetwork;
};

export type SelectedStripProps = {
  items: readonly SelectedItem[];
  onRemove: (key: string) => void;
};

/** The picked items, pinned above a list, each removable. Stub: removable avatars in a row; UL-17 adds their names. */
export function SelectedStrip(props: r<SelectedStripProps>) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <Stack
        direction="horizontal"
        gap="item"
        padding={{ horizontal: "screenMargin" }}
      >
        {props.items.map((item: r<SelectedItem>) => (
          <Avatar
            key={item.key}
            name={item.name}
            size="strip"
            onRemove={() => props.onRemove(item.key)}
            {...(item.seed === undefined ? {} : { seed: item.seed })}
            {...(item.photo === undefined ? {} : { photo: item.photo })}
            {...(item.badge === undefined ? {} : { badge: item.badge })}
          />
        ))}
      </Stack>
    </ScrollView>
  );
}
