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

/**
 * The element a row's leading slot draws, at the density's avatar size. A
 * symbol sits centred in the row's fixed leading column (`width`), so titles
 * line up whatever leads them (ui.md 6.8); `circled` puts it in its 40 dp
 * circle instead, as Android's list items draw it (ui.md 1.10).
 */
export function leadingView(
  leading: r<RowLeading>,
  avatar: AvatarSize = "list",
  options: r<{ width?: number; circled?: boolean }> = {},
): ReactElement {
  switch (leading.kind) {
    case "avatar":
      return (
        <Avatar
          name={leading.name}
          size={avatar}
          {...(leading.seed === undefined ? {} : { seed: leading.seed })}
          {...(leading.photo === undefined ? {} : { photo: leading.photo })}
          {...(leading.badge === undefined ? {} : { badge: leading.badge })}
          {...(leading.group === true ? { kind: "group" as const } : {})}
          {...(leading.onPhotoError === undefined
            ? {}
            : { onPhotoError: leading.onPhotoError })}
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
      return (
        <IconTile
          icon={leading.icon}
          size="row"
          {...(leading.tone === undefined ? {} : { tone: leading.tone })}
        />
      );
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
      size={ios ? "inline" : "row"}
      tone={ios ? "tertiary" : "secondary"}
    />
  );
}

/**
 * The element a row's trailing slot draws; a switch is named by the row's
 * title. A value is the platform's trailing text: Body on iOS, M3's
 * bodyMedium on Android, in the secondary tone. A chevron is the iOS
 * disclosure indicator, or M3's 24 dp trailing icon.
 */
export function trailingView(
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
