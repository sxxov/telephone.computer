import { Host, Switch } from "@expo/ui";
import {
  Column,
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
import { LIST } from "../theme/expressive";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { androidColor } from "./nativeModifiers";

export type ToggleRowProps = {
  /** Drawn and read by the native control. */
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  /** An icon tile before the label. */
  leading?: ReactNode;
  /**
   * Android: M3's supporting text under the label, in onSurfaceVariant, which
   * makes the row a two-line list item (72 dp). iOS ignores it.
   */
  subtitle?: string;
};

/** Android: the row as one toggleable Compose row, its label (and supporting text) and the drawn switch. */
function AndroidSwitch(props: r<ToggleRowProps & { minHeight: number }>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const { minHeight } = props;
  const twoLine = props.subtitle !== undefined;
  const ink = disabled
    ? theme.tokens.disabledForeground
    : theme.tokens.foreground;
  return (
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
          defaultMinSize({ minHeight }),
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
        {twoLine ? (
          <Column modifiers={[weight(1)]}>
            <ComposeText color={androidColor(ink)}>{props.label}</ComposeText>
            <ComposeText
              color={androidColor(theme.tokens.mutedForeground)}
              style={nativeFont("supporting", "android")}
            >
              {props.subtitle}
            </ComposeText>
          </Column>
        ) : (
          <ComposeText modifiers={[weight(1)]} color={androidColor(ink)}>
            {props.label}
          </ComposeText>
        )}
        <ComposeSwitch value={props.value} enabled={!disabled} />
      </Row>
    </ComposeHost>
  );
}

/**
 * A labelled switch row of a plain list: the native SwiftUI toggle on iOS and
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
 * @deprecated Use `FormRow` with a `switch` trailing. Kept for the features that import it until their screen card moves them (UL-30).
 */
export function ToggleRow(props: r<ToggleRowProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const twoLine = theme.platform === "android" && props.subtitle !== undefined;
  const minHeight = twoLine ? LIST.twoLine : theme.size.row;
  return (
    <View
      style={{
        minHeight,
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
          <AndroidSwitch {...props} minHeight={minHeight} />
        )}
      </View>
    </View>
  );
}
