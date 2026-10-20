import type { ReactElement } from "react";
import { Button } from "../controls/Button";
import { Switch } from "../controls/Switch";
import { Avatar } from "../identity/Avatar";
import { Badge } from "../identity/Badge";
import { BrandLogo } from "../identity/BrandLogo";
import { IconTile } from "../identity/IconTile";
import { Icon } from "../primitives/Icon";
import { Text } from "../primitives/Text";
import type { RowLeading, RowTrailing } from "./RowContent";

/** The element a row's leading slot draws. */
export function leadingView(leading: r<RowLeading>): ReactElement {
  switch (leading.kind) {
    case "avatar":
      return (
        <Avatar
          name={leading.name}
          size="list"
          {...(leading.seed === undefined ? {} : { seed: leading.seed })}
          {...(leading.photo === undefined ? {} : { photo: leading.photo })}
          {...(leading.badge === undefined ? {} : { badge: leading.badge })}
        />
      );
    case "icon":
      return <Icon name={leading.icon} size="row" tone="secondary" />;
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
  }
}

/** The element a row's trailing slot draws; a switch is named by the row's title. */
export function trailingView(
  trailing: r<RowTrailing>,
  title: string,
): ReactElement {
  switch (trailing.kind) {
    case "value":
      return (
        <Text textStyle="body" tone="secondary">
          {trailing.value}
        </Text>
      );
    case "chevron":
      return <Icon name="forward" size="inline" tone="tertiary" />;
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
          emphasis="tertiary"
          size="small"
          {...(trailing.tone === undefined ? {} : { tone: trailing.tone })}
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
