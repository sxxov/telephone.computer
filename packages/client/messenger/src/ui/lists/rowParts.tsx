import type { SurfaceInfo } from "../primitives/surfaceContext";
import type { ReactElement } from "react";
import { View } from "react-native";
import { Button } from "../controls/Button";
import { Switch } from "../controls/Switch";
import { Avatar, type AvatarSize } from "../identity/Avatar";
import { Badge } from "../identity/Badge";
import { BrandLogo } from "../identity/BrandLogo";
import { IconTile } from "../identity/IconTile";
import { SpaceIcon } from "../identity/SpaceIcon";
import { Icon } from "../primitives/Icon";
import { Text } from "../primitives/Text";
import type { Theme } from "../theme/theme";
import type { RowLeading, RowTrailing } from "./RowContent";

/** A tile that leads a row: in a column of avatars a disc of the avatar's size, so the column holds one size of disc. */
function tileLeading(
  leading: r<Extract<RowLeading, { kind: "tile" }>>,
  wide: boolean,
): ReactElement {
  return (
    <IconTile
      icon={leading.icon}
      size={wide ? "avatar" : "row"}
      {...(leading.tone === undefined ? {} : { tone: leading.tone })}
    />
  );
}

/**
 * The element a row's leading slot draws, at the density's avatar size. A
 * symbol sits centred in the row's fixed leading column (`width`), so titles
 * line up whatever leads them (ui.md 6.8); `circled` puts it in its 40 dp
 * circle instead, as Android's list items draw it (ui.md 1.10).
 */
export function leadingView(
  leading: r<RowLeading>,
  avatar: AvatarSize = "list",
  options: r<{
    width?: number;
    circled?: boolean;
    wide?: boolean;
    /** The surface an avatar is drawn on, when it is not the context's (a native row's group card). */
    surface?: SurfaceInfo;
  }> = {},
): ReactElement {
  switch (leading.kind) {
    case "avatar":
      return (
        <Avatar
          name={leading.name}
          size={avatar}
          {...(leading.photo === undefined ? {} : { photo: leading.photo })}
          {...(leading.badge === undefined ? {} : { badge: leading.badge })}
          {...(leading.group === true ? { kind: "group" as const } : {})}
          {...(leading.onPhotoError === undefined
            ? {}
            : { onPhotoError: leading.onPhotoError })}
          {...(leading.photoPending === true ? { photoPending: true } : {})}
          {...(options.surface === undefined
            ? {}
            : { surface: options.surface })}
        />
      );
    case "icon":
      return options.circled === true ? (
        <IconTile icon={leading.icon} size="row" />
      ) : (
        <View style={{ width: options.width, alignItems: "center" }}>
          <Icon name={leading.icon} size="row" tone="secondary" />
        </View>
      );
    case "tile":
      return tileLeading(leading, options.wide === true);
    case "logo":
      return <BrandLogo network={leading.network} size="row" />;
    case "space":
      return (
        <SpaceIcon look={leading.look} name={leading.name} size={avatar} />
      );
  }
}

/** A value at a row's end: Body on iOS, M3's bodyMedium on Android, in the secondary tone. */
function valueText(ios: boolean, value: string): ReactElement {
  return (
    <Text textStyle={ios ? "body" : "supporting"} tone="secondary" lines={1}>
      {value}
    </Text>
  );
}

/** The disclosure chevron: iOS's indicator, or M3's 24 dp trailing icon. */
function chevronIcon(ios: boolean): ReactElement {
  return (
    <Icon
      name="forward"
      size={ios ? "body" : "row"}
      tone={ios ? "tertiary" : "secondary"}
    />
  );
}

/**
 * A row's trailing slot split for large text (AD2-11): on iOS, from the
 * layout's `largeTextFrom`, a value or a button goes under the row's words at
 * its own width (`under`), as the system's accessibility layout does, so it
 * never squeezes the title nor breaks its own words, and the chevron, a switch
 * or a count stay at the row's end (`end`). Below it, and on Android, whose
 * Material list items keep their trailing content at the end at every text
 * size, everything stays at the end.
 */
export function trailingParts(
  theme: r<Theme>,
  trailing: r<RowTrailing>,
  title: string,
  fontScale: number,
): { under?: ReactElement; end?: ReactElement } {
  const ios = theme.platform === "ios";
  const large = ios && fontScale >= theme.layout.largeTextFrom;
  if (large && trailing.kind === "button")
    return { under: trailingView(theme, trailing, title) };
  if (large && trailing.kind === "value")
    return {
      under: valueText(ios, trailing.value),
      ...(trailing.chevron === true ? { end: chevronIcon(ios) } : {}),
    };
  return { end: trailingView(theme, trailing, title) };
}

/**
 * The element a row's trailing slot draws; a switch is named by the row's
 * title. A value is the platform's trailing text: Body on iOS, M3's
 * bodyMedium on Android, in the secondary tone. A chevron is the iOS
 * disclosure indicator, or M3's 24 dp trailing icon.
 */
function trailingView(
  theme: r<Theme>,
  trailing: r<RowTrailing>,
  title: string,
): ReactElement {
  const ios = theme.platform === "ios";
  switch (trailing.kind) {
    case "value":
      return trailing.chevron === true ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: theme.spacing[2],
          }}
        >
          {valueText(ios, trailing.value)}
          {chevronIcon(ios)}
        </View>
      ) : (
        valueText(ios, trailing.value)
      );
    case "chevron":
      return chevronIcon(ios);
    case "switch":
      return (
        <Switch
          value={trailing.value}
          onChange={trailing.onChange}
          accessibilityLabel={title}
          {...(trailing.disabled === undefined
            ? {}
            : { disabled: trailing.disabled })}
        />
      );
    case "button":
      return (
        <Button
          label={trailing.label}
          onPress={trailing.onPress}
          emphasis="secondary"
          size="small"
          {...(trailing.tone === undefined ? {} : { tone: trailing.tone })}
          {...(trailing.icon === undefined ? {} : { icon: trailing.icon })}
          {...(trailing.accessibilityLabel === undefined
            ? {}
            : { accessibilityLabel: trailing.accessibilityLabel })}
          {...(trailing.disabled === undefined
            ? {}
            : { disabled: trailing.disabled })}
          {...(trailing.busy === undefined ? {} : { busy: trailing.busy })}
        />
      );
    case "badge":
      return <Badge count={trailing.count} />;
  }
}
