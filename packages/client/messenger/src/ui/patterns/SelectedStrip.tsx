import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { Avatar, type PhotoRead } from "../identity/Avatar";
import { Text } from "../primitives/Text";
import { spaceOf } from "../primitives/layout";
import { PATTERN_ROLES } from "../theme/patterns";
import { pickLabel } from "./pickLabel";
import { useTheme } from "../theme/useTheme";

/** A picked chat or person in the strip. */
export type SelectedItem = {
  key: string;
  name: string;
  photo?: string;
  badge?: SourceNetwork;
  /** A group chat takes the group's shape on Android (ui.md 1.10). */
  kind?: "person" | "group";
};

export type SelectedStripProps = {
  items: readonly SelectedItem[];
  onRemove: (key: string) => void;
  /** What the strip says while nothing is picked; it keeps its height, so nothing under it moves (C137). */
  placeholder?: string;
  /**
   * The photo of a pick by its key, as a hook each pick calls as it draws: the same photo its row draws in the list
   * (a chat has one picture on every screen, AD5-7). Without it a pick draws its item's own `photo`.
   */
  usePhoto?: (key: string) => PhotoRead;
};

/** A strip with no photo reader draws what its items hold. */
function noPhoto(): PhotoRead {
  return {};
}

/** One pick: its avatar with the remove mark (the avatar is the button), its short name under it (`pickLabel`). */
function Pick(
  props: r<{
    item: SelectedItem;
    onRemove?: () => void;
    usePhoto?: SelectedStripProps["usePhoto"];
  }>,
) {
  const theme = useTheme();
  const { item } = props;
  const usePhoto = props.usePhoto ?? noPhoto;
  const read = usePhoto(item.key);
  const photo = read.photo ?? item.photo;
  return (
    <View style={{ alignItems: "center", gap: theme.spacing[1] }}>
      <Avatar
        name={item.name}
        size="strip"
        {...(props.onRemove === undefined ? {} : { onRemove: props.onRemove })}
        {...(photo === undefined ? {} : { photo })}
        {...(read.onPhotoError === undefined
          ? {}
          : { onPhotoError: read.onPhotoError })}
        {...(read.photoPending === true ? { photoPending: true } : {})}
        {...(item.badge === undefined ? {} : { badge: item.badge })}
        {...(item.kind === undefined ? {} : { kind: item.kind })}
      />
      <View {...HIDDEN} style={{ maxWidth: PATTERN_ROLES.stripName }}>
        <Text textStyle="caption" tone="secondary" lines={1} align="center">
          {pickLabel(item.name)}
        </Text>
      </View>
    </View>
  );
}

/**
 * The strip's room while nothing is picked: a pick drawn invisibly, no wider
 * than nothing, beside what the strip says, so the strip is at least as tall
 * as it will be with picks at any text size and nothing under it moves (C137).
 */
export function StripRoom(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const margin = spaceOf(theme, "screenMargin", width) ?? 0;
  return (
    <View style={{ flexDirection: "row", paddingHorizontal: margin }}>
      <View
        {...HIDDEN}
        style={{ width: 0, overflow: "hidden", paddingTop: theme.spacing[1] }}
      >
        <View style={{ opacity: 0 }}>
          <Pick item={{ key: "", name: "Aa" }} />
        </View>
      </View>
      <View style={{ flex: 1, justifyContent: "center" }}>
        {props.children}
      </View>
    </View>
  );
}

/**
 * The picks so far as one row of avatars with their first names, which
 * scrolls sideways on its own and never with the list under it (R3-42);
 * pressing an avatar takes that pick out ("Remove Aisha"). In the screen's
 * margins, with the newest pick at the end.
 */
export function SelectedStrip(props: r<SelectedStripProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const margin = spaceOf(theme, "screenMargin", width) ?? 0;
  if (props.items.length === 0)
    return props.placeholder === undefined ? null : (
      <StripRoom>
        <Text textStyle="supporting" tone="secondary">
          {props.placeholder}
        </Text>
      </StripRoom>
    );
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: margin,
        paddingTop: theme.spacing[1],
        gap: theme.spacing[3],
      }}
    >
      {props.items.map((item: r<SelectedItem>) => (
        <Pick
          key={item.key}
          item={item}
          onRemove={() => props.onRemove(item.key)}
          {...(props.usePhoto === undefined
            ? {}
            : { usePhoto: props.usePhoto })}
        />
      ))}
    </ScrollView>
  );
}
