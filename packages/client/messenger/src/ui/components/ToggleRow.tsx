import { Host, Switch } from "@expo/ui";
import {
  Host as ComposeHost,
  Row,
  Switch as ComposeSwitch,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  defaultMinSize,
  fillMaxWidth,
  IntrinsicSize,
  toggleable,
  weight,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { androidColor } from "./nativeModifiers";

export type ToggleRowProps = {
  /** Drawn and read by the native control. */
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  /** An icon tile, as on a ListRow. */
  leading?: ReactNode;
};

/**
 * A labelled switch row for a ListGroup: the native SwiftUI toggle on iOS and
 * the Material 3 Jetpack Compose switch on Android, through @expo/ui, in the
 * system appearance. iOS passes no tint, so the switch keeps the system's own
 * colour (C135). Android seeds the host's palette from the accent, which the
 * patched `@expo/ui` turns into a monochrome scheme, so the switch needs no
 * colours of its own; the seed must stay, or the host follows the wallpaper.
 *
 * On Android the whole row is the one control: a toggleable row with the
 * switch role, so TalkBack reads the label with the switch's state and a tap
 * on the label flips it. The switch inside is only drawn: it takes no change
 * handler of its own. A disabled row is not toggleable, and its switch is
 * dimmed.
 */
export function ToggleRow(props: r<ToggleRowProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  return (
    <View
      style={{
        minHeight: theme.size.row,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.platform === "ios" ? 14 : theme.space.lg,
        paddingHorizontal: theme.space.lg,
      }}
    >
      {props.leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        {theme.platform === "ios" ? (
          <Host matchContents={{ vertical: true }} colorScheme={theme.scheme}>
            <Switch
              label={props.label}
              value={props.value}
              onValueChange={props.onValueChange}
              disabled={disabled}
            />
          </Host>
        ) : (
          <ComposeHost
            matchContents={{ vertical: true }}
            colorScheme={theme.scheme}
            seedColor={theme.seed}
          >
            <Row
              verticalAlignment="center"
              horizontalArrangement={{ spacedBy: 8 }}
              modifiers={[
                fillMaxWidth(),
                width(IntrinsicSize.Max),
                defaultMinSize({ minHeight: theme.size.row }),
                ...(disabled
                  ? []
                  : [
                      toggleable(
                        props.value,
                        () => props.onValueChange(!props.value),
                        { role: "switch" },
                      ),
                    ]),
              ]}
            >
              <ComposeText
                modifiers={[weight(1)]}
                color={androidColor(
                  disabled
                    ? theme.tokens.disabledForeground
                    : theme.tokens.foreground,
                )}
              >
                {props.label}
              </ComposeText>
              <ComposeSwitch value={props.value} enabled={!disabled} />
            </Row>
          </ComposeHost>
        )}
      </View>
    </View>
  );
}
